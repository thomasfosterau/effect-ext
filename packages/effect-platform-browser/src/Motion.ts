/**
 * Device orientation and motion as an Effect service: which way a phone is
 * held, and how it is moving.
 *
 * Safari on iOS fires nothing until {@link requestPermission} has been called
 * from a user gesture and granted, and recent Chromium has the same prompt.
 * A browser without one is not asked, and the answer there is `"granted"`. A desktop browser has the events but usually no sensor:
 * the streams then stay silent, or give one reading of `None`s.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { reasonOf } from "./internal/dom.ts";
import { ambientMotion } from "./internal/globals.ts";

/**
 * The slice of a `DeviceOrientationEvent` this module reads: angles in
 * degrees, `null` where the device can't say.
 *
 * @since 0.15.0
 * @category models
 */
export interface OrientationEventLike {
  readonly alpha: number | null;
  readonly beta: number | null;
  readonly gamma: number | null;
}

/**
 * The slice of a `DeviceMotionEvent` this module reads, `null` where the
 * device can't say.
 *
 * @since 0.15.0
 * @category models
 */
export interface MotionEventLike {
  readonly acceleration: AxesLike | null;
  readonly accelerationIncludingGravity: AxesLike | null;
  readonly rotationRate: OrientationEventLike | null;
  readonly interval: number;
}

/**
 * An acceleration as the platform gives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface AxesLike {
  readonly x: number | null;
  readonly y: number | null;
  readonly z: number | null;
}

/**
 * What {@link make} builds over: the window the events fire on, which of them
 * the agent has, and the permission prompts it requires (iOS has one per kind
 * of event).
 *
 * @since 0.15.0
 * @category models
 */
export interface MotionEnvironment {
  readonly window: Stream.EventListener<any>;
  readonly supported: Supported;
  readonly permissions: ReadonlyArray<() => Promise<string>>;
}

/**
 * Which events the agent has. `absolute` is orientation from north.
 *
 * @since 0.15.0
 * @category models
 */
export interface Supported {
  readonly orientation: boolean;
  readonly absolute: boolean;
  readonly motion: boolean;
}

/**
 * Which way the device is held, in degrees: turned about the axis out of the
 * screen (`alpha`, 0 to 360), tipped front to back (`beta`, −180 to 180), and
 * tipped side to side (`gamma`, −90 to 90).
 *
 * @since 0.15.0
 * @category models
 */
export interface Orientation {
  readonly alpha: Option.Option<number>;
  readonly beta: Option.Option<number>;
  readonly gamma: Option.Option<number>;
}

/**
 * An acceleration, in metres per second squared: `x` to the right of the
 * screen, `y` to its top, `z` out of it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * How fast the device is turning about each axis, in degrees per second.
 *
 * @since 0.15.0
 * @category models
 */
export interface RotationRate {
  readonly alpha: number;
  readonly beta: number;
  readonly gamma: number;
}

/**
 * How the device is moving. `acceleration` leaves gravity out, which takes a
 * gyroscope; `interval` is how often readings come.
 *
 * @since 0.15.0
 * @category models
 */
export interface MotionReading {
  readonly acceleration: Option.Option<Vec3>;
  readonly accelerationIncludingGravity: Option.Option<Vec3>;
  readonly rotationRate: Option.Option<RotationRate>;
  readonly interval: Duration.Duration;
}

/**
 * What {@link orientation} takes: `absolute` measures from north, where the
 * device has a compass, instead of from wherever it started.
 *
 * @since 0.15.0
 * @category models
 */
export interface OrientationOptions {
  readonly absolute?: boolean;
}

/**
 * Why there are no readings.
 *
 * - `Unsupported` — the agent lacks these events.
 * - `NotAllowed` — the permission was asked for without a user gesture.
 * - `Failed` — any other rejection; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type MotionErrorReason = "Unsupported" | "NotAllowed" | "Failed";

/**
 * Orientation or motion the agent does not give.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Motion } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.flip(Motion.make().requestPermission)).then((error) =>
 *   console.log(error.reason), // "Unsupported"
 * )
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class MotionError extends Schema.TaggedError<
  MotionError,
  { readonly brand: unique symbol }
>()("MotionError", {
  reason: Schema.Literals(["Unsupported", "NotAllowed", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const failure = (reason: MotionErrorReason, cause: unknown): MotionError =>
  new MotionError({ reason, cause, message: `device motion: ${reason}` });

const REASONS = {
  NotAllowedError: "NotAllowed",
} as const satisfies Record<string, MotionErrorReason>;

/**
 * The motion service. Provide {@link layer} in a page, or `TestMotion.layer`
 * from `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — which events the agent has.
 * - `requestPermission` — asks for the events, where the agent requires it.
 * - `orientation` — which way the device is held, as it changes.
 * - `motion` — how it is moving, at a steady rate.
 *
 * @since 0.15.0
 * @category services
 */
export class Motion extends Context.Service<
  Motion,
  {
    readonly supported: Supported;
    readonly requestPermission: Effect.Effect<"granted" | "denied", MotionError>;
    readonly orientation: (options?: OrientationOptions) => Stream.Stream<Orientation, MotionError>;
    readonly motion: Stream.Stream<MotionReading, MotionError>;
  }
>()("@thomasfosterau/effect-platform-browser/Motion") {}

const toOrientation = ({ alpha, beta, gamma }: OrientationEventLike): Orientation => ({
  alpha: Option.fromNullOr(alpha),
  beta: Option.fromNullOr(beta),
  gamma: Option.fromNullOr(gamma),
});

const toVec3 = (axes: AxesLike | null): Option.Option<Vec3> =>
  Option.flatMap(Option.fromNullOr(axes), ({ x: xValue, y: yValue, z: zValue }) =>
    Option.all({
      x: Option.fromNullOr(xValue),
      y: Option.fromNullOr(yValue),
      z: Option.fromNullOr(zValue),
    }),
  );

const toMotion = (event: MotionEventLike): MotionReading => ({
  acceleration: toVec3(event.acceleration),
  accelerationIncludingGravity: toVec3(event.accelerationIncludingGravity),
  rotationRate: Option.flatMap(Option.fromNullOr(event.rotationRate), ({ alpha, beta, gamma }) =>
    Option.all({
      alpha: Option.fromNullOr(alpha),
      beta: Option.fromNullOr(beta),
      gamma: Option.fromNullOr(gamma),
    }),
  ),
  interval: Duration.millis(event.interval),
});

/** Each `type` event's reading. A slow consumer gets the latest ones, not a backlog. */
const readings = <A>(
  window: MotionEnvironment["window"],
  type: string,
  read: (event: OrientationEventLike & MotionEventLike) => A,
): Stream.Stream<A> =>
  Stream.callback<A>(
    (queue) => {
      const onEvent = (event: OrientationEventLike & MotionEventLike): void => {
        Queue.offerUnsafe(queue, read(event));
      };
      return Effect.acquireRelease(
        Effect.sync(() => window.addEventListener(type, onEvent)),
        () => Effect.sync(() => window.removeEventListener(type, onEvent)),
      );
    },
    { bufferSize: 16, strategy: "sliding" },
  );

const unsupported = failure("Unsupported", undefined);

/**
 * Builds the {@link Motion} service over a window; without one, everything
 * fails `Unsupported`. {@link layer} passes the ambient one.
 *
 * @example
 * ```ts
 * import { Motion } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(Motion.make().supported) // { orientation: false, absolute: false, motion: false }
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (environment?: MotionEnvironment): Motion["Service"] => {
  if (environment === undefined) {
    return Motion.of({
      supported: { orientation: false, absolute: false, motion: false },
      requestPermission: Effect.fail(unsupported),
      orientation: () => Stream.fail(unsupported),
      motion: Stream.fail(unsupported),
    });
  }
  const { window, supported, permissions } = environment;
  return Motion.of({
    supported,
    requestPermission: Effect.map(
      // Together, so both ask within the one user gesture.
      Effect.forEach(
        permissions,
        (ask) =>
          Effect.tryPromise({
            try: ask,
            catch: (cause) => failure(reasonOf(cause, REASONS, "Failed"), cause),
          }),
        { concurrency: "unbounded" },
      ),
      (answers) => (Array.every(answers, (answer) => answer === "granted") ? "granted" : "denied"),
    ),
    orientation: (options) => {
      const absolute = options?.absolute === true;
      if (!(absolute ? supported.absolute : supported.orientation)) return Stream.fail(unsupported);
      return readings(
        window,
        absolute ? "deviceorientationabsolute" : "deviceorientation",
        toOrientation,
      );
    },
    motion: supported.motion
      ? readings(window, "devicemotion", toMotion)
      : Stream.fail(unsupported),
  });
};

/**
 * The {@link Motion} service over the ambient window's events.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Motion } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Motion.Motion.useSync((motion) => motion.supported.motion)
 * Effect.runPromise(Effect.provide(program, Motion.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<Motion> = Layer.sync(Motion, () =>
  make(Option.getOrUndefined(ambientMotion())),
);

/**
 * Asks to read the sensors, where the agent requires it (iOS, recent Chromium): call it from a
 * click handler. `"granted"` without a prompt where it does not.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Motion } from "@thomasfosterau/effect-platform-browser"
 * import { TestMotion } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * Effect.runPromise(
 *   Effect.provide(Motion.requestPermission, TestMotion.layer({ permission: "denied" })),
 * ).then(console.log) // "denied"
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const requestPermission: Effect.Effect<"granted" | "denied", MotionError, Motion> =
  Motion.use((motion) => motion.requestPermission);

/**
 * Which way the device is held, as it changes. With `absolute`, `alpha`
 * counts from north, and an agent that can't fails `Unsupported`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { Motion } from "@thomasfosterau/effect-platform-browser"
 * import { TestMotion } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestMotion.Control
 *   const first = yield* Effect.forkChild(Stream.runHead(Motion.orientation()), {
 *     startImmediately: true,
 *   })
 *   yield* control.tilt({ beta: 45 })
 *   return yield* Fiber.join(first)
 * })
 * Effect.runPromise(Effect.provide(program, TestMotion.layer())).then(console.log)
 * // Some({ alpha: Some(0), beta: Some(45), gamma: Some(0) })
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const orientation = (
  options?: OrientationOptions,
): Stream.Stream<Orientation, MotionError, Motion> =>
  Stream.unwrap(Motion.useSync((service) => service.orientation(options)));

/**
 * How the device is moving, at a steady rate while the stream runs.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Option from "effect/Option"
 * import * as Stream from "effect/Stream"
 * import { Motion } from "@thomasfosterau/effect-platform-browser"
 * import { TestMotion } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestMotion.Control
 *   const first = yield* Effect.forkChild(Stream.runHead(Motion.motion), { startImmediately: true })
 *   yield* control.shake({ x: 12, y: 0, z: 0 })
 *   return yield* Fiber.join(first)
 * })
 * Effect.runPromise(Effect.provide(program, TestMotion.layer())).then((reading) =>
 *   console.log(Option.flatMap(reading, ({ acceleration }) => acceleration)),
 * ) // Some({ x: 12, y: 0, z: 0 })
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const motion: Stream.Stream<MotionReading, MotionError, Motion> = Stream.unwrap(
  Motion.useSync((service) => service.motion),
);
