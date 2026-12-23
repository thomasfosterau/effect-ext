/** What `PointerLock` promises: the double's, and each engine's. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { PointerLock } from "@thomasfosterau/effect-platform-browser";

/** What a case needs: the click an engine asks for first, and an element to lock. */
export interface Setup<R> {
  readonly gesture: Effect.Effect<void>;
  readonly element: Effect.Effect<PointerLock.LockableElement, never, R>;
}

/** Registers the contract over `layer`. */
export const pointerLockContract = <R>(
  label: string,
  { gesture, element }: Setup<R>,
  layer: Layer.Layer<R | PointerLock.PointerLock>,
): void => {
  describe(`PointerLock contract (${label})`, () => {
    it.live("holds the pointer for the scope, and ends the movements with it", () =>
      Effect.gen(function* () {
        const target = yield* element;
        yield* gesture;
        const moves = yield* Effect.scoped(
          Effect.gen(function* () {
            yield* PointerLock.lock(target);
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
