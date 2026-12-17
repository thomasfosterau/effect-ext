/**
 * Unit tests for `UiSources`: each upstream `effect/ui` source is driven
 * through the effect-ext double and read the way `effect/ui` reads it.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Query } from "effect/ui";
import { HtmlSubscription } from "effect/ui/html";
import { Frames, UiSources } from "@thomasfosterau/effect-platform-browser";
import {
  TestFrames,
  TestMediaQuery,
  TestNavigator,
  TestPageVisibility,
} from "@thomasfosterau/effect-platform-browser/BrowserTesting";

/** Lets the forked listeners attach and deliver. */
const settle = Effect.repeat(Effect.yieldNow, { times: 5 });

describe("UiSources.layerMediaQueries", () => {
  it.effect("reads matches and reports each change once", () =>
    Effect.gen(function* () {
      const control = yield* TestMediaQuery.Control;
      const queries = yield* HtmlSubscription.MediaQueries;
      const query = "(prefers-color-scheme: dark)";
      expect(queries.matches(query)).toBe(false);
      const seen: Array<boolean> = [];
      const off = queries.listen(query, (matches) => seen.push(matches));
      yield* settle;
      yield* control.set(query, true);
      yield* settle;
      yield* control.set(query, true);
      yield* settle;
      expect(queries.matches(query)).toBe(true);
      off();
      yield* control.set(query, false);
      yield* settle;
      expect(seen).toStrictEqual([true]);
    }).pipe(
      Effect.provide(UiSources.layerMediaQueries.pipe(Layer.provideMerge(TestMediaQuery.layer()))),
    ),
  );
});

describe("UiSources.layerVisibility", () => {
  it.effect("is true while visible and reports changes", () =>
    Effect.gen(function* () {
      const control = yield* TestPageVisibility.Control;
      const visibility = yield* Query.Visibility;
      expect(visibility.get()).toBe(true);
      const seen: Array<boolean> = [];
      visibility.subscribe((visible) => seen.push(visible));
      yield* settle;
      yield* control.set("hidden");
      yield* settle;
      yield* control.set("visible");
      yield* settle;
      expect(seen).toStrictEqual([false, true]);
      expect(visibility.get()).toBe(true);
    }).pipe(
      Effect.provide(
        UiSources.layerVisibility.pipe(Layer.provideMerge(TestPageVisibility.layer())),
      ),
    ),
  );
});

describe("UiSources.layerConnectivity", () => {
  it.effect("follows onLine", () =>
    Effect.gen(function* () {
      const control = yield* TestNavigator.Control;
      const connectivity = yield* Query.Connectivity;
      expect(connectivity.get()).toBe(true);
      const seen: Array<boolean> = [];
      connectivity.subscribe((online) => seen.push(online));
      yield* settle;
      yield* control.setOnLine(false);
      yield* settle;
      expect(seen).toStrictEqual([false]);
      expect(connectivity.get()).toBe(false);
    }).pipe(
      Effect.provide(UiSources.layerConnectivity.pipe(Layer.provideMerge(TestNavigator.layer()))),
    ),
  );
});

describe("UiSources.layerAnimationFrames", () => {
  it.effect("reports each frame's time and keeps now at the latest", () =>
    Effect.gen(function* () {
      const control = yield* TestFrames.Control;
      const frames = yield* HtmlSubscription.AnimationFrames;
      const times: Array<number> = [];
      const off = frames.listen((time) => times.push(time));
      yield* settle;
      yield* control.frame(16);
      yield* settle;
      yield* control.frame(16);
      yield* settle;
      expect(times).toHaveLength(2);
      expect(times).toStrictEqual([times[0], (times[0] ?? 0) + 16]);
      expect(frames.now()).toBe(times[1]);
      off();
    }).pipe(
      Effect.provide(UiSources.layerAnimationFrames.pipe(Layer.provideMerge(TestFrames.layer()))),
    ),
  );

  it.effect("never fires without requestAnimationFrame", () =>
    Effect.gen(function* () {
      const frames = yield* HtmlSubscription.AnimationFrames;
      const times: Array<number> = [];
      frames.listen((time) => times.push(time));
      yield* settle;
      expect(times).toStrictEqual([]);
    }).pipe(
      Effect.provide(
        UiSources.layerAnimationFrames.pipe(
          Layer.provide(Layer.succeed(Frames.Frames, Frames.make())),
        ),
      ),
    ),
  );
});

describe("UiSources.layer", () => {
  it.effect("detaches every listener still attached when its scope closes", () =>
    Effect.gen(function* () {
      const control = yield* TestPageVisibility.Control;
      const seen: Array<boolean> = [];
      yield* Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(UiSources.layer);
          const visibility = Context.get(context, Query.Visibility);
          visibility.subscribe((visible) => seen.push(visible));
          yield* settle;
        }),
      );
      yield* control.set("hidden");
      yield* settle;
      expect(seen).toStrictEqual([]);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          TestPageVisibility.layer(),
          TestMediaQuery.layer(),
          TestNavigator.layer(),
          TestFrames.layer(),
        ),
      ),
    ),
  );
});
