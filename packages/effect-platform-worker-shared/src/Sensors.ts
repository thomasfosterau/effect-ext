/**
 * The Generic Sensor API (Chromium only) as streams: an accelerometer, a
 * gyroscope or an orientation sensor that runs for as long as someone reads
 * it.
 *
 * {@link Sensors} is a context reference that defaults, on first read, to the
 * ambient sensor constructors, so a page needs no layer. For browsers without
 * them, `effect-platform-browser`'s `Motion` reads the older device events.
 *
 * @since 0.15.0
 */
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { reasonOf } from "./PlatformAdapter.ts";

/**
 * A reading along or about each axis: metres per second squared, or radians
 * per second for the gyroscope. `timestamp` is on `performance.now()`'s clock.
 *
 * @since 0.15.0
 * @category models
 */
export interface AxesReading {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly timestamp: number;
}

/**
 * An orientation as a unit quaternion, `[x, y, z, w]`.
 *
 * @since 0.15.0
 * @category models
 */
export interface QuaternionReading {
  readonly quaternion: readonly [x: number, y: number, z: number, w: number];
  readonly timestamp: number;
}

/**
 * Each sensor, by its constructor's name, and what it reads.
 *
 * @since 0.15.0
 * @category models
 */
export interface Readings {
  readonly Accelerometer: AxesReading;
  readonly LinearAccelerationSensor: AxesReading;
  readonly GravitySensor: AxesReading;
  readonly Gyroscope: AxesReading;
  readonly AbsoluteOrientationSensor: QuaternionReading;
  readonly RelativeOrientationSensor: QuaternionReading;
}

/**
 * How to read: readings per second (the agent caps it, at 60 or so), and
 * whether the axes are the device's or turn with the screen.
 *
 * @since 0.15.0
 * @category models
 */
export interface SensorOptions {
  readonly frequency?: number;
  readonly referenceFrame?: "device" | "screen";
}

/**
 * The slice of a sensor this module uses. Its readings are `null` until the
 * first `reading` event.
 *
 * @since 0.15.0
 * @category models
 */
export interface SensorLike extends Stream.EventListener<any> {
  readonly timestamp: number | null;
  readonly x?: number | null;
  readonly y?: number | null;
  readonly z?: number | null;
  readonly quaternion?: ReadonlyArray<number> | null;
  start(): void;
  stop(): void;
}

/**
 * The agent's sensor constructors, each missing where it has none.
 *
 * @since 0.15.0
 * @category models
 */
export type SensorConstructors = {
  readonly [Name in keyof Readings]?: new (options?: SensorOptions) => SensorLike;
};

/**
 * Why a sensor stopped or never started.
 *
 * - `Unsupported` — the agent has no such sensor class.
 * - `NotAllowed` — the user or a permissions policy forbids it.
 * - `NotReadable` — the device has no such sensor, or can't read it now.
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type SensorErrorReason = "Unsupported" | "NotAllowed" | "NotReadable" | "Failed";

/**
 * A sensor that stopped or never started.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { readings } from "@thomasfosterau/effect-platform-worker-shared/Sensors"
 *
 * Effect.runPromise(Effect.flip(Stream.runDrain(readings("Gyroscope")))).then((error) =>
 *   console.log(error.reason), // "Unsupported" under Node
 * )
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class SensorError extends Schema.TaggedError<
  SensorError,
  { readonly brand: unique symbol }
>()("SensorError", {
  reason: Schema.Literals(["Unsupported", "NotAllowed", "NotReadable", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

/**
 * The operations {@link Sensors} offers.
 *
 * @since 0.15.0
 * @category services
 */
export interface SensorsService {
  /** Whether the agent has this sensor's class; the device may still lack the sensor. */
  readonly supported: (sensor: keyof Readings) => boolean;
  /** The sensor's readings, for as long as the stream runs. */
  readonly readings: <Name extends keyof Readings>(
    sensor: Name,
    options?: SensorOptions,
  ) => Stream.Stream<Readings[Name], SensorError>;
}

const failure = (reason: SensorErrorReason, cause: unknown): SensorError =>
  new SensorError({ reason, cause, message: `sensor: ${reason}` });

const REASONS = {
  NotAllowedError: "NotAllowed",
  SecurityError: "NotAllowed",
  NotReadableError: "NotReadable",
} as const satisfies Record<string, SensorErrorReason>;

const toError = (cause: unknown): SensorError => failure(reasonOf(cause, REASONS, "Failed"), cause);

const axes = ({
  x: xValue,
  y: yValue,
  z: zValue,
  timestamp,
}: SensorLike): Option.Option<AxesReading> =>
  Option.all({
    x: Option.fromNullishOr(xValue),
    y: Option.fromNullishOr(yValue),
    z: Option.fromNullishOr(zValue),
    timestamp: Option.fromNullOr(timestamp),
  });

const Quaternion = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]);

const quaternion = (sensor: SensorLike): Option.Option<QuaternionReading> =>
  Option.all({
    quaternion: Option.flatMap(
      Option.fromNullishOr(sensor.quaternion),
      Schema.decodeUnknownOption(Quaternion),
    ),
    timestamp: Option.fromNullOr(sensor.timestamp),
  });

/** How each sensor's state becomes a reading. */
type Readers = {
  readonly [Name in keyof Readings]: (sensor: SensorLike) => Option.Option<Readings[Name]>;
};

const READERS: Readers = {
  Accelerometer: axes,
  LinearAccelerationSensor: axes,
  GravitySensor: axes,
  Gyroscope: axes,
  AbsoluteOrientationSensor: quaternion,
  RelativeOrientationSensor: quaternion,
};

const run = <A>(
  build: () => SensorLike,
  read: (sensor: SensorLike) => Option.Option<A>,
): Stream.Stream<A, SensorError> =>
  Stream.callback<A, SensorError>(
    (queue) => {
      const onError = ({ error }: { readonly error: unknown }): void => {
        Queue.failCauseUnsafe(queue, Cause.fail(toError(error)));
      };
      return Effect.acquireRelease(
        Effect.try({
          try: () => {
            const sensor = build();
            const onReading = (): void => {
              Option.map(read(sensor), (reading) => Queue.offerUnsafe(queue, reading));
            };
            sensor.addEventListener("reading", onReading);
            sensor.addEventListener("error", onError);
            sensor.start();
            return { sensor, onReading };
          },
          catch: toError,
        }),
        ({ sensor, onReading }) =>
          Effect.sync(() => {
            sensor.stop();
            sensor.removeEventListener("reading", onReading);
            sensor.removeEventListener("error", onError);
          }),
      ).pipe(Effect.catch((error) => Queue.fail(queue, error)));
    },
    { bufferSize: 16, strategy: "sliding" },
  );

/**
 * Builds a {@link SensorsService} over sensor constructors; one that is
 * missing fails its readings `Unsupported`.
 *
 * @example
 * ```ts
 * import { make } from "@thomasfosterau/effect-platform-worker-shared/Sensors"
 *
 * console.log(make({}).supported("Gyroscope")) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (constructors: SensorConstructors): SensorsService => ({
  supported: (sensor) => constructors[sensor] !== undefined,
  readings: (sensor, options) => {
    const Sensor = constructors[sensor];
    return Sensor === undefined
      ? Stream.fail(failure("Unsupported", undefined))
      : run(() => new Sensor(options), READERS[sensor]);
  },
});

/**
 * The device's sensors. Defaults to the ambient constructors.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Sensors } from "@thomasfosterau/effect-platform-worker-shared/Sensors"
 *
 * const program = Sensors.use((sensors) => Effect.succeed(sensors.supported("Accelerometer")))
 * Effect.runPromise(program).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category references
 */
export const Sensors: Context.Reference<SensorsService> = /*#__PURE__*/ Context.Reference(
  "@thomasfosterau/effect-platform-worker-shared/Sensors",
  {
    defaultValue: () => {
      // The DOM lib has no sensors; `navigator` stops this reading as a weak
      // type, one with no member in common.
      const constructors: SensorConstructors & Pick<typeof globalThis, "navigator"> = globalThis;
      return make(constructors);
    },
  },
);

/**
 * A sensor's readings: it starts with the stream and stops with it. The agent
 * may ask the user first. A slow consumer gets the latest readings, not a
 * backlog.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { readings } from "@thomasfosterau/effect-platform-worker-shared/Sensors"
 *
 * const steps = readings("LinearAccelerationSensor", { frequency: 30 }).pipe(
 *   Stream.map(({ x, y, z }) => Math.hypot(x, y, z)),
 *   Stream.filter((force) => force > 3),
 *   Stream.runForEach((force) => Effect.log(`a step, at ${force}`)),
 * )
 * Effect.runFork(Effect.ignore(steps))
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const readings = <Name extends keyof Readings>(
  sensor: Name,
  options?: SensorOptions,
): Stream.Stream<Readings[Name], SensorError> =>
  Stream.unwrap(Sensors.useSync((sensors) => sensors.readings(sensor, options)));
