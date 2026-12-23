import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import { Keyboard } from "@thomasfosterau/effect-platform-browser";
import { TestKeyboard } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

describe("Keyboard.lockKeys", () => {
  it.effect("releases only the keys its own call took last", () =>
    Effect.gen(function* () {
      const control = yield* TestKeyboard.Control;
      const [first, second] = [yield* Scope.make(), yield* Scope.make()];
      yield* Scope.provide(Keyboard.lockKeys(["Escape"]), first);
      yield* Scope.provide(Keyboard.lockKeys(), second);
      yield* Scope.close(first, Exit.void);
      expect(yield* control.locked).toStrictEqual(Option.some([]));
      yield* Scope.close(second, Exit.void);
      expect(yield* control.locked).toStrictEqual(Option.none());
    }).pipe(Effect.provide(TestKeyboard.layer())),
  );

  it.effect("still releases its keys after a later call was refused", () =>
    Effect.gen(function* () {
      const control = yield* TestKeyboard.Control;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Keyboard.lockKeys(["Escape"]);
          yield* control.refuseNext("InvalidAccessError");
          const error = yield* Effect.flip(Keyboard.lockKeys(["Esc"]));
          expect(error.reason).toBe("InvalidRequest");
        }),
      );
      expect(yield* control.locked).toStrictEqual(Option.none());
    }).pipe(Effect.provide(TestKeyboard.layer())),
  );
});

describe("Keyboard.layoutMap", () => {
  it.effect("is what each key types, or why the agent won't say", () =>
    Effect.gen(function* () {
      const control = yield* TestKeyboard.Control;
      expect(HashMap.get(yield* Keyboard.layoutMap, "KeyQ")).toStrictEqual(Option.some("q"));
      yield* control.refuseNext("SecurityError");
      expect((yield* Effect.flip(Keyboard.layoutMap)).reason).toBe("NotAllowed");
    }).pipe(Effect.provide(TestKeyboard.layer())),
  );

  it.effect("fails Unsupported without the API, as lockKeys does", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(Keyboard.layoutMap)).reason).toBe("Unsupported");
      const error = yield* Effect.flip(Effect.scoped(Keyboard.lockKeys()));
      expect(error.reason).toBe("Unsupported");
    }).pipe(Effect.provide(TestKeyboard.layer({ supported: false }))),
  );
});
