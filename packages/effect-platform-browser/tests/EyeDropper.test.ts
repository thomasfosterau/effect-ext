import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { EyeDropper } from "@thomasfosterau/effect-platform-browser";
import { TestEyeDropper } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const refusal = Effect.map(Effect.flip(EyeDropper.pick), ({ reason }) => reason);

it.effect("gives the colour picked, or None on Esc", () =>
  Effect.gen(function* () {
    const control = yield* TestEyeDropper.Control;
    const picking = yield* Effect.forkChild(EyeDropper.pick, { startImmediately: true });
    yield* control.pick("#ff8800");
    yield* control.cancel;
    expect([yield* Fiber.join(picking), yield* EyeDropper.pick]).toStrictEqual([
      Option.some("#ff8800"),
      Option.none(),
    ]);
  }).pipe(Effect.provide(TestEyeDropper.layer())),
);

it.effect("closes the eyedropper when it is interrupted", () =>
  Effect.gen(function* () {
    const control = yield* TestEyeDropper.Control;
    const picking = yield* Effect.forkChild(EyeDropper.pick, { startImmediately: true });
    const during = yield* control.open;
    yield* Fiber.interrupt(picking);
    expect([during, yield* control.open]).toStrictEqual([true, false]);
  }).pipe(Effect.provide(TestEyeDropper.layer())),
);

it.effect("says why the browser refused", () =>
  Effect.gen(function* () {
    const control = yield* TestEyeDropper.Control;
    yield* control.deny();
    yield* control.deny("InvalidStateError");
    yield* control.deny("OperationError");
    expect([yield* refusal, yield* refusal, yield* refusal]).toStrictEqual([
      "NotAllowed",
      "InvalidState",
      "Failed",
    ]);
  }).pipe(Effect.provide(TestEyeDropper.layer())),
);

it.effect("fails Unsupported without an EyeDropper", () =>
  Effect.gen(function* () {
    expect((yield* EyeDropper.EyeDropper).supported).toBe(false);
    expect(yield* refusal).toBe("Unsupported");
  }).pipe(Effect.provide(TestEyeDropper.layer({ supported: false }))),
);
