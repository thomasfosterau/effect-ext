/** The sensors contract, held by the double, and what only it can say. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { Sensors } from "@thomasfosterau/effect-platform-worker-shared";
import { TestSensors } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { sensorsContract } from "./contract/Sensors.contract.ts";

/** The next `count` of `stream`, from now on. */
const listen = <A, E, R>(stream: Stream.Stream<A, E, R>, count: number) =>
  Effect.forkChild(Stream.runCollect(Stream.take(stream, count)), { startImmediately: true });

sensorsContract("double", TestSensors.layer({ sensors: [] }));

describe("TestSensors", () => {
  it.effect("runs each sensor while it is read, and gives a reading to its own kind", () =>
    Effect.gen(function* () {
      const control = yield* TestSensors.Control;
      const turns = yield* listen(Sensors.readings("Gyroscope", { frequency: 30 }), 1);
      const poses = yield* listen(Sensors.readings("AbsoluteOrientationSensor"), 1);
      const running = yield* control.running("Gyroscope");
      yield* control.read("AbsoluteOrientationSensor", { quaternion: [0, 0, 0, 1], timestamp: 5 });
      expect(yield* Fiber.join(poses)).toStrictEqual([{ quaternion: [0, 0, 0, 1], timestamp: 5 }]);
      yield* control.read("Gyroscope", { x: 1, y: 2, z: 3, timestamp: 6 });
      expect(yield* Fiber.join(turns)).toStrictEqual([{ x: 1, y: 2, z: 3, timestamp: 6 }]);
      expect([running, yield* control.running("Gyroscope")]).toStrictEqual([
        [{ frequency: 30 }],
        [],
      ]);
    }).pipe(Effect.provide(TestSensors.layer())),
  );

  it.effect("fails a running sensor, or the next one to be made", () =>
    Effect.gen(function* () {
      const control = yield* TestSensors.Control;
      const fiber = yield* Effect.forkChild(
        Effect.flip(Stream.runDrain(Sensors.readings("Accelerometer"))),
        { startImmediately: true },
      );
      yield* control.fail("Accelerometer", "NotReadableError");
      expect((yield* Fiber.join(fiber)).reason).toBe("NotReadable");
      yield* control.refuseNext("SecurityError");
      const refused = yield* Effect.flip(Stream.runDrain(Sensors.readings("Accelerometer")));
      expect(refused.reason).toBe("NotAllowed");
    }).pipe(Effect.provide(TestSensors.layer())),
  );
});
