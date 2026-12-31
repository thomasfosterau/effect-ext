/**
 * Where a gateway request's log ids go: to whoever is collecting them.
 *
 * @module internal/logs
 *
 * @copyright Thomas Foster
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

/** What the gateway's response headers say about one request. */
export interface GatewayLog {
  /** The request's log entry, for feedback and look-up (`cf-aig-log-id`). */
  readonly logId: Option.Option<string>;
  /** The request, which has one log entry for each step (`cf-aig-request-id`). */
  readonly requestId: Option.Option<string>;
  /** Which step of a fallback or dynamic route answered (`cf-aig-step`). */
  readonly step: Option.Option<string>;
}

/**
 * The collector in force. A function, so that two are only ever equal by
 * reference and an embedding batch never mixes the calls of two collectors.
 */
export const LogCollector: Context.Reference<(log: GatewayLog) => Effect.Effect<void>> =
  Context.Reference<(log: GatewayLog) => Effect.Effect<void>>(
    "@thomasfosterau/effect-ai-cloudflare/internal/LogCollector",
    { defaultValue: () => () => Effect.void },
  );

/** Runs `self`, pairing its result with the log of each gateway request it made. */
export const collectLogs = <A, E, R>(
  self: Effect.Effect<A, E, R>,
): Effect.Effect<readonly [value: A, logs: ReadonlyArray<GatewayLog>], E, R> =>
  Effect.gen(function* () {
    const logs = yield* Ref.make(Array.empty<GatewayLog>());
    const value = yield* Effect.updateService(
      self,
      LogCollector,
      // An outer collector still sees every request.
      (outer) => (log) => Effect.andThen(Ref.update(logs, Array.append(log)), outer(log)),
    );

    return [value, yield* Ref.get(logs)];
  });
