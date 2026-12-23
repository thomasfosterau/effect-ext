/**
 * A phone a test tilts and shakes, for code that uses `Motion`: {@link layer}
 * provides the real adapter over an in-memory window, plus {@link Control}.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  make as makeMotion,
  Motion,
  type MotionEventLike,
  type OrientationEventLike,
  type OrientationOptions,
  type Supported,
  type Vec3,
} from "../Motion.ts";

/**
 * The phone to pretend to be. `supported` (default: everything) says which
 * events it has, and `false` that it has none. `permission` makes the agent
 * require one, as iOS does, and is the user's answer; a name of a
 * `DOMException` refuses the prompt itself. No event arrives until it is
 * granted.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: Partial<Supported> | false;
  readonly permission?: string;
}

/**
 * Drives the phone.
 *
 * - `tilt` — holds it at these angles (0 where left out), as `absolute` ones
 *   or not.
 * - `shake` — moves it at this acceleration. `rest` replaces parts of the
 *   reading, which by default adds gravity to it, turns nowhere, and comes
 *   every 16 milliseconds.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly tilt: (
      angles: Partial<OrientationEventLike>,
      options?: OrientationOptions,
    ) => Effect.Effect<void>;
    readonly shake: (acceleration: Vec3, rest?: Partial<MotionEventLike>) => Effect.Effect<void>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/MotionControl") {}

/**
 * What {@link make} builds: the service over the in-memory double, and the
 * {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly motion: Motion["Service"];
  readonly control: Control["Service"];
}

const GRAVITY = 9.81;
const STILL: OrientationEventLike = { alpha: 0, beta: 0, gamma: 0 };

/**
 * Builds an in-memory phone: the `Motion` service over it, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestMotion } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { motion } = TestMotion.make({ permission: "NotAllowedError" })
 * Effect.runPromise(Effect.flip(motion.requestPermission)).then((error) =>
 *   console.log(error.reason), // "NotAllowed"
 * )
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const { supported = {}, permission } = options ?? {};
  const window = new EventTarget();
  const state = { granted: permission === undefined };
  const ask = (answer: string) => (): Promise<string> => {
    if (answer !== "granted" && answer !== "denied")
      return Promise.reject(new DOMException("Refused", answer));
    state.granted = answer === "granted";
    return Promise.resolve(answer);
  };
  const dispatch = (type: string, reading: OrientationEventLike | MotionEventLike) =>
    Effect.sync(() => {
      if (state.granted) window.dispatchEvent(Object.assign(new Event(type), reading));
    });
  return {
    motion: makeMotion(
      supported === false
        ? undefined
        : {
            window,
            supported: { orientation: true, absolute: true, motion: true, ...supported },
            permissions: permission === undefined ? [] : [ask(permission), ask(permission)],
          },
    ),
    control: Control.of({
      tilt: (angles, init) =>
        dispatch(init?.absolute === true ? "deviceorientationabsolute" : "deviceorientation", {
          ...STILL,
          ...angles,
        }),
      shake: (acceleration, rest) =>
        dispatch("devicemotion", {
          acceleration,
          accelerationIncludingGravity: { ...acceleration, z: acceleration.z + GRAVITY },
          rotationRate: STILL,
          interval: 16,
          ...rest,
        }),
    }),
  };
};

/**
 * Provides `Motion` over an in-memory phone, and its {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Motion } from "@thomasfosterau/effect-platform-browser"
 * import { TestMotion } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * Effect.runPromise(Effect.provide(Motion.requestPermission, TestMotion.layer())).then(console.log)
 * // "granted": it does not ask
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Motion | Control> =>
  Layer.syncContext(() => {
    const { motion, control } = make(options);
    return Context.make(Motion, motion).pipe(Context.add(Control, control));
  });
