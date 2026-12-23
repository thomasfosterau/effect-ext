import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { PointerLock } from "@thomasfosterau/effect-platform-browser";
import { observe, TestPointerLock } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const attempt = (element: PointerLock.LockableElement) =>
  Effect.map(Effect.flip(Effect.scoped(PointerLock.lock(element))), ({ reason }) => reason);

describe("PointerLock.lock", () => {
  it.effect("leaves the pointer with whoever took it since", () =>
    Effect.gen(function* () {
      const control = yield* TestPointerLock.Control;
      const [first, second] = [control.element(), control.element()];
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.scoped(
            Effect.andThen(
              PointerLock.lock(first, { unadjustedMovement: true }),
              Effect.forkDetach(
                Effect.scoped(Effect.andThen(PointerLock.lock(second), Effect.never)),
                { startImmediately: true },
              ),
            ),
          );
          expect(yield* control.locked).toStrictEqual(Option.some(second));
        }),
      );
      expect(yield* control.requests).toStrictEqual([{ unadjustedMovement: true }, {}]);
    }).pipe(Effect.provide(TestPointerLock.layer())),
  );

  it.effect("says why it was refused", () =>
    Effect.gen(function* () {
      const control = yield* TestPointerLock.Control;
      const reasons = yield* Effect.forEach(
        ["NotAllowedError", "NotSupportedError", "WrongDocumentError", "OddError"],
        (name) => Effect.andThen(control.refuseNext(name), attempt(control.element())),
        { concurrency: 1 },
      );
      expect(reasons).toStrictEqual(["NotAllowed", "Unsupported", "InvalidState", "Failed"]);
      expect(yield* attempt(new EventTarget())).toBe("Unsupported");
    }).pipe(Effect.provide(TestPointerLock.layer())),
  );

  it.effect("waits for the events of a browser that answers with no promise", () =>
    Effect.gen(function* () {
      const control = yield* TestPointerLock.Control;
      const element = control.element();
      const during = yield* Effect.scoped(
        Effect.andThen(PointerLock.lock(element), control.locked),
      );
      expect(during).toStrictEqual(Option.some(element));
      expect(yield* control.locked).toStrictEqual(Option.none());
      yield* control.refuseNext("NotAllowedError");
      expect(yield* attempt(element)).toBe("NotAllowed");
    }).pipe(Effect.provide(TestPointerLock.layer({ promises: false }))),
  );
});

describe("PointerLock.movements", () => {
  it.effect("ends at the user's Esc, and the scope then has nothing to release", () =>
    Effect.gen(function* () {
      const control = yield* TestPointerLock.Control;
      const element = control.element();
      const holders = yield* observe(PointerLock.changes, 3);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* PointerLock.lock(element);
          const moves = yield* Effect.forkChild(Stream.runCollect(PointerLock.movements), {
            startImmediately: true,
          });
          yield* control.move(5, -2);
          yield* control.move(1, 0);
          yield* control.escape;
          yield* control.move(9, 9);
          expect(yield* Fiber.join(moves)).toStrictEqual([
            { dx: 5, dy: -2 },
            { dx: 1, dy: 0 },
          ]);
        }),
      );
      expect(yield* Fiber.join(holders)).toStrictEqual([
        Option.none(),
        Option.some(element),
        Option.none(),
      ]);
    }).pipe(Effect.provide(TestPointerLock.layer())),
  );

  it.effect("is over at once while nothing is locked, or can be", () =>
    Effect.gen(function* () {
      expect(yield* Stream.runCollect(PointerLock.movements)).toStrictEqual([]);
      const { pointerLock, control } = TestPointerLock.make({ supported: false });
      expect(yield* Stream.runCollect(pointerLock.movements)).toStrictEqual([]);
      expect(yield* Stream.runCollect(pointerLock.changes)).toStrictEqual([Option.none()]);
      const error = yield* Effect.flip(Effect.scoped(pointerLock.lock(control.element())));
      expect(error.reason).toBe("Unsupported");
    }).pipe(Effect.provide(TestPointerLock.layer())),
  );
});
