/**
 * The AI Gateway's per-request controls and what it reports about each
 * request. Every gateway-routed model in this package reads its controls from
 * {@link GatewayOptions} as it sends a request, over the `requestOptions` its
 * constructor was given, and reports the log ids the gateway answers with.
 *
 * @module Gateway
 *
 * @copyright Thomas Foster
 */

import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import { collectLogs, type GatewayLog } from "./internal/logs";

export type { GatewayLog } from "./internal/logs";

/**
 * Controls for one request through the gateway, each sent as a `cf-aig-*`
 * header that overrides the gateway's own setting. An omitted one leaves the
 * gateway's setting in force.
 */
export interface GatewayRequestOptions {
  /** Call the provider even when a cached response exists (`cf-aig-skip-cache`). */
  readonly skipCache?: boolean;
  /**
   * Cache the response for this long, at least 60 seconds, in whole seconds
   * (`cf-aig-cache-ttl`). Caches even where the gateway has caching off.
   */
  readonly cacheTtl?: Duration.Input;
  /**
   * Requests with the same key share a cached response (`cf-aig-cache-key`).
   * Printable ASCII. Doesn't turn caching on by itself.
   */
  readonly cacheKey?: string;
  /** Whether the gateway logs the request (`cf-aig-collect-log`). */
  readonly collectLog?: boolean;
  /** Fail when the response hasn't started within this long (`cf-aig-request-timeout`). */
  readonly requestTimeout?: Duration.Input;
  /** How many times the gateway tries the provider, 1 to 5 (`cf-aig-max-attempts`). */
  readonly maxAttempts?: number;
  /** The wait between tries, up to 60 seconds (`cf-aig-retry-delay`). */
  readonly retryDelay?: Duration.Input;
  /** How the wait grows (`cf-aig-backoff`). */
  readonly backoff?: "constant" | "linear" | "exponential";
  /**
   * Fields to find the request by in the gateway's logs (`cf-aig-metadata`).
   * At most 10, the most the gateway keeps, with no name starting `cf.`.
   */
  readonly metadata?: Readonly<Record<string, string | number | boolean>>;
  /**
   * Never fall back to Cloudflare's Unified Billing: use only the provider
   * key on the request or the gateway (`cf-aig-no-wholesale`).
   */
  readonly noWholesale?: boolean;
}

/**
 * The controls in force for the requests the calling fiber sends. They win,
 * field by field, over a constructor's `requestOptions`. Set them around an
 * effect with {@link withGatewayOptions}, or around a stream with
 * `Stream.provideService(GatewayOptions, …)`.
 */
export const GatewayOptions: Context.Reference<GatewayRequestOptions> =
  Context.Reference<GatewayRequestOptions>(
    "@thomasfosterau/effect-ai-cloudflare/Gateway/GatewayOptions",
    { defaultValue: () => ({}) },
  );

/**
 * Applies controls to every gateway request `self` sends, over any already in
 * force. A control the gateway can't take fails the call with an `AiError`
 * before a request is sent.
 *
 * @example
 * ```ts
 * import { withGatewayOptions } from "@thomasfosterau/effect-ai-cloudflare/Gateway";
 * import { LanguageModel } from "effect/ai";
 *
 * const answer = LanguageModel.generateText({ prompt: "Hello" }).pipe(
 *   withGatewayOptions({ cacheTtl: "1 hour", metadata: { team: "search" } }),
 * );
 * ```
 */
export const withGatewayOptions: {
  (
    options: GatewayRequestOptions,
  ): <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  <A, E, R>(self: Effect.Effect<A, E, R>, options: GatewayRequestOptions): Effect.Effect<A, E, R>;
} = dual(
  2,
  <A, E, R>(self: Effect.Effect<A, E, R>, options: GatewayRequestOptions): Effect.Effect<A, E, R> =>
    Effect.updateService(self, GatewayOptions, (current) => ({ ...current, ...options })),
);

/** A constructor option: the controls its requests carry by default. */
export interface DefaultRequestOptions {
  /**
   * Gateway controls for every request, each overridden by the same field of
   * `Gateway.GatewayOptions` where a call sets it.
   */
  readonly requestOptions?: GatewayRequestOptions;
}

/**
 * Runs `self`, pairing its result with what the gateway reported about each
 * request `self` made through it, in order. Use it for a response with no
 * metadata of its own, such as an embedding's or a decision's; a reranker's
 * and a moderation's also carry them, as `metadata.cloudflare.gateway`.
 *
 * @example
 * ```ts
 * import { withGatewayLogs } from "@thomasfosterau/effect-ai-cloudflare/Gateway";
 * import * as Effect from "effect/Effect";
 * import { LanguageModel } from "effect/ai";
 *
 * const answer = Effect.gen(function* () {
 *   const [response, logs] = yield* withGatewayLogs(
 *     LanguageModel.generateText({ prompt: "Hello" }),
 *   );
 *   return { text: response.text, logIds: logs.map((log) => log.logId) };
 * });
 * ```
 */
export const withGatewayLogs: <A, E, R>(
  self: Effect.Effect<A, E, R>,
) => Effect.Effect<readonly [value: A, logs: ReadonlyArray<GatewayLog>], E, R> = collectLogs;
