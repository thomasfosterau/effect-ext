/**
 * Sensors a test reads from, for code that uses `Sensors` (from
 * `@thomasfosterau/effect-platform-worker-shared`): {@link layer} provides the
 * real adapter over them, plus {@link Control}.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Types from "effect/Types";
import {
  make as makeSensors,
  type Readings,
  type SensorConstructors,
  type SensorLike,
  type SensorOptions,
  Sensors,
  type SensorsService,
} from "@thomasfosterau/effect-platform-worker-shared/Sensors";

/**
 * Which sensors the agent has: by default, all of them.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly sensors?: ReadonlyArray<keyof Readings>;
}

/**
 * Drives the sensors.
 *
 * - `read` — gives every running sensor of this kind a reading.
 * - `fail` — stops them with a `DOMException` of this name.
 * - `refuseNext` — makes the next sensor's constructor throw one.
 * - `running` — the options of each sensor of this kind that is running.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly read: <Name extends keyof Readings>(
      sensor: Name,
      reading: Readings[Name],
    ) => Effect.Effect<void>;
    readonly fail: (sensor: keyof Readings, name: string) => Effect.Effect<void>;
    readonly refuseNext: (name: string) => Effect.Effect<void>;
    readonly running: (sensor: keyof Readings) => Effect.Effect<ReadonlyArray<SensorOptions>>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/SensorsControl") {}

/**
 * What {@link make} builds: the service over the in-memory double, and the
 * {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly sensors: SensorsService;
  readonly control: Control["Service"];
}

const EVERY: ReadonlyArray<keyof Readings> = [
  "Accelerometer",
  "LinearAccelerationSensor",
  "GravitySensor",
  "Gyroscope",
  "AbsoluteOrientationSensor",
  "RelativeOrientationSensor",
];

interface Running {
  readonly name: keyof Readings;
  readonly options: SensorOptions;
  readonly sensor: SensorLike & EventTarget;
}

/**
 * Builds in-memory sensors: the `Sensors` service over them, and their
 * {@link Control}.
 *
 * @example
 * ```ts
 * import { TestSensors } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { sensors } = TestSensors.make({ sensors: ["Gyroscope"] })
 * console.log(sensors.supported("Gyroscope"), sensors.supported("Accelerometer")) // true false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const running: Array<Running> = [];
  const refusals: Array<string> = [];
  const constructors: Types.Mutable<SensorConstructors> = {};
  Array.forEach(options?.sensors ?? EVERY, (name) => {
    constructors[name] = class extends EventTarget implements SensorLike {
      // The platform's own, before the first reading.
      readonly timestamp = null;
      readonly #options: SensorOptions;
      constructor(init: SensorOptions = {}) {
        super();
        Array.forEach(refusals.splice(0, 1), (refusal) => {
          throw new DOMException("Refused", refusal);
        });
        this.#options = init;
      }
      start(): void {
        running.push({ name, options: this.#options, sensor: this });
        // A browser may say so before there is anything to read.
        this.dispatchEvent(new Event("reading"));
      }
      stop(): void {
        running.splice(
          0,
          running.length,
          ...Array.filter(running, ({ sensor }) => sensor !== this),
        );
      }
    };
  });
  const of = (sensor: keyof Readings) => Array.filter(running, ({ name }) => name === sensor);
  return {
    sensors: makeSensors(constructors),
    control: Control.of({
      read: (name, reading) =>
        Effect.sync(() =>
          Array.forEach(of(name), ({ sensor }) => {
            Object.assign(sensor, reading);
            sensor.dispatchEvent(new Event("reading"));
          }),
        ),
      fail: (name, exception) =>
        Effect.sync(() =>
          Array.forEach(of(name), ({ sensor }) => {
            const error = new DOMException("Stopped", exception);
            sensor.dispatchEvent(Object.assign(new Event("error"), { error }));
          }),
        ),
      refuseNext: (name) =>
        Effect.sync(() => {
          refusals.push(name);
        }),
      running: (name) => Effect.sync(() => Array.map(of(name), (sensor) => sensor.options)),
    }),
  };
};

/**
 * Provides `Sensors` over in-memory sensors, and their {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { Sensors } from "@thomasfosterau/effect-platform-worker-shared"
 * import { TestSensors } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestSensors.Control
 *   const first = yield* Effect.forkChild(Stream.runHead(Sensors.readings("Gyroscope")), {
 *     startImmediately: true,
 *   })
 *   yield* control.read("Gyroscope", { x: 0, y: 0, z: 1, timestamp: 10 })
 *   return yield* Fiber.join(first)
 * })
 * Effect.runPromise(Effect.provide(program, TestSensors.layer())).then(console.log)
 * // Some({ x: 0, y: 0, z: 1, timestamp: 10 })
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Control> =>
  Layer.syncContext(() => {
    const { sensors, control } = make(options);
    return Context.make(Sensors, sensors).pipe(Context.add(Control, control));
  });
