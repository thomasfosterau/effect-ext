import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Motion } from "@thomasfosterau/effect-platform-browser";
import { TestMotion } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

/** The next `count` of `stream`, from now on. */
const listen = <A, E, R>(stream: Stream.Stream<A, E, R>, count: number) =>
  Effect.forkChild(Stream.runCollect(Stream.take(stream, count)), { startImmediately: true });

const still = { alpha: Option.some(0), beta: Option.some(0), gamma: Option.some(0) };

describe("Motion.requestPermission", () => {
  it.effect("lets the readings through once granted", () =>
    Effect.gen(function* () {
      const control = yield* TestMotion.Control;
      const tilts = yield* listen(Motion.orientation(), 1);
      yield* control.tilt({ beta: 10 });
      expect(yield* Motion.requestPermission).toBe("granted");
      yield* control.tilt({ beta: 20 });
      expect(yield* Fiber.join(tilts)).toStrictEqual([{ ...still, beta: Option.some(20) }]);
    }).pipe(Effect.provide(TestMotion.layer({ permission: "granted" }))),
  );

  it.effect("fails NotAllowed when asked without a click", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(Motion.requestPermission)).reason).toBe("NotAllowed");
    }).pipe(Effect.provide(TestMotion.layer({ permission: "NotAllowedError" }))),
  );
});

describe("Motion.requestPermission, asked of no one or refused", () => {
  it.effect("is granted where the agent has no prompt", () =>
    Effect.gen(function* () {
      expect(yield* Motion.requestPermission).toBe("granted");
    }).pipe(Effect.provide(TestMotion.layer())),
  );

  it.effect("is an answer, not a failure", () =>
    Effect.gen(function* () {
      expect(yield* Motion.requestPermission).toBe("denied");
    }).pipe(Effect.provide(TestMotion.layer({ permission: "denied" }))),
  );
});

describe("Motion.orientation", () => {
  it.effect("keeps absolute angles apart, and what the device can't say as None", () =>
    Effect.gen(function* () {
      const control = yield* TestMotion.Control;
      const relative = yield* listen(Motion.orientation(), 1);
      const absolute = yield* listen(Motion.orientation({ absolute: true }), 1);
      yield* control.tilt({ alpha: 90, gamma: null }, { absolute: true });
      yield* control.tilt({ alpha: 5 });
      expect(yield* Fiber.join(absolute)).toStrictEqual([
        { ...still, alpha: Option.some(90), gamma: Option.none() },
      ]);
      expect(yield* Fiber.join(relative)).toStrictEqual([{ ...still, alpha: Option.some(5) }]);
    }).pipe(Effect.provide(TestMotion.layer())),
  );
});

describe("Motion.motion", () => {
  it.effect("reads the movement, without the parts the device lacks a sensor for", () =>
    Effect.gen(function* () {
      const control = yield* TestMotion.Control;
      const readings = yield* listen(Motion.motion, 2);
      yield* control.shake({ x: 1, y: 2, z: 0 });
      yield* control.shake(
        { x: 0, y: 0, z: 0 },
        { acceleration: null, rotationRate: { alpha: 1, beta: null, gamma: 1 }, interval: 20 },
      );
      expect(yield* Fiber.join(readings)).toStrictEqual([
        {
          acceleration: Option.some({ x: 1, y: 2, z: 0 }),
          accelerationIncludingGravity: Option.some({ x: 1, y: 2, z: 9.81 }),
          rotationRate: Option.some({ alpha: 0, beta: 0, gamma: 0 }),
          interval: Duration.millis(16),
        },
        {
          acceleration: Option.none(),
          accelerationIncludingGravity: Option.some({ x: 0, y: 0, z: 9.81 }),
          rotationRate: Option.none(),
          interval: Duration.millis(20),
        },
      ]);
    }).pipe(Effect.provide(TestMotion.layer())),
  );
});

describe("Motion", () => {
  it.effect("fails Unsupported for each event the agent lacks", () =>
    Effect.gen(function* () {
      const { motion } = TestMotion.make({ supported: { absolute: false, motion: false } });
      const none = TestMotion.make({ supported: false }).motion;
      const errors = yield* Effect.all(
        [
          Effect.flip(Stream.runDrain(motion.orientation({ absolute: true }))),
          Effect.flip(Stream.runDrain(motion.motion)),
          Effect.flip(none.requestPermission),
          Effect.flip(Stream.runDrain(none.orientation())),
          Effect.flip(Stream.runDrain(none.motion)),
        ],
        { concurrency: 1 },
      );
      expect(errors.map(({ reason }) => reason === "Unsupported")).toStrictEqual([
        true,
        true,
        true,
        true,
        true,
      ]);
    }),
  );
});
