/**
 * Sends the controls of `Gateway.ts` with each request and reads back what the
 * gateway says about it, for every route in this package.
 *
 * @module internal/gateway
 *
 * @copyright Thomas Foster
 */

import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import type { Response } from "effect/ai";
import { Headers, HttpClient, HttpClientError, HttpClientRequest } from "effect/http";
import type * as RerankerModel from "@thomasfosterau/effect-ext/RerankerModel";
import { fields } from "@thomasfosterau/effect-ext/OptionalKey";
import { GatewayOptions, type GatewayRequestOptions } from "../Gateway";
import { collectLogs, type GatewayLog, LogCollector } from "./logs";

const wholeNumber = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** The controls in the units, and within the limits, that the gateway documents. */
const WireOptions = Schema.Struct({
  "cf-aig-skip-cache": Schema.optionalKey(Schema.Boolean),
  "cf-aig-cache-ttl": Schema.optionalKey(wholeNumber.check(Schema.isGreaterThanOrEqualTo(60))),
  "cf-aig-cache-key": Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[\x20-\x7e]+$/))),
  "cf-aig-collect-log": Schema.optionalKey(Schema.Boolean),
  "cf-aig-request-timeout": Schema.optionalKey(wholeNumber),
  "cf-aig-max-attempts": Schema.optionalKey(
    wholeNumber.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
  ),
  "cf-aig-retry-delay": Schema.optionalKey(wholeNumber.check(Schema.isLessThanOrEqualTo(60_000))),
  "cf-aig-backoff": Schema.optionalKey(Schema.Literals(["constant", "linear", "exponential"])),
  "cf-aig-metadata": Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]),
    ).check(
      Schema.isMaxProperties(10),
      Schema.isPropertyNames(Schema.String.check(Schema.isPattern(/^(?!cf\.)/))),
    ),
  ),
  "cf-aig-no-wholesale": Schema.optionalKey(Schema.Boolean),
});

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

type Control = (typeof WireOptions.Type)[keyof typeof WireOptions.Type];

/** A header carries bytes, so metadata outside ASCII is sent as JSON escapes. */
const encodeValue = (value: Control): string =>
  P.isObject(value)
    ? encodeJson(value).replace(
        /[^\x20-\x7e]/g,
        (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
      )
    : String(value);

/** A duration in `unit`s: `NaN`, which no control accepts, for an unreadable one. */
const inUnit = (
  duration: Option.Option<Duration.Input>,
  unit: (duration: Duration.Duration) => number,
) =>
  Option.getOrUndefined(
    Option.map(duration, (input) =>
      Option.match(Duration.fromInput(input), {
        onNone: () => Number.NaN,
        onSome: (parsed) => Math.round(unit(parsed)),
      }),
    ),
  );

/**
 * The `cf-aig-*` headers for the controls in force: the calling fiber's over
 * `defaults`. Fails with the reason when the gateway could not take one.
 */
export const requestHeaders = (
  defaults: GatewayRequestOptions = {},
): Effect.Effect<Record<string, string>, Schema.SchemaError> =>
  Effect.gen(function* () {
    const options = { ...defaults, ...(yield* GatewayOptions) };
    const wire: Readonly<Record<string, Control>> = yield* Schema.decodeEffect(WireOptions)(
      fields({
        "cf-aig-skip-cache": options.skipCache,
        "cf-aig-cache-ttl": inUnit(Option.fromUndefinedOr(options.cacheTtl), Duration.toSeconds),
        "cf-aig-cache-key": options.cacheKey,
        "cf-aig-collect-log": options.collectLog,
        "cf-aig-request-timeout": inUnit(
          Option.fromUndefinedOr(options.requestTimeout),
          Duration.toMillis,
        ),
        "cf-aig-max-attempts": options.maxAttempts,
        "cf-aig-retry-delay": inUnit(Option.fromUndefinedOr(options.retryDelay), Duration.toMillis),
        "cf-aig-backoff": options.backoff,
        "cf-aig-metadata": options.metadata,
        "cf-aig-no-wholesale": options.noWholesale,
      }),
    );
    return R.map(wire, encodeValue);
  });

/** Reports a response's log ids to the current span and to any collector. */
export const recordLog = (headers: Headers.Headers): Effect.Effect<void> =>
  Effect.gen(function* () {
    const log: GatewayLog = {
      logId: Headers.get(headers, "cf-aig-log-id"),
      requestId: Headers.get(headers, "cf-aig-request-id"),
      step: Headers.get(headers, "cf-aig-step"),
    };
    const present = R.getSomes({
      "cloudflare.ai_gateway.log_id": log.logId,
      "cloudflare.ai_gateway.request_id": log.requestId,
      "cloudflare.ai_gateway.step": log.step,
    });
    if (R.isEmptyRecord(present)) {
      return;
    }
    yield* Effect.annotateCurrentSpan(present);
    const collect = yield* LogCollector;
    yield* collect(log);
  });

/**
 * Applies the controls to each of `client`'s requests and records what the
 * gateway answers. Controls it can't take fail the request, unsent, as the
 * `EncodeError` every provider client maps to a non-retryable `AiError`.
 */
export const gatewayClient =
  (defaults?: GatewayRequestOptions) =>
  (client: HttpClient.HttpClient): HttpClient.HttpClient =>
    client.pipe(
      HttpClient.mapRequestEffect((request) =>
        requestHeaders(defaults).pipe(
          Effect.map((headers) => HttpClientRequest.setHeaders(request, headers)),
          Effect.mapError(
            (error) =>
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.EncodeError({
                  request,
                  cause: error,
                  description: `Invalid AI Gateway request options: ${error.message}`,
                }),
              }),
          ),
        ),
      ),
      HttpClient.tap((response) => recordLog(response.headers)),
    );

/**
 * What an embedding batch may not mix: calls whose controls differ, or whose
 * logs go to different collectors.
 */
export const embeddingBatchKey = (context: Context.Context<never>) => [
  Context.get(context, GatewayOptions),
  Context.get(context, LogCollector),
];

const toMetadata = (logs: ReadonlyArray<GatewayLog>): Response.ProviderMetadata => ({
  cloudflare: {
    gateway: Arr.map(logs, (log) =>
      R.getSomes({ logId: log.logId, requestId: log.requestId, step: log.step }),
    ),
  },
});

/**
 * Adds the logs of the requests `self` made to its response's metadata, as
 * `metadata.cloudflare.gateway`, rebuilding the response with `rebuild`.
 */
export const withLogMetadata = <A extends Pick<RerankerModel.RerankResponse, "metadata">, E, R>(
  self: Effect.Effect<A, E, R>,
  rebuild: (response: A, metadata: Response.ProviderMetadata) => A,
): Effect.Effect<A, E, R> =>
  Effect.map(collectLogs(self), ([response, logs]) =>
    Arr.isReadonlyArrayNonEmpty(logs)
      ? rebuild(response, { ...response.metadata, ...toMetadata(logs) })
      : response,
  );
