import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as Sensors from "@thomasfosterau/effect-platform-worker-shared/Sensors";

/** A sensor with nothing to read until a test gives it something. */
class FakeSensor extends EventTarget {
  readonly timestamp = null;
  readonly calls: Array<string> = [];
  readonly options: unknown;
  constructor(options: unknown) {
    super();
    this.options = options;
    made.push(this);
  }
  start() {
    this.calls.push("start");
  }
  stop() {
    this.calls.push("stop");
  }
  reads(reading: Partial<Sensors.SensorLike>) {
    Object.assign(this, reading);
    this.dispatchEvent(new Event("reading"));
  }
}
const made: Array<FakeSensor> = [];

class RefusedSensor extends FakeSensor {
  constructor(options: unknown) {
    super(options);
    throw new DOMException("Forbidden by policy", "SecurityError");
  }
}

const sensors = Sensors.make({
  Gyroscope: FakeSensor,
  RelativeOrientationSensor: FakeSensor,
  Accelerometer: RefusedSensor,
});

/** Runs `stream` to its end, with the sensor it made. */
const started = <A, E>(stream: Stream.Stream<A, E>) =>
  Effect.map(
    Effect.forkChild(Effect.exit(Stream.runCollect(stream)), { startImmediately: true }),
    (fiber) => ({ fiber, sensor: made.at(-1) }),
  );

describe("Sensors.readings", () => {
  it.effect("starts the sensor, skips an event with nothing to read, and stops at the end", () =>
    Effect.gen(function* () {
      const readings = sensors.readings("Gyroscope", { frequency: 60, referenceFrame: "screen" });
      const { fiber, sensor } = yield* started(Stream.take(readings, 1));
      sensor?.reads({});
      sensor?.reads({ x: 0, y: 1, z: -1, timestamp: 20 });
      expect(yield* Effect.flatten(Fiber.join(fiber))).toStrictEqual([
        { x: 0, y: 1, z: -1, timestamp: 20 },
      ]);
      expect(sensor?.calls).toStrictEqual(["start", "stop"]);
      expect(sensor?.options).toStrictEqual({ frequency: 60, referenceFrame: "screen" });
    }),
  );

  it.effect("reads an orientation as a quaternion", () =>
    Effect.gen(function* () {
      const readings = sensors.readings("RelativeOrientationSensor");
      const { fiber, sensor } = yield* started(Stream.take(readings, 1));
      sensor?.reads({ quaternion: [0, 0, 1, 0], timestamp: 7 });
      expect(yield* Effect.flatten(Fiber.join(fiber))).toStrictEqual([
        { quaternion: [0, 0, 1, 0], timestamp: 7 },
      ]);
    }),
  );

  it.effect("fails with what the sensor reports, stopping it", () =>
    Effect.gen(function* () {
      const { fiber, sensor } = yield* started(sensors.readings("Gyroscope"));
      const error = new DOMException("No gyroscope", "NotReadableError");
      sensor?.dispatchEvent(Object.assign(new Event("error"), { error }));
      const failure = yield* Effect.flip(Effect.flatten(Fiber.join(fiber)));
      expect(failure.reason).toBe("NotReadable");
      expect(sensor?.calls).toStrictEqual(["start", "stop"]);
    }),
  );

  it.effect("fails when the constructor throws, or there is none", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(Stream.runDrain(sensors.readings("Accelerometer")));
      const missing = yield* Effect.flip(Stream.runDrain(sensors.readings("GravitySensor")));
      expect([refused.reason, missing.reason]).toStrictEqual(["NotAllowed", "Unsupported"]);
      expect([
        sensors.supported("Accelerometer"),
        sensors.supported("GravitySensor"),
      ]).toStrictEqual([true, false]);
    }),
  );
});
