/**
 * How hard the machine is working (Chromium only), as a stream: to lower a
 * video's resolution or a scene's detail before the page starts to stutter.
 *
 * {@link ComputePressure} is a context reference that defaults, on first
 * read, to the ambient `PressureObserver`.
 *
 * @since 0.15.0
 */
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { reasonOf } from "./PlatformAdapter.ts";

/**
 * How hard the source is working: `nominal` leaves room for more, `fair` is
 * sustainable, `serious` is not for long, and at `critical` the machine is
 * about to slow down.
 *
 * @since 0.15.0
 * @category models
 */
export type PressureState = "nominal" | "fair" | "serious" | "critical";

/**
 * What to watch.
 *
 * @since 0.15.0
 * @category models
 */
export type PressureSource = "cpu";

/**
 * A change of state; `time` is on `performance.now()`'s clock.
 *
 * @since 0.15.0
 * @category models
 */
export interface PressureReading {
  readonly state: PressureState;
  readonly time: number;
}

/**
 * What {@link pressure} takes: how often to sample. The agent chooses without
 * it, and may sample less often than asked.
 *
 * @since 0.15.0
 * @category models
 */
export interface PressureOptions {
  readonly sampleInterval?: Duration.Input;
}

/**
 * The slice of the `PressureObserver` constructor this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export type PressureObserverConstructorLike = new (
  callback: (records: ReadonlyArray<PressureReading>) => void,
) => {
  observe(source: PressureSource, options?: { readonly sampleInterval?: number }): Promise<void>;
  disconnect(): void;
};

/**
 * Why there are no readings.
 *
 * - `Unsupported` — the agent has no such API, or can't read this source.
 * - `NotAllowed` — a permissions policy forbids it.
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type PressureErrorReason = "Unsupported" | "NotAllowed" | "Failed";

/**
 * The pressure could not be read.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { pressure } from "@thomasfosterau/effect-platform-worker-shared/ComputePressure"
 *
 * Effect.runPromise(Effect.flip(Stream.runDrain(pressure("cpu")))).then((error) =>
 *   console.log(error.reason), // "Unsupported" under Node
 * )
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class PressureError extends Schema.TaggedError<
  PressureError,
  { readonly brand: unique symbol }
>()("PressureError", {
  reason: Schema.Literals(["Unsupported", "NotAllowed", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

/**
 * The operations {@link ComputePressure} offers.
 *
 * @since 0.15.0
 * @category services
 */
export interface ComputePressureService {
  /** Whether the agent has a `PressureObserver`. */
  readonly supported: boolean;
  /** The state now, then each change, for as long as the stream runs. */
  readonly pressure: (
    source: PressureSource,
    options?: PressureOptions,
  ) => Stream.Stream<PressureReading, PressureError>;
}

const failure = (reason: PressureErrorReason, cause: unknown): PressureError =>
  new PressureError({ reason, cause, message: `compute pressure: ${reason}` });

const REASONS = {
  NotAllowedError: "NotAllowed",
  NotSupportedError: "Unsupported",
} as const satisfies Record<string, PressureErrorReason>;

const run = (
  Observer: PressureObserverConstructorLike,
  source: PressureSource,
  options: PressureOptions,
): Stream.Stream<PressureReading, PressureError> =>
  Stream.callback<PressureReading, PressureError>(
    (queue) =>
      Effect.acquireRelease(
        Effect.sync(
          () =>
            new Observer((records) => {
              Queue.offerAllUnsafe(
                queue,
                records.map(({ state, time }) => ({ state, time })),
              );
            }),
        ),
        (self) => Effect.sync(() => self.disconnect()),
      ).pipe(
        Effect.flatMap((self) =>
          Effect.tryPromise({
            try: () =>
              options.sampleInterval === undefined
                ? self.observe(source)
                : self.observe(source, {
                    sampleInterval: Duration.toMillis(options.sampleInterval),
                  }),
            catch: (cause) => failure(reasonOf(cause, REASONS, "Failed"), cause),
          }),
        ),
        Effect.catch((error) => Queue.failCause(queue, Cause.fail(error))),
      ),
    { bufferSize: 16, strategy: "sliding" },
  );

/**
 * Builds a {@link ComputePressureService} over a `PressureObserver`; without
 * one, its streams fail `Unsupported`.
 *
 * @example
 * ```ts
 * import { make } from "@thomasfosterau/effect-platform-worker-shared/ComputePressure"
 *
 * console.log(make().supported) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (Observer?: PressureObserverConstructorLike): ComputePressureService => ({
  supported: Observer !== undefined,
  pressure: (source, options = {}) =>
    Observer === undefined
      ? Stream.fail(failure("Unsupported", undefined))
      : run(Observer, source, options),
});

/**
 * The machine's pressure. Defaults to the ambient `PressureObserver`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ComputePressure } from "@thomasfosterau/effect-platform-worker-shared/ComputePressure"
 *
 * Effect.runPromise(ComputePressure.useSync((self) => self.supported)).then(console.log)
 * // false under Node
 * ```
 *
 * @since 0.15.0
 * @category references
 */
export const ComputePressure: Context.Reference<ComputePressureService> =
  /*#__PURE__*/ Context.Reference("@thomasfosterau/effect-platform-worker-shared/ComputePressure", {
    defaultValue: () => {
      // The DOM lib has no `PressureObserver`; `navigator` stops this reading
      // as a weak type, one with no member in common.
      const scope: {
        readonly PressureObserver?: PressureObserverConstructorLike;
      } & Pick<typeof globalThis, "navigator"> = globalThis;
      return make(scope.PressureObserver);
    },
  });

/**
 * How hard `source` is working: the state now, then each change. The agent
 * stops watching when the stream ends.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { pressure } from "@thomasfosterau/effect-platform-worker-shared/ComputePressure"
 *
 * const quality = pressure("cpu", { sampleInterval: "2 seconds" }).pipe(
 *   Stream.map(({ state }) => (state === "serious" || state === "critical" ? 360 : 1080)),
 *   Stream.changes,
 *   Stream.runForEach((height) => Effect.log(`render at ${height}p`)),
 * )
 * Effect.runFork(Effect.ignore(quality))
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const pressure = (
  source: PressureSource,
  options?: PressureOptions,
): Stream.Stream<PressureReading, PressureError> =>
  Stream.unwrap(ComputePressure.useSync((self) => self.pressure(source, options)));
