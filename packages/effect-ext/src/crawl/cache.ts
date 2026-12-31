/**
 * A private HTTP cache for crawlers (RFC 9111): fresh responses are served
 * without a request, stale ones are revalidated with `If-None-Match` /
 * `If-Modified-Since`, so a recrawl costs a site a `304` rather than the
 * whole page. Entries live behind {@link HttpCacheStore}; {@link layerMemory}
 * serves one process, and a persistent store (Workers KV, a file system)
 * lives in the consuming application.
 *
 * @since 0.7.0
 */
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as String from "effect/String";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientError from "effect/http/HttpClientError";
import { around, rebuild } from "../internal/crawl.ts";

/**
 * A stored response, in a shape any store can serialise.
 *
 * @since 0.7.0
 * @category models
 */
export interface CachedResponse {
  readonly url: string;
  readonly status: number;
  /** Response headers, lowercase names. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
  /** When the request that produced it was sent, epoch milliseconds. */
  readonly requestTime: number;
  /** When its response (or last `304`) arrived, epoch milliseconds. */
  readonly responseTime: number;
  /** The request's values of the headers its `Vary` names, lowercase names. */
  readonly vary: Readonly<Record<string, string>>;
}

/**
 * Where cached responses live, keyed by URL.
 *
 * @since 0.7.0
 * @category services
 */
export class HttpCacheStore extends Context.Service<
  HttpCacheStore,
  {
    readonly get: (url: string) => Effect.Effect<Option.Option<CachedResponse>>;
    readonly set: (url: string, entry: CachedResponse) => Effect.Effect<void>;
    readonly remove: (url: string) => Effect.Effect<void>;
  }
>()("@thomasfosterau/effect-ext/Crawl/HttpCacheStore") {}

/**
 * The default {@link makeMemory} byte bound: room for a crawl's pages
 * inside a Worker isolate's 128 MB.
 *
 * @since 0.11.0
 * @category constants
 */
export const DEFAULT_MEMORY_MAX_BYTES = 32 * 1024 * 1024;

/**
 * Builds an in-memory {@link HttpCacheStore} holding at most `maxEntries`
 * responses (default 1000) whose bodies total at most `maxBytes` (default
 * {@link DEFAULT_MEMORY_MAX_BYTES}), dropping the least recently used first.
 * A body larger than `maxBytes` on its own is not kept.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { HttpCache } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const program = Effect.gen(function* () {
 *   const store = yield* HttpCache.makeMemory({ maxEntries: 10, maxBytes: 1024 * 1024 })
 *   return yield* store.get("https://example.com/")
 * })
 * console.log(Effect.runSync(program)._tag) // "None"
 * ```
 *
 * @since 0.7.0
 * @category constructors
 */
export const makeMemory = (
  options: { readonly maxEntries?: number; readonly maxBytes?: number } = {},
): Effect.Effect<HttpCacheStore["Service"]> =>
  Effect.sync(() => {
    const maxEntries = Math.max(1, options.maxEntries ?? 1000);
    const maxBytes = Math.max(0, options.maxBytes ?? DEFAULT_MEMORY_MAX_BYTES);
    // oxlint-disable-next-line effect/avoid-native-object-helpers -- an LRU needs insertion order and delete-and-reinsert, which a native Map gives.
    const entries = new Map<string, CachedResponse>();
    let bytes = 0;
    const drop = (url: string): void => {
      const entry = entries.get(url);
      if (entry === undefined) return;
      entries.delete(url);
      bytes -= entry.body.byteLength;
    };
    /** Drops the least recently used entries until both bounds hold. */
    const evict = (): void => {
      if (entries.size <= maxEntries && bytes <= maxBytes) return;
      const { urls } = Array.reduce(
        Array.fromIterable(entries),
        { size: entries.size, held: bytes, urls: Array.empty<string>() },
        (state, [url, entry]) =>
          state.size > maxEntries || state.held > maxBytes
            ? {
                size: state.size - 1,
                held: state.held - entry.body.byteLength,
                urls: Array.append(state.urls, url),
              }
            : state,
      );
      Array.forEach(urls, drop);
    };
    return HttpCacheStore.of({
      get: (url) =>
        Effect.sync(() => {
          const entry = entries.get(url);
          if (entry === undefined) return Option.none();
          entries.delete(url);
          entries.set(url, entry);
          return Option.some(entry);
        }),
      set: (url, entry) =>
        Effect.sync(() => {
          drop(url);
          if (entry.body.byteLength > maxBytes) return;
          entries.set(url, entry);
          bytes += entry.body.byteLength;
          evict();
        }),
      remove: (url) => Effect.sync(() => drop(url)),
    });
  });

/**
 * An in-memory {@link HttpCacheStore} of up to 1000 responses and
 * {@link DEFAULT_MEMORY_MAX_BYTES} of bodies.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { HttpCache } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const program = Effect.gen(function* () {
 *   const store = yield* HttpCache.HttpCacheStore
 *   return yield* store.get("https://example.com/")
 * })
 * console.log(Effect.runSync(Effect.provide(program, HttpCache.layerMemory))._tag) // "None"
 * ```
 *
 * @since 0.7.0
 * @category layers
 */
export const layerMemory: Layer.Layer<HttpCacheStore> = Layer.effect(HttpCacheStore, makeMemory());

// ── RFC 9111 ────────────────────────────────────────────────────────────

/**
 * Parses a `Cache-Control` value into lowercase directive names and their
 * unquoted arguments.
 *
 * @example
 * ```ts
 * import { HttpCache } from "@thomasfosterau/effect-ext/Crawl"
 *
 * console.log(HttpCache.parseCacheControl('max-age=60, no-cache="set-cookie", Public'))
 * // { "max-age": "60", "no-cache": "set-cookie", public: "" }
 * ```
 *
 * @since 0.7.0
 * @category parsing
 */
export const parseCacheControl = (value: string): Readonly<Record<string, string>> =>
  Record.fromEntries(
    Array.filterMap(String.split(value, ","), (part) => {
      const [name, ...rest] = String.split(part, "=");
      const key = String.toLowerCase(String.trim(name));
      if (key === "") return Result.failVoid;
      const argument = String.trim(Array.join(rest, "="));
      return Result.succeed([key, argument.replace(/^"(.*)"$/s, "$1")] as const);
    }),
  );

const directivesOf = (headers: Readonly<Record<string, string>>) =>
  parseCacheControl(headers["cache-control"] ?? "");

const seconds = (value: Option.Option<string>): Option.Option<number> =>
  Option.map(
    Option.filter(value, (text) => /^\d+$/.test(text)),
    Number,
  );

const dateMillis = (value: Option.Option<string>): Option.Option<number> =>
  Option.flatMap(value, (text) =>
    Result.match(Headers.parseHttpDate(text), {
      onFailure: () => Option.none(),
      onSuccess: (date) => Option.some(DateTime.toEpochMillis(date)),
    }),
  );

/**
 * Statuses cacheable by default (RFC 9110 §15.1), so a heuristic freshness
 * applies. `206` is left out: this cache never stores a partial response.
 */
const HEURISTIC_STATUSES = HashSet.make(200, 203, 204, 300, 301, 308, 404, 405, 410, 414, 501);

/** The heuristic: a tenth of the time since `Last-Modified`, at most a day (RFC 9111 §4.2.2). */
const HEURISTIC_FRACTION = 0.1;
const HEURISTIC_MAX_SECONDS = 24 * 60 * 60;

/**
 * How long, in seconds, a stored response is fresh for (RFC 9111 §4.2.1):
 * `max-age`, else `Expires` less `Date`, else a tenth of the age of
 * `Last-Modified` capped at a day for a status cacheable by default, else 0.
 * A private cache ignores `s-maxage`.
 *
 * @example
 * ```ts
 * import { HttpCache } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const entry = { url: "https://example.com/", status: 200, headers: { "cache-control": "max-age=300" }, body: new Uint8Array(), requestTime: 0, responseTime: 0, vary: {} }
 * console.log(HttpCache.freshnessLifetime(entry)) // 300
 * ```
 *
 * @since 0.7.0
 * @category freshness
 */
export const freshnessLifetime = (entry: CachedResponse): number => {
  const maxAge = seconds(Record.get(directivesOf(entry.headers), "max-age"));
  if (Option.isSome(maxAge)) return maxAge.value;
  const date = Option.getOrElse(
    dateMillis(Record.get(entry.headers, "date")),
    () => entry.responseTime,
  );
  const expires = Record.get(entry.headers, "expires");
  if (Option.isSome(expires)) {
    // An invalid `Expires` (`0`, say) means already expired.
    return Option.match(dateMillis(expires), {
      onNone: () => 0,
      onSome: (at) => Math.max(0, (at - date) / 1000),
    });
  }
  if (!HashSet.has(HEURISTIC_STATUSES, entry.status)) return 0;
  return Option.match(dateMillis(Record.get(entry.headers, "last-modified")), {
    onNone: () => 0,
    onSome: (modified) =>
      Math.min(HEURISTIC_MAX_SECONDS, Math.max(0, ((date - modified) / 1000) * HEURISTIC_FRACTION)),
  });
};

/**
 * A stored response's current age in seconds at `nowMillis` (RFC 9111 §4.2.3).
 *
 * @example
 * ```ts
 * import { HttpCache } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const entry = { url: "https://example.com/", status: 200, headers: { age: "10" }, body: new Uint8Array(), requestTime: 0, responseTime: 1000, vary: {} }
 * console.log(HttpCache.currentAge(entry, 6000)) // 16
 * ```
 *
 * @since 0.7.0
 * @category freshness
 */
export const currentAge = (entry: CachedResponse, nowMillis: number): number => {
  const ageValue = Option.getOrElse(seconds(Record.get(entry.headers, "age")), () => 0);
  const apparentAge = Option.match(dateMillis(Record.get(entry.headers, "date")), {
    onNone: () => 0,
    onSome: (date) => Math.max(0, (entry.responseTime - date) / 1000),
  });
  const responseDelay = (entry.responseTime - entry.requestTime) / 1000;
  const corrected = Math.max(apparentAge, ageValue + responseDelay);
  return corrected + Math.max(0, (nowMillis - entry.responseTime) / 1000);
};

/**
 * Whether a stored response may be served without contacting the origin:
 * fresh, and not marked `no-cache` (which always revalidates).
 *
 * @example
 * ```ts
 * import { HttpCache } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const entry = { url: "https://example.com/", status: 200, headers: { "cache-control": "max-age=60" }, body: new Uint8Array(), requestTime: 0, responseTime: 0, vary: {} }
 * console.log(HttpCache.isFresh(entry, 30_000), HttpCache.isFresh(entry, 90_000)) // true false
 * ```
 *
 * @since 0.7.0
 * @category freshness
 */
export const isFresh = (entry: CachedResponse, nowMillis: number): boolean =>
  !("no-cache" in directivesOf(entry.headers)) &&
  freshnessLifetime(entry) > currentAge(entry, nowMillis);

const hasValidator = (headers: Readonly<Record<string, string>>): boolean =>
  headers["etag"] !== undefined || headers["last-modified"] !== undefined;

/**
 * Whether a response to a `GET` may be stored (RFC 9111 §3): not partial
 * (`206`), no `no-store` on either side, no `Vary: *`, and either explicit
 * permission (`max-age`, `Expires`, `public` or `private`) or a status
 * cacheable by default. A validator alone does not make a response storable.
 *
 * @example
 * ```ts
 * import { HttpCache } from "@thomasfosterau/effect-ext/Crawl"
 *
 * console.log(HttpCache.isStorable({}, 200, { etag: '"v1"' })) // true
 * console.log(HttpCache.isStorable({}, 503, { etag: '"v1"' })) // false
 * console.log(HttpCache.isStorable({}, 200, { "cache-control": "no-store" })) // false
 * ```
 *
 * @since 0.7.0
 * @category freshness
 */
export const isStorable = (
  requestHeaders: Readonly<Record<string, string>>,
  status: number,
  responseHeaders: Readonly<Record<string, string>>,
): boolean => {
  if (status === 206) return false;
  const response = directivesOf(responseHeaders);
  if ("no-store" in response || "no-store" in directivesOf(requestHeaders)) return false;
  if (Array.some(varyNames(responseHeaders), (name) => name === "*")) return false;
  const explicit =
    "max-age" in response ||
    responseHeaders["expires"] !== undefined ||
    "public" in response ||
    "private" in response;
  return explicit || HashSet.has(HEURISTIC_STATUSES, status);
};

const varyNames = (headers: Readonly<Record<string, string>>): ReadonlyArray<string> =>
  Array.filter(
    Array.map(String.split(headers["vary"] ?? "", ","), (name) =>
      String.toLowerCase(String.trim(name)),
    ),
    String.isNonEmpty,
  );

const varyValues = (
  requestHeaders: Readonly<Record<string, string>>,
  responseHeaders: Readonly<Record<string, string>>,
): Record<string, string> =>
  Record.fromEntries(
    Array.map(varyNames(responseHeaders), (name) => [name, requestHeaders[name] ?? ""] as const),
  );

const matchesVary = (
  entry: CachedResponse,
  requestHeaders: Readonly<Record<string, string>>,
): boolean =>
  Array.every(
    Record.toEntries(entry.vary),
    ([name, value]) => (requestHeaders[name] ?? "") === value,
  );

/** Headers a `304` must not overwrite in the stored response (RFC 9111 §3.2). */
const NOT_UPDATED = HashSet.make(
  "content-length",
  "content-encoding",
  "transfer-encoding",
  "content-range",
);

/** Header names to values, lowercase names. */
type HeaderRecord = Readonly<Record<string, string>>;

const toRecord = (headers: Headers.Headers): HeaderRecord => headers;

const fromEntry = (request: HttpClientRequest.HttpClientRequest, entry: CachedResponse) =>
  rebuild(request, entry.status, entry.headers, entry.body);

const methodInvalidates = (method: string): boolean =>
  method !== "GET" && method !== "HEAD" && method !== "OPTIONS" && method !== "TRACE";

/**
 * Wraps a client with the cache. `GET` requests are answered from
 * {@link HttpCacheStore} while fresh and revalidated when stale; storable
 * responses are stored when they can be reused (a freshness lifetime or a
 * validator); a `Range` request bypasses the cache; a successful unsafe request (`POST`, `PUT`,
 * `DELETE`, …) drops its URL's entry. Each body is read once into memory, so
 * put a body cap (`PoliteClient.make` has one) inside it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as HttpClient from "effect/http/HttpClient"
 * import * as HttpClientResponse from "effect/http/HttpClientResponse"
 * import { HttpCache } from "@thomasfosterau/effect-ext/Crawl"
 *
 * let calls = 0
 * const origin = HttpClient.make((request) =>
 *   Effect.sync(() => {
 *     calls += 1
 *     return HttpClientResponse.fromWeb(request, new Response("hello", { headers: { "cache-control": "max-age=60" } }))
 *   }),
 * )
 * const program = Effect.gen(function* () {
 *   const client = HttpCache.cached(origin)
 *   yield* client.get("https://example.com/")
 *   const second = yield* client.get("https://example.com/")
 *   return [yield* second.text, calls]
 * })
 * Effect.runPromise(Effect.provide(program, HttpCache.layerMemory)).then(console.log) // ["hello", 1]
 * ```
 *
 * @since 0.7.0
 * @category middleware
 */
export const cached = <E, R>(
  client: HttpClient.HttpClient.With<E, R>,
): HttpClient.HttpClient.With<E | HttpClientError.HttpClientError, R | HttpCacheStore> =>
  around(client, (request, execute) =>
    Effect.gen(function* () {
      const store = yield* HttpCacheStore;
      const url = request.url;
      const requestHeaders = toRecord(request.headers);
      if (methodInvalidates(request.method)) {
        const response = yield* execute(request);
        if (response.status < 400) yield* store.remove(url);
        return response;
      }
      // A range request's answer is partial: never served from the cache or stored.
      if (request.method !== "GET" || requestHeaders["range"] !== undefined) {
        return yield* execute(request);
      }
      const stored = Option.filter(yield* store.get(url), (entry) =>
        matchesVary(entry, requestHeaders),
      );
      const requestTime = yield* Clock.currentTimeMillis;
      const bypass = "no-cache" in directivesOf(requestHeaders);
      if (Option.isSome(stored) && !bypass && isFresh(stored.value, requestTime)) {
        return fromEntry(request, stored.value);
      }
      const conditional = Option.match(stored, {
        onNone: () => request,
        onSome: (entry) =>
          HttpClientRequest.setHeaders(
            request,
            Record.getSomes({
              "if-none-match": Record.get(entry.headers, "etag"),
              "if-modified-since": Record.get(entry.headers, "last-modified"),
            }),
          ),
      });
      const response = yield* execute(conditional);
      const responseTime = yield* Clock.currentTimeMillis;
      const responseHeaders = toRecord(response.headers);
      if (response.status === 304 && Option.isSome(stored)) {
        const refreshed: CachedResponse = {
          ...stored.value,
          headers: {
            ...stored.value.headers,
            ...Record.filter(responseHeaders, (_, name) => !HashSet.has(NOT_UPDATED, name)),
          },
          requestTime,
          responseTime,
        };
        yield* store.set(url, refreshed);
        return fromEntry(request, refreshed);
      }
      const metadata = {
        url,
        status: response.status,
        headers: responseHeaders,
        requestTime,
        responseTime,
        vary: varyValues(requestHeaders, responseHeaders),
      };
      // Storable, and worth storing: an entry that is never fresh and has no
      // validator could only ever be fetched again in full.
      const keep =
        isStorable(requestHeaders, response.status, responseHeaders) &&
        (hasValidator(responseHeaders) ||
          freshnessLifetime({ ...metadata, body: new Uint8Array() }) > 0);
      if (!keep) {
        if (Option.isSome(stored)) yield* store.remove(url);
        return response;
      }
      const entry: CachedResponse = {
        ...metadata,
        body: new Uint8Array(yield* response.arrayBuffer),
      };
      yield* store.set(url, entry);

      return fromEntry(request, entry);
    }),
  );
