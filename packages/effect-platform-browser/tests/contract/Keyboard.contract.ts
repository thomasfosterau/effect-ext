/** What `Keyboard` promises: the double's, and Chromium's. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import type * as Layer from "effect/Layer";
import { Keyboard } from "@thomasfosterau/effect-platform-browser";

/** Registers the contract over `layer`. */
export const keyboardContract = <R>(
  label: string,
  layer: Layer.Layer<R | Keyboard.Keyboard>,
): void => {
  describe(`Keyboard contract (${label})`, () => {
    it.live("takes keys for a scope, again and again", () =>
      Effect.gen(function* () {
        yield* Effect.scoped(Keyboard.lockKeys(["Escape"]));
        yield* Effect.scoped(Keyboard.lockKeys());
      }).pipe(Effect.provide(layer)),
    );

    it.live("reads the layout", () =>
      Effect.gen(function* () {
        expect(HashMap.isHashMap(yield* Keyboard.layoutMap)).toBe(true);
      }).pipe(Effect.provide(layer)),
    );
  });
};
