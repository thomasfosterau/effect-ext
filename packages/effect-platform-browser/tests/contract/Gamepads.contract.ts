/** What `Gamepads` promises with no pad plugged in: the double's, and each engine's. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { type Frames, Gamepads } from "@thomasfosterau/effect-platform-browser";

/** Registers the contract over `layer`. */
export const gamepadsContract = <R>(
  label: string,
  layer: Layer.Layer<R | Gamepads.Gamepads | Frames.Frames>,
): void => {
  describe(`Gamepads contract (${label})`, () => {
    it.live("has none, says nothing about them, and has nothing to shake", () =>
      Effect.gen(function* () {
        expect(yield* Gamepads.connected).toStrictEqual([]);
        const states = Stream.interruptWhen(Gamepads.states, Effect.sleep("100 millis"));
        expect(yield* Stream.runCollect(states)).toStrictEqual([]);
        const error = yield* Effect.flip(Gamepads.rumble(0, { duration: "10 millis" }));
        expect(error.reason).toBe("NotFound");
      }).pipe(Effect.provide(layer)),
    );
  });
};
