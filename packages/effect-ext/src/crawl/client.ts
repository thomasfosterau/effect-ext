/**
 * The polite client: any `HttpClient` wrapped so every request it sends is
 * one a site operator would welcome. Identified, allowed by robots.txt,
 * paced per origin, backed off when the site asks, cached and revalidated,
 * bounded in time and size, and refused outright for private addresses.
 *
 * @since 0.7.0
 */
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import { around, memoryRobotsCache, readBounded, rebuild } from "../internal/crawl.ts";
import {
  checkUrl,
  checkUrlResolved,
  HostResolver,
  type RedirectRejected,
  UnsafeUrl,
  withSafeRedirects,
} from "../Net.ts";
// oxlint-disable-next-line effect/no-service-constructor-imports -- `makeRobotsChecker` builds a plain decision function over the cache it is given, not a service.
import { makeRobotsChecker, MAX_CRAWL_DELAY_SECONDS, type RobotsCache } from "../Robots.ts";
import { cached, HttpCacheStore, layerMemory as cacheLayerMemory } from "./cache.ts";
import type { Identity } from "./identity.ts";
import { layerMemory as pacingLayerMemory, pause, PacingStore } from "./pacing.ts";

/**
 * robots.txt refused the URL, or could not be read (RFC 9309 §2.3.1 treats
 * an unreachable robots.txt as a full disallow).
 *
 * @example
 * ```ts
 * import { PoliteClient } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const error = new PoliteClient.RobotsDisallowed({ url: "https://example.com/private", reason: "disallowed by robots.txt rule '/private'" })
 * console.log(error._tag) // "RobotsDisallowed"
 * ```
 *
 * @since 0.7.0
 * @category errors
 */
export class RobotsDisallowed extends Schema.TaggedError<
  RobotsDisallowed,
  { readonly brand: unique symbol }
>()("RobotsDisallowed", { url: Schema.String, reason: Schema.String }) {}

/**
 * The URL is outside the crawl's scope (`Options.inScope` refused it).
 *
 * @example
 * ```ts
 * import { PoliteClient } from "@thomasfosterau/effect-ext/Crawl"
 *
 * console.log(new PoliteClient.OutOfScope({ url: "https://elsewhere.example/" })._tag) // "OutOfScope"
 * ```
 *
 * @since 0.7.0
 * @category errors
 */
export class OutOfScope extends Schema.TaggedError<OutOfScope, { readonly brand: unique symbol }>()(
  "OutOfScope",
  { url: Schema.String },
) {}

/**
 * The response body passed `Options.maxBodyBytes`; reading stopped there.
 *
 * @example
 * ```ts
 * import { PoliteClient } from "@thomasfosterau/effect-ext/Crawl"
 *
 * console.log(new PoliteClient.ResponseTooLarge({ url: "https://example.com/big", maxBytes: 1024 })._tag) // "ResponseTooLarge"
 * ```
 *
 * @since 0.7.0
 * @category errors
 */
export class ResponseTooLarge extends Schema.TaggedError<
  ResponseTooLarge,
  { readonly brand: unique symbol }
>()("ResponseTooLarge", { url: Schema.String, maxBytes: Schema.Finite }) {}

/**
 * The request and its body did not finish within `Options.timeout`.
 *
 * @example
 * ```ts
 * import { PoliteClient } from "@thomasfosterau/effect-ext/Crawl"
 *
 * console.log(new PoliteClient.RequestTimedOut({ url: "https://example.com/slow", timeoutMillis: 30000 })._tag) // "RequestTimedOut"
 * ```
 *
 * @since 0.7.0
 * @category errors
 */
export class RequestTimedOut extends Schema.TaggedError<
  RequestTimedOut,
  { readonly brand: unique symbol }
>()("RequestTimedOut", { url: Schema.String, timeoutMillis: Schema.Finite }) {}

/**
 * Every refusal the polite client adds to `HttpClientError`.
 *
 * @since 0.7.0
 * @category errors
 */
export type CrawlError =
  | RobotsDisallowed
  | OutOfScope
  | ResponseTooLarge
  | RequestTimedOut
  | UnsafeUrl
  | RedirectRejected;

/**
 * The polite client's settings. Only `identity` is required; every default
 * leans towards the site.
 *
 * @since 0.7.0
 * @category models
 */
export interface Options {
  /** Who is crawling (`Identity.make`). */
  readonly identity: Identity;
  /** The least gap between requests to one origin, end to start. Defaults to 1 second. */
  readonly minInterval?: Duration.Input;
  /**
   * The cap on a robots.txt `Crawl-delay` that lengthens the gap. Defaults
   * to {@link MAX_CRAWL_DELAY_SECONDS} seconds.
   */
  readonly maxCrawlDelay?: Duration.Input;
  /** Requests in flight to one origin at once. Defaults to 1. */
  readonly perOriginConcurrency?: number;
  /** Requests in flight across all origins at once. Defaults to 16. */
  readonly maxConcurrency?: number;
  /** Bound on each attempt, body included. Defaults to 30 seconds. */
  readonly timeout?: Duration.Input;
  /** Bound on each body. Defaults to 10 MiB. */
  readonly maxBodyBytes?: number;
  /** Retries of a transient failure (408, 429, 5xx, a network fault). Defaults to 3. */
  readonly retries?: number;
  /**
   * The longest `Retry-After` the client waits for. A longer one ends the
   * retries and returns the response. Defaults to 5 minutes.
   */
  readonly maxRetryAfter?: Duration.Input;
  /** How long a `429` or `503` without `Retry-After` pauses its origin. Defaults to 30 seconds. */
  readonly throttlePause?: Duration.Input;
  /**
   * Redirects followed, each hop checked like a new request, under
   * `Net.withSafeRedirects`' policy. Defaults to 5; one more, or a broken
   * chain, fails with `Net.RedirectRejected`.
   */
  readonly maxRedirects?: number;
  /** Whether to use the HTTP cache (`HttpCache.cached`). Defaults to `true`. */
  readonly cache?: boolean;
  /** The robots.txt cache. Defaults to an in-memory one per client that honours its TTLs. */
  readonly robotsCache?: RobotsCache;
  /** Which URLs the crawl may reach, after the SSRF check. Defaults to every public URL. */
  readonly inScope?: (url: URL) => boolean;
}

const DEFAULT_MIN_INTERVAL = Duration.seconds(1);
const DEFAULT_TIMEOUT = Duration.seconds(30);
const DEFAULT_MAX_BODY_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_RETRY_AFTER = Duration.minutes(5);
const DEFAULT_THROTTLE_PAUSE = Duration.seconds(30);

/** The gap the policy layer chose for the request in flight (robots' `Crawl-delay` or the minimum). */
const CurrentInterval = Context.Reference<Duration.Duration>(
  "@thomasfosterau/effect-ext/Crawl/CurrentInterval",
  { defaultValue: () => DEFAULT_MIN_INTERVAL },
);

/** Identity headers on every request, and `fetch` told to leave redirects to the client. */
const identified = <E, R>(client: HttpClient.HttpClient.With<E, R>, identity: Identity) =>
  around(client, (request, execute) =>
    Effect.flatMap(Effect.serviceOption(FetchHttpClient.RequestInit), (init) =>
      execute(
        HttpClientRequest.setHeaders(request, {
          "user-agent": identity.userAgent,
          ...Option.match(identity.from, { onNone: () => ({}), onSome: (from) => ({ from }) }),
        }),
      ).pipe(
        Effect.provideService(FetchHttpClient.RequestInit, {
          ...Option.getOrElse(init, () => ({})),
          redirect: "manual",
        }),
      ),
    ),
  );

/** One attempt: sent, read into memory under the cap, all within the timeout. */
const bounded = <E, R>(
  client: HttpClient.HttpClient.With<E, R>,
  timeout: Duration.Duration,
  maxBytes: number,
) =>
  around(client, (request, execute) =>
    Effect.gen(function* () {
      const response = yield* execute(request);
      const body = yield* readBounded(response, maxBytes);
      if (Option.isNone(body)) {
        return yield* new ResponseTooLarge({ url: request.url, maxBytes });
      }
      return rebuild(request, response.status, { ...response.headers }, body.value);
    }).pipe(
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () =>
          Effect.fail(
            new RequestTimedOut({ url: request.url, timeoutMillis: Duration.toMillis(timeout) }),
          ),
      }),
    ),
  );

/** How long a throttling response asks its origin to wait. */
const throttleOf = (
  response: HttpClientResponse.HttpClientResponse,
  now: number,
  fallback: Duration.Duration,
  cap: Duration.Duration,
): Option.Option<Duration.Duration> => {
  if (response.status !== 429 && response.status !== 503) return Option.none();
  const asked = Option.flatMap(Headers.get(response.headers, "retry-after"), (value) =>
    Result.match(Headers.parseRetryAfter(value), {
      onFailure: () => Option.none(),
      onSuccess: (retryAfter) => Option.some(Headers.retryAfterDelay(retryAfter, now)),
    }),
  );
  return Option.some(
    Duration.min(
      Option.getOrElse(asked, () => fallback),
      cap,
    ),
  );
};

/** Per-origin slots, per-origin and global concurrency, and the pause a throttle asks for. */
const pacedClient = <E, R>(
  client: HttpClient.HttpClient.With<E, R>,
  options: {
    readonly global: Semaphore.Semaphore;
    readonly perOrigin: number;
    readonly throttlePause: Duration.Duration;
    readonly maxRetryAfter: Duration.Duration;
  },
) => {
  // One semaphore per origin with a request in progress or waiting: the
  // last user out removes it, so a broad crawl does not keep one per origin
  // it has ever seen.
  const semaphores = MutableHashMap.empty<
    string,
    { readonly semaphore: Semaphore.Semaphore; users: number }
  >();
  const withOriginPermit =
    (origin: string) =>
    <A, E2, R2>(effect: Effect.Effect<A, E2, R2>): Effect.Effect<A, E2, R2> =>
      Effect.suspend(() => {
        const slot = Option.getOrElse(MutableHashMap.get(semaphores, origin), () => {
          const created = { semaphore: Semaphore.makeUnsafe(options.perOrigin), users: 0 };
          MutableHashMap.set(semaphores, origin, created);
          return created;
        });
        slot.users += 1;
        return effect.pipe(
          Semaphore.withPermit(slot.semaphore),
          Effect.ensuring(
            Effect.sync(() => {
              slot.users -= 1;
              if (slot.users === 0) MutableHashMap.remove(semaphores, origin);
            }),
          ),
        );
      });
  return around(client, (request, execute) =>
    Effect.gen(function* () {
      const origin = new URL(request.url).origin;
      const interval = yield* CurrentInterval;
      const store = yield* PacingStore;
      // The origin's permit and its pacing come first; the global permit is
      // held only while the request is in flight, so requests queued behind
      // one origin never keep the others waiting.
      return yield* Effect.gen(function* () {
        const now = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
        const start = yield* store.reserve(origin, Duration.toMillis(interval), now);
        if (start > now) yield* Effect.sleep(Duration.millis(start - now));
        const response = yield* execute(request).pipe(
          Semaphore.withPermit(options.global),
          Effect.ensuring(
            Effect.flatMap(
              Effect.clockWith((clock) => clock.currentTimeMillis),
              (end) => store.defer(origin, end + Duration.toMillis(interval)),
            ),
          ),
        );
        const after = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
        const throttle = throttleOf(response, after, options.throttlePause, options.maxRetryAfter);
        if (Option.isSome(throttle)) yield* pause(origin, throttle.value);
        return response;
      }).pipe(withOriginPermit(origin));
    }),
  );
};

/** A redirect hop the SSRF-safe policy refused, as the transport failure robots.txt sees. */
const refusedHop = (cause: UnsafeUrl | RedirectRejected): HttpClientError.HttpClientError =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.TransportError({
      request: HttpClientRequest.get(cause.url),
      cause,
      description: cause.message,
    }),
  });

/**
 * Builds the polite client over the `HttpClient` in context. Each request,
 * and each redirect hop, goes through, in order:
 *
 * 1. the SSRF check (`Net.checkUrl`, or `Net.checkUrlResolved` when a
 *    `Net.HostResolver` is in context, as `NetNode.layerResolver` provides
 *    on Node) and `inScope`;
 * 2. robots.txt for the identity's token, fetched once per origin and
 *    cached; a disallow, or an unreadable robots.txt, fails with
 *    {@link RobotsDisallowed}, and a `Crawl-delay` lengthens the gap;
 * 3. the HTTP cache, which answers fresh `GET`s without a request;
 * 4. retries of transient failures, honouring `Retry-After`;
 * 5. pacing: the origin's next slot from {@link PacingStore}, per-origin
 *    and global concurrency, and a pause of the whole origin on a `429` or
 *    `503`;
 * 6. the identity headers, the timeout and the body cap.
 *
 * Redirects are followed by the client under `Net.withSafeRedirects`' policy
 * (so step 1 and 2 run per hop, credentials never cross origins, and a
 * broken chain fails with `Net.RedirectRejected`), which the `fetch` client
 * allows only with `redirect: "manual"`; the client sets that on
 * `FetchHttpClient.RequestInit` itself.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as HttpClient from "effect/http/HttpClient"
 * import * as HttpClientResponse from "effect/http/HttpClientResponse"
 * import { HttpCache, Identity, Pacing, PoliteClient } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const site = HttpClient.make((request) =>
 *   Effect.succeed(
 *     HttpClientResponse.fromWeb(
 *       request,
 *       request.url.endsWith("/robots.txt") ? new Response("User-agent: *\nDisallow: /private") : new Response("hello"),
 *     ),
 *   ),
 * )
 * const program = Effect.gen(function* () {
 *   const identity = yield* Identity.make({ token: "ExampleBot", userAgent: "ExampleBot/1.0 (+https://example.com/bot)" })
 *   const client = yield* PoliteClient.make({ identity })
 *   const page = yield* client.get("https://example.com/")
 *   const refused = yield* Effect.flip(client.get("https://example.com/private"))
 *   return [yield* page.text, refused._tag]
 * })
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provideService(HttpClient.HttpClient, site),
 *     Effect.provide(Layer.mergeAll(Pacing.layerMemory, HttpCache.layerMemory)),
 *   ),
 * ).then(console.log) // ["hello", "RobotsDisallowed"]
 * ```
 *
 * @since 0.7.0
 * @category constructors
 */
export const make = (
  options: Options,
): Effect.Effect<
  HttpClient.HttpClient.With<
    HttpClientError.HttpClientError | CrawlError,
    PacingStore | HttpCacheStore
  >,
  never,
  HttpClient.HttpClient
> =>
  Effect.gen(function* () {
    const base = yield* HttpClient.HttpClient;
    const timeout = Duration.fromInputUnsafe(options.timeout ?? DEFAULT_TIMEOUT);
    const minInterval = Duration.fromInputUnsafe(options.minInterval ?? DEFAULT_MIN_INTERVAL);
    const maxCrawlDelay = Duration.fromInputUnsafe(
      options.maxCrawlDelay ?? Duration.seconds(MAX_CRAWL_DELAY_SECONDS),
    );
    const maxRetryAfter = Duration.fromInputUnsafe(
      options.maxRetryAfter ?? DEFAULT_MAX_RETRY_AFTER,
    );
    const global = yield* Semaphore.make(Math.max(1, options.maxConcurrency ?? 16));

    const sending = identified(base, options.identity);
    const attempt = bounded(sending, timeout, options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES);
    const paced = pacedClient(attempt, {
      global,
      perOrigin: Math.max(1, options.perOriginConcurrency ?? 1),
      throttlePause: Duration.fromInputUnsafe(options.throttlePause ?? DEFAULT_THROTTLE_PAUSE),
      maxRetryAfter,
    });
    const retried = HttpClient.retryTransient(paced, {
      retryOn: "errors-and-responses",
      times: Math.max(0, options.retries ?? 3),
      schedule: Schedule.exponential("1 second").pipe(
        Schedule.jittered,
        Schedule.while(HttpClient.retryAfterAtMost(maxRetryAfter)),
      ),
    });
    const withCache: HttpClient.HttpClient.With<
      HttpClientError.HttpClientError | ResponseTooLarge | RequestTimedOut,
      PacingStore | HttpCacheStore
    > =
      options.cache === false
        ? // Widened to the cached client's requirements, so both branches share a type.
          around<
            HttpClientError.HttpClientError | ResponseTooLarge | RequestTimedOut,
            PacingStore,
            HttpClientError.HttpClientError | ResponseTooLarge | RequestTimedOut,
            PacingStore | HttpCacheStore
          >(retried, (request, execute) => execute(request))
        : cached(retried);

    const robotsCache = options.robotsCache ?? (yield* memoryRobotsCache);
    // On a runtime with a private network (Node), a `HostResolver` in context
    // makes the SSRF check judge the addresses a name resolves to too.
    const resolver = yield* Effect.serviceOption(HostResolver);
    const checkTarget = (target: string) =>
      Option.match(resolver, {
        onNone: () => Effect.fromResult(checkUrl(target)),
        onSome: (service) => Effect.provideService(checkUrlResolved(target), HostResolver, service),
      });
    // robots.txt itself is fetched identified, SSRF-checked per hop and
    // bounded in time (and in size, by `fetchRobots`, which truncates rather
    // than refuses an oversized body), but neither paced nor checked
    // against robots.txt.
    const robotsClient: HttpClient.HttpClient = HttpClient.transformResponse(
      withSafeRedirects({ maxHops: options.maxRedirects ?? 5 })(sending),
      // `fetchRobots` takes a plain `HttpClient`: a refused hop reaches it as
      // the transport failure it is from robots.txt's point of view (RFC 9309
      // §2.3.1.3: unreachable, so a full disallow), with the refusal as cause.
      Effect.catchTags({
        UnsafeUrl: (cause) => Effect.fail(refusedHop(cause)),
        RedirectRejected: (cause) => Effect.fail(refusedHop(cause)),
      }),
    );
    const checkRobots = makeRobotsChecker({
      userAgent: options.identity.userAgent,
      userAgentToken: options.identity.token,
      cache: robotsCache,
      timeout,
      maxCrawlDelaySeconds: Duration.toSeconds(maxCrawlDelay),
      // A robots.txt the SSRF check refused was never asked for: not cached.
      isRefusal: (error) =>
        error.reason._tag === "TransportError" && Schema.is(UnsafeUrl)(error.reason.cause),
    });

    const policy = around(withCache, (request, execute) =>
      Effect.gen(function* () {
        const url = yield* checkTarget(request.url);
        if (options.inScope !== undefined && !options.inScope(url)) {
          return yield* new OutOfScope({ url: request.url });
        }
        const decision = yield* checkRobots(request.url).pipe(
          Effect.provideService(HttpClient.HttpClient, robotsClient),
        );
        if (!decision.allowed) {
          return yield* new RobotsDisallowed({ url: request.url, reason: decision.reason });
        }
        const interval = Option.match(decision.crawlDelaySeconds, {
          onNone: () => minInterval,
          onSome: (delay) =>
            Duration.max(minInterval, Duration.min(Duration.seconds(delay), maxCrawlDelay)),
        });
        return yield* Effect.provideService(execute(request), CurrentInterval, interval);
      }),
    );
    return withSafeRedirects({ maxHops: options.maxRedirects ?? 5 })(policy);
  });

/**
 * The polite client as a service. Its error channel carries the
 * {@link CrawlError} refusals beside `HttpClientError`, so it is a service of
 * its own rather than `HttpClient.HttpClient`.
 *
 * @since 0.7.0
 * @category services
 */
export class PoliteClient extends Context.Service<
  PoliteClient,
  HttpClient.HttpClient.With<HttpClientError.HttpClientError | CrawlError>
>()("@thomasfosterau/effect-ext/Crawl/PoliteClient") {}

/**
 * {@link make} as a layer, over the `HttpClient`, {@link PacingStore} and
 * {@link HttpCacheStore} it is given: share the stores between processes by
 * providing persistent ones.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as Option from "effect/Option"
 * import * as HttpClient from "effect/http/HttpClient"
 * import * as HttpClientResponse from "effect/http/HttpClientResponse"
 * import { HttpCache, Pacing, PoliteClient } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const site = HttpClient.make((request) => Effect.succeed(HttpClientResponse.fromWeb(request, new Response("hello"))))
 * const Polite = PoliteClient.layer({
 *   identity: { token: "ExampleBot", userAgent: "ExampleBot/1.0 (+https://example.com/bot)", from: Option.none() },
 * }).pipe(
 *   Layer.provide(Layer.mergeAll(Layer.succeed(HttpClient.HttpClient, site), Pacing.layerMemory, HttpCache.layerMemory)),
 * )
 * const program = Effect.gen(function* () {
 *   const client = yield* PoliteClient.PoliteClient
 *   const response = yield* client.get("https://example.com/")
 *   return yield* response.text
 * })
 * Effect.runPromise(Effect.provide(program, Polite)).then(console.log) // "hello"
 * ```
 *
 * @since 0.7.0
 * @category layers
 */
export const layer = (
  options: Options,
): Layer.Layer<PoliteClient, never, HttpClient.HttpClient | PacingStore | HttpCacheStore> =>
  Layer.effect(
    PoliteClient,
    Effect.gen(function* () {
      const client = yield* make(options);
      const stores = yield* Effect.context<PacingStore | HttpCacheStore>();
      return HttpClient.transformResponse(client, Effect.provideContext(stores));
    }),
  );

/**
 * {@link layer} with in-memory pacing and HTTP cache stores, for a crawler
 * that runs in one process.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as Option from "effect/Option"
 * import * as HttpClient from "effect/http/HttpClient"
 * import * as HttpClientResponse from "effect/http/HttpClientResponse"
 * import { PoliteClient } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const site = HttpClient.make((request) => Effect.succeed(HttpClientResponse.fromWeb(request, new Response("hello"))))
 * const Polite = PoliteClient.layerMemory({
 *   identity: { token: "ExampleBot", userAgent: "ExampleBot/1.0 (+https://example.com/bot)", from: Option.none() },
 * }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, site)))
 * const program = Effect.gen(function* () {
 *   const client = yield* PoliteClient.PoliteClient
 *   const response = yield* client.get("https://example.com/")
 *   return response.status
 * })
 * Effect.runPromise(Effect.provide(program, Polite)).then(console.log) // 200
 * ```
 *
 * @since 0.7.0
 * @category layers
 */
export const layerMemory = (
  options: Options,
): Layer.Layer<PoliteClient, never, HttpClient.HttpClient> =>
  layer(options).pipe(Layer.provide(Layer.mergeAll(pacingLayerMemory, cacheLayerMemory)));
