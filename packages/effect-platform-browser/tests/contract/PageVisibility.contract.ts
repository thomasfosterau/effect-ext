/**
 * What `PageVisibility` promises, on `TestPageVisibility` and on each
 * browser's `document`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { PageVisibility } from "@thomasfosterau/effect-platform-browser";

/** Registers the `PageVisibility` contract cases for `layer`. */
export const pageVisibilityContract = (
  label: string,
  layer: Layer.Layer<PageVisibility.PageVisibility>,
): void => {
  describe(`PageVisibility contract (${label})`, () => {
    it.live("changes starts with the current state", () =>
      Effect.gen(function* () {
        const now = yield* PageVisibility.state;
        expect(["visible", "hidden"]).toContain(now);
        const first = yield* Stream.runHead(PageVisibility.changes);
        expect(first).toStrictEqual(Option.some(now));
      }).pipe(Effect.provide(layer)),
    );

    it.live("awaitVisible returns at once on a visible page", () =>
      Effect.gen(function* () {
        const now = yield* PageVisibility.state;
        if (now === "visible") yield* PageVisibility.awaitVisible;
        expect(now === "visible" || now === "hidden").toBe(true);
      }).pipe(Effect.provide(layer)),
    );
  });
};
