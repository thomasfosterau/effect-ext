/**
 * The polite client's HTTP cache and robots.txt cache in R2, shared by every
 * isolate. Each cached response is one object (its metadata, then its body),
 * so a reader never sees a body from one write and headers from another.
 */
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpCache } from "@thomasfosterau/effect-ext/Crawl";
import type { RobotsCache } from "@thomasfosterau/effect-ext/Robots";
import type { R2BucketLike } from "./bindings.ts";

/** An R2 call failed; the caches log it and carry on. */
class R2Failed extends Schema.TaggedError<R2Failed, { readonly brand: unique symbol }>()(
  "R2Failed",
  { operation: Schema.String, message: Schema.String },
) {}

/** Object keys are hashes: R2 keys stop at 1024 bytes, URLs need not. */
const keyOf = (prefix: string, value: string) =>
  Effect.map(
    Effect.orDie(
      Effect.tryPromise({
        try: () => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
        catch: (cause) => new R2Failed({ operation: `hash ${value}`, message: String(cause) }),
      }),
    ),
    (digest) =>
      `${prefix}/${Array.join(
        Array.map(Array.fromIterable(new Uint8Array(digest)), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ),
        "",
      )}`,
  );

/** A cached response less its body, as the object stores it. */
const Metadata = Schema.fromJsonString(
  Schema.Struct({
    url: Schema.String,
    status: Schema.Finite,
    headers: Schema.Record(Schema.String, Schema.String),
    requestTime: Schema.Finite,
    responseTime: Schema.Finite,
    vary: Schema.Record(Schema.String, Schema.String),
  }),
);

/** `[metadata length, 4 bytes big-endian][metadata JSON][body]`. */
export const encodeEntry = (entry: HttpCache.CachedResponse): Uint8Array => {
  const { body, ...rest } = entry;
  const metadata = new TextEncoder().encode(Schema.encodeSync(Metadata)(rest));
  const bytes = new Uint8Array(4 + metadata.length + body.length);
  new DataView(bytes.buffer).setUint32(0, metadata.length);
  bytes.set(metadata, 4);
  bytes.set(body, 4 + metadata.length);
  return bytes;
};

/** The entry {@link encodeEntry} wrote, or `None` for bytes it did not write. */
export const decodeEntry = (bytes: Uint8Array): Option.Option<HttpCache.CachedResponse> => {
  if (bytes.length < 4) return Option.none();
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  if (4 + length > bytes.length) return Option.none();
  return Option.map(
    Schema.decodeOption(Metadata)(new TextDecoder().decode(bytes.subarray(4, 4 + length))),
    (metadata) => ({ ...metadata, body: bytes.slice(4 + length) }),
  );
};

/**
 * Runs an R2 call. The cache is an optimisation: a failed read is a miss
 * and a failed write is skipped, each logged, and the crawl goes on.
 */
const attempt = <A>(what: string, run: () => Promise<A>, orElse: A) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new R2Failed({ operation: what, message: String(cause) }),
  }).pipe(Effect.catch((error) => Effect.as(Effect.logWarning(error.message), orElse)));

/** An object's bytes and custom metadata, or `None` when it is missing or unreadable. */
const read = (bucket: R2BucketLike, key: string, what: string) =>
  Effect.flatMap(
    attempt(what, () => bucket.get(key), null),
    (object) =>
      object === null
        ? Effect.succeedNone
        : Effect.map(
            attempt(what, () => object.arrayBuffer(), null),
            (buffer) =>
              Option.map(Option.fromNullishOr(buffer), (body) => ({
                bytes: new Uint8Array(body),
                metadata: object.customMetadata ?? {},
              })),
          ),
  );

/** `HttpCache.HttpCacheStore` over an R2 bucket, under `http/`. */
export const httpCacheStore = (bucket: R2BucketLike): HttpCache.HttpCacheStore["Service"] =>
  HttpCache.HttpCacheStore.of({
    get: (url) =>
      Effect.map(
        Effect.flatMap(keyOf("http", url), (key) => read(bucket, key, `get ${url}`)),
        Option.flatMap(({ bytes }) => decodeEntry(bytes)),
      ),
    set: (url, entry) =>
      Effect.flatMap(keyOf("http", url), (key) =>
        attempt(`put ${url}`, () => bucket.put(key, encodeEntry(entry)), undefined),
      ),
    remove: (url) =>
      Effect.flatMap(keyOf("http", url), (key) =>
        attempt(`delete ${url}`, () => bucket.delete(key), undefined),
      ),
  });

/** {@link httpCacheStore} as a layer. */
export const layer = (bucket: R2BucketLike): Layer.Layer<HttpCache.HttpCacheStore> =>
  Layer.succeed(HttpCache.HttpCacheStore, httpCacheStore(bucket));

/**
 * A robots.txt cache over an R2 bucket, under `robots/`: the body (or the
 * checker's sentinel) with its expiry in the object's custom metadata. R2
 * keeps an expired object; the next fetch overwrites it.
 */
export const robotsCache = (bucket: R2BucketLike): RobotsCache => ({
  get: (origin) =>
    Effect.gen(function* () {
      const key = yield* keyOf("robots", origin);
      const now = yield* Clock.currentTimeMillis;
      const object = yield* read(bucket, key, `get robots.txt of ${origin}`);

      return Option.map(
        Option.filter(object, ({ metadata }) => Number(metadata["expires"] ?? 0) > now),
        ({ bytes }) => new TextDecoder().decode(bytes),
      );
    }),
  put: (origin, value, ttlSeconds) =>
    Effect.gen(function* () {
      const key = yield* keyOf("robots", origin);
      const now = yield* Clock.currentTimeMillis;
      yield* attempt(
        `put robots.txt of ${origin}`,
        () =>
          bucket.put(key, value, {
            customMetadata: { origin, expires: String(now + ttlSeconds * 1000) },
          }),
        undefined,
      );
    }),
});
