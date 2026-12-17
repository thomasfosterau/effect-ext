/**
 * What `UiSources` promises `effect/ui`, over `BrowserTesting`'s doubles and
 * over each browser's own page.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Query } from "effect/ui";
import { HtmlSubscription } from "effect/ui/html";
import type {
  Frames,
  MediaQuery,
  Navigator,
  PageVisibility,
} from "@thomasfosterau/effect-platform-browser";
import { UiSources } from "@thomasfosterau/effect-platform-browser";

/** The services `UiSources.layer` reads. */
export type Platform =
  | MediaQuery.MediaQuery
  | PageVisibility.PageVisibility
  | Navigator.Navigator
  | Frames.Frames;

/** Registers the `UiSources` contract cases for `UiSources.layer` over `platform`. */
export const uiSourcesContract = (label: string, platform: Layer.Layer<Platform>): void => {
  const layer = UiSources.layer.pipe(Layer.provideMerge(platform));

  describe(`UiSources contract (${label})`, () => {
    it.live("reads visibility and connectivity as booleans, and detaches", () =>
      Effect.gen(function* () {
        const visibility = yield* Query.Visibility;
        const connectivity = yield* Query.Connectivity;
        expect([true, false]).toContain(visibility.get());
        expect([true, false]).toContain(connectivity.get());
        visibility.subscribe(() => undefined)();
        connectivity.subscribe(() => undefined)();
      }).pipe(Effect.provide(layer)),
    );

    it.live("answers a media query as a boolean, and detaches", () =>
      Effect.gen(function* () {
        const queries = yield* HtmlSubscription.MediaQueries;
        expect([true, false]).toContain(queries.matches("(min-width: 0px)"));
        queries.listen("(min-width: 0px)", () => undefined)();
      }).pipe(Effect.provide(layer)),
    );

    it.live("reports a finite time that does not go backwards", () =>
      Effect.gen(function* () {
        const frames = yield* HtmlSubscription.AnimationFrames;
        const first = frames.now();
        expect(Number.isFinite(first)).toBe(true);
        expect(frames.now()).toBeGreaterThanOrEqual(first);
        frames.listen(() => undefined)();
      }).pipe(Effect.provide(layer)),
    );
  });
};
