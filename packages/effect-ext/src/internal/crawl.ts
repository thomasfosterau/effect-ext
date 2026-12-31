import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import type { RobotsCache } from "../Robots.ts";

type Execute<E, R> = (
  request: HttpClientRequest.HttpClientRequest,
) => Effect.Effect<HttpClientResponse.HttpClientResponse, E, R>;

/**
 * A client that runs `handle` around `client`: `handle` may rewrite the
 * request, call `execute` any number of times, or answer without it.
 */
export const around = <E, R, E2, R2>(
  client: HttpClient.HttpClient.With<E, R>,
  handle: (
    request: HttpClientRequest.HttpClientRequest,
    execute: Execute<E, R>,
  ) => Effect.Effect<HttpClientResponse.HttpClientResponse, E2, R2>,
): HttpClient.HttpClient.With<E2, R2> =>
  HttpClient.makeWith<never, never, E2, R2>(
    (request) => Effect.flatMap(request, (resolved) => handle(resolved, client.execute)),
    Effect.succeed,
  );

/** Statuses whose responses have no body (`Response` refuses one). */
const NULL_BODY = HashSet.make(101, 103, 204, 205, 304);

/**
 * A response over bytes already read. `fetch` has decoded the body, so the
 * framing headers are rewritten to describe what is held.
 */
export const rebuild = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  headers: Readonly<Record<string, string>>,
  body: Uint8Array,
): HttpClientResponse.HttpClientResponse => {
  const empty = HashSet.has(NULL_BODY, status);
  const kept = Record.filter(
    headers,
    (_, name) =>
      name !== "content-encoding" && name !== "transfer-encoding" && name !== "content-length",
  );
  const framed = empty ? kept : Record.set(kept, "content-length", String(body.byteLength));
  // `Response` wants an `ArrayBuffer`-backed view, and copies the bytes it
  // is given (Fetch Standard), so only a view over anything else is copied.
  const bytes =
    body.buffer instanceof ArrayBuffer
      ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
      : new Uint8Array(body);
  return HttpClientResponse.fromWeb(
    request,
    new Response(empty ? undefined : bytes, { status, headers: framed }),
  );
};

/** The body passed the cap; internal to {@link readBounded}. */
class Overflow extends Schema.TaggedError<Overflow, { readonly brand: unique symbol }>()(
  "Overflow",
  {},
) {}

const concat = (chunks: ReadonlyArray<Uint8Array>, size: number): Uint8Array => {
  if (chunks.length === 1 && chunks[0] !== undefined) return chunks[0];
  const out = new Uint8Array(size);
  Array.reduce(chunks, 0, (offset, chunk) => {
    out.set(chunk, offset);
    return offset + chunk.byteLength;
  });
  return out;
};

interface Read {
  readonly chunks: Array<Uint8Array>;
  readonly size: number;
}

/**
 * Reads a body into memory, or `None` once it passes `maxBytes`: a declared
 * `Content-Length` over the cap is refused before reading, and a stream is
 * cut off as soon as it crosses it. A response with no body reads as empty.
 */
export const readBounded = (
  response: HttpClientResponse.HttpClientResponse,
  maxBytes: number,
): Effect.Effect<Option.Option<Uint8Array>, HttpClientError.HttpClientError> => {
  const declared = Number(response.headers["content-length"] ?? Number.NaN);
  if (Number.isFinite(declared) && declared > maxBytes) return Effect.succeedNone;
  return response.stream.pipe(
    Stream.runFoldEffect(
      (): Read => ({ chunks: [], size: 0 }),
      (acc: Read, chunk: Uint8Array) => {
        const size = acc.size + chunk.byteLength;
        if (size > maxBytes) return Effect.fail(new Overflow());
        acc.chunks.push(chunk);
        return Effect.succeed({ chunks: acc.chunks, size });
      },
    ),
    Effect.map(({ chunks, size }) => Option.some(concat(chunks, size))),
    Effect.catchTag("Overflow", () => Effect.succeedNone),
    Effect.catchIf(
      (error) => error.reason._tag === "EmptyBodyError",
      () => Effect.succeedSome(new Uint8Array()),
    ),
  );
};

/** Entries past which {@link memoryRobotsCache} sweeps out expired ones on a write. */
const ROBOTS_SWEEP_THRESHOLD = 1000;

/**
 * An in-memory robots.txt cache that honours the TTLs it is given, unlike
 * `Robots.memoryRobotsCache`, so a long-running crawler rereads robots.txt.
 * Once it holds more than {@link ROBOTS_SWEEP_THRESHOLD} origins, a write
 * drops every expired entry, so origins never visited again do not keep
 * their bodies.
 */
export const memoryRobotsCache: Effect.Effect<RobotsCache> = Effect.sync(() => {
  const entries = MutableHashMap.empty<
    string,
    { readonly value: string; readonly expires: number }
  >();
  return {
    get: (origin) =>
      Effect.map(Clock.currentTimeMillis, (now) =>
        Option.flatMap(MutableHashMap.get(entries, origin), (entry) => {
          if (entry.expires > now) return Option.some(entry.value);
          MutableHashMap.remove(entries, origin);
          return Option.none();
        }),
      ),
    put: (origin, value, ttlSeconds) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        if (MutableHashMap.size(entries) >= ROBOTS_SWEEP_THRESHOLD) {
          const expired = Array.filterMap(Array.fromIterable(entries), ([key, entry]) =>
            entry.expires > now ? Result.failVoid : Result.succeed(key),
          );
          Array.forEach(expired, (key) => MutableHashMap.remove(entries, key));
        }
        MutableHashMap.set(entries, origin, { value, expires: now + ttlSeconds * 1000 });
      }),
  };
});
