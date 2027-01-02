/** What `PointerLock` promises: the double's, and each engine's. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { PointerLock } from "@thomasfosterau/effect-platform-browser";

/** What a case needs: how to run something from a click, as an engine requires, and an element to lock. */
export interface Setup<R> {
  readonly fromClick: <A, E, R1>(effect: Effect.Effect<A, E, R1>) => Effect.Effect<A, E, R1>;
  readonly element: Effect.Effect<PointerLock.LockableElement, never, R>;
}

/** Registers the contract over `layer`. */
export const pointerLockContract = <R>(
  label: string,
  { fromClick, element }: Setup<R>,
  layer: Layer.Layer<R | PointerLock.PointerLock>,
): void => {
  describe(`PointerLock contract (${label})`, () => {
    it.live("holds the pointer for the scope, and ends the movements with it", ({ skip }) =>
      Effect.gen(function* () {
        const target = yield* element;
        const moves = yield* Effect.scoped(
          Effect.gen(function* () {
            yield* fromClick(PointerLock.lock(target)).pipe(
              Effect.tapError((error) => Effect.sync(() => globalThis.console.log("PLCAUSE", String(error.cause)))),
              // The suites' files run in several pages of one browser, and
              // Firefox refuses the lock while another has the focus: click again.
              Effect.retry({
                while: (error) => String(error.cause).includes("document is not focused"),
                schedule: Schedule.spaced("100 millis"),
                times: 50,
              }),
              // Playwright's WebKit refuses the lock because its window has no focus.
              Effect.catchIf(
                (error) => String(error.cause).includes("window to have focus"),
                () => Effect.sync(() => skip("the window has no focus")),
              ),
            );
            const held = yield* Stream.runHead(PointerLock.changes);
            expect(Option.flatten(held)).toStrictEqual(Option.some(target));
            return yield* Effect.forkDetach(Stream.runDrain(PointerLock.movements), {
              startImmediately: true,
            });
          }),
        );
        yield* Fiber.join(moves);
        const after = yield* Stream.runHead(PointerLock.changes);
        expect(Option.flatten(after)).toStrictEqual(Option.none());
      }).pipe(Effect.provide(layer)),
    );
  });
};
