import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Gamepads } from "@thomasfosterau/effect-platform-browser";
import { TestFrames, TestGamepads } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const page = Layer.merge(TestGamepads.layer(), TestFrames.layer());
const start = { startImmediately: true };

describe("Gamepads.states", () => {
  it.live("emits when a pad changes, once per change, from the frame it changed in", () =>
    Effect.gen(function* () {
      const control = yield* TestGamepads.Control;
      const frames = yield* TestFrames.Control;
      // The stream reads the pads after the frame, not in it.
      const frame = Effect.andThen(frames.frame(), Effect.sleep("2 millis"));
      const seen: Array<ReadonlyArray<Gamepads.GamepadState>> = [];
      const fiber = yield* Effect.forkChild(
        Stream.runForEach(Stream.take(Gamepads.states, 3), (pads) =>
          Effect.sync(() => {
            seen.push(pads);
          }),
        ),
        start,
      );
      // No pad yet: nothing to say.
      yield* frame;
      yield* frame;
      const before = seen.length;
      const index = yield* control.connect("Pad", { buttons: 2, axes: 2 });
      yield* frame;
      // Nothing moved in this one.
      yield* frame;
      yield* control.press(index, 1, 0.5);
      yield* frame;
      yield* control.press(index, 1, 0);
      yield* control.move(index, 0, -1);
      yield* frame;
      yield* Fiber.join(fiber);
      const up = { pressed: false, touched: false, value: 0 };
      expect(before).toBe(0);
      expect(seen.map(([pad]) => ({ buttons: pad?.buttons, axes: pad?.axes }))).toStrictEqual([
        { buttons: [up, up], axes: [0, 0] },
        { buttons: [up, { pressed: true, touched: true, value: 0.5 }], axes: [0, 0] },
        { buttons: [up, up], axes: [-1, 0] },
      ]);
      expect((yield* frames.pending).frames).toBe(0);
    }).pipe(Effect.provide(page)),
  );
});

describe("Gamepads.connections", () => {
  it.effect("names each pad plugged in or out, and keeps the others' indexes", () =>
    Effect.gen(function* () {
      const control = yield* TestGamepads.Control;
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(Gamepads.connections, 3)),
        start,
      );
      yield* Effect.yieldNow;
      const first = yield* control.connect("One");
      const second = yield* control.connect("Two", { mapping: "", buttons: 0, axes: 0 });
      yield* control.disconnect(first);
      yield* control.disconnect(first);
      yield* control.press(first, 0);
      expect(yield* Fiber.join(fiber)).toStrictEqual([
        { type: "connected", index: first, id: "One" },
        { type: "connected", index: second, id: "Two" },
        { type: "disconnected", index: first, id: "One" },
      ]);
      expect(
        (yield* Gamepads.connected).map(({ index, buttons }) => [index, buttons]),
      ).toStrictEqual([[second, []]]);
    }).pipe(Effect.provide(page)),
  );
});

describe("Gamepads.rumble", () => {
  it.effect("shakes the pad, and stops the motors when interrupted", () =>
    Effect.gen(function* () {
      const control = yield* TestGamepads.Control;
      const index = yield* control.connect("Pad");
      const fiber = yield* Effect.forkChild(
        Gamepads.rumble(index, { duration: "1 second", strongMagnitude: 1, weakMagnitude: 0.5 }),
        start,
      );
      const during = yield* control.rumbling;
      yield* Fiber.interrupt(fiber);
      expect([during, yield* control.rumbling]).toStrictEqual([1, 0]);
      expect(yield* control.rumbles).toStrictEqual([
        { duration: 1000, strongMagnitude: 1, weakMagnitude: 0.5 },
      ]);
    }).pipe(Effect.provide(TestGamepads.layer({ hold: true }))),
  );

  it.effect("says why it could not", () =>
    Effect.gen(function* () {
      const control = yield* TestGamepads.Control;
      yield* control.connect("No motor", { motor: false });
      yield* control.connect("Too hard", { rumble: "invalid-parameter" });
      yield* control.connect("Only triggers", { rumble: "not-supported" });
      const errors = yield* Effect.forEach(
        [0, 1, 2, 3],
        (index) => Effect.flip(Gamepads.rumble(index, { duration: "1 second" })),
        { concurrency: 1 },
      );
      expect(errors.map(({ reason }) => reason)).toStrictEqual([
        "Unsupported",
        "InvalidRequest",
        "Unsupported",
        "NotFound",
      ]);
      // A cut-short rumble is not an error.
      const index = yield* control.connect("Pad", { rumble: "preempted" });
      yield* Gamepads.rumble(index, { duration: "1 second" });
    }).pipe(Effect.provide(TestGamepads.layer())),
  );
});

describe("Gamepads", () => {
  it.effect("fails NotAllowed where a policy forbids it", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(Gamepads.connected)).reason).toBe("NotAllowed");
    }).pipe(Effect.provide(TestGamepads.layer({ denied: true }))),
  );

  it.effect("fails Unsupported without the API", () =>
    Effect.gen(function* () {
      const errors = yield* Effect.all(
        [
          Effect.flip(Gamepads.connected),
          Effect.flip(Stream.runDrain(Gamepads.connections)),
          Effect.flip(Gamepads.rumble(0, { duration: "1 second" })),
        ],
        { concurrency: 1 },
      );
      expect(errors.map(({ reason }) => reason)).toStrictEqual([
        "Unsupported",
        "Unsupported",
        "Unsupported",
      ]);
    }).pipe(Effect.provide(TestGamepads.layer({ supported: false }))),
  );
});
