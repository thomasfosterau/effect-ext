/**
 * Feeds `effect/ui`'s browser sources from this package's services, so an
 * `effect/ui` app and the rest of the program read one media-query, visibility,
 * connectivity and animation-frame source, and a test drives both through one
 * `BrowserTesting` double. Each layer provides the upstream reference
 * (`HtmlSubscription.MediaQueries`, `HtmlSubscription.AnimationFrames`,
 * `Query.Visibility`, `Query.Connectivity`) in place of `BrowserHost.layer`'s.
 *
 * The services stay framework-neutral: only this module imports `effect/ui`.
 *
 * @since 0.11.0
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Stream from "effect/Stream";
import { Query } from "effect/ui";
import { HtmlSubscription } from "effect/ui/html";
import { Performance } from "@thomasfosterau/effect-platform-worker-shared";
import * as Frames from "./Frames.ts";
import * as MediaQuery from "./MediaQuery.ts";
import * as Navigator from "./Navigator.ts";
import * as PageVisibility from "./PageVisibility.ts";

/**
 * The synchronous bridge every source here is built on: runs effects and
 * streams in the layer's context, and interrupts every listener still
 * attached when the layer's scope closes.
 */
const bridge = <R>() =>
  Effect.gen(function* () {
    const context = yield* Effect.context<R>();
    const live = MutableHashSet.empty<Fiber.Fiber<void>>();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        Arr.forEach(Arr.fromIterable(live), (fiber) => fiber.interruptUnsafe());
        MutableHashSet.clear(live);
      }),
    );
    const read = <A>(effect: Effect.Effect<A, never, R>): A => Effect.runSyncWith(context)(effect);
    /** Forks `stream` into `listener`; the returned function detaches it. */
    const listen = <A>(stream: Stream.Stream<A, never, R>, listener: (value: A) => void) => {
      const fiber = Effect.runForkWith(context)(
        Stream.runForEach(stream, (value) => Effect.sync(() => listener(value))),
      );
      MutableHashSet.add(live, fiber);
      return (): void => {
        MutableHashSet.remove(live, fiber);
        fiber.interruptUnsafe();
      };
    };
    /**
     * A value source in `effect/ui`'s shape: `get` reads now, and `subscribe`
     * reports only what differs from the last value it saw, since upstream
     * delivers the current value itself before any change.
     */
    const signal = <A>(now: Effect.Effect<A, never, R>, changes: Stream.Stream<A, never, R>) => ({
      get: () => read(now),
      subscribe: (listener: (value: A) => void) => {
        const last = { value: read(now) };
        return listen(changes, (value) => {
          if (value === last.value) return;
          last.value = value;
          listener(value);
        });
      },
    });
    return { read, listen, signal };
  });

/**
 * `HtmlSubscription.MediaQueries` over {@link MediaQuery.MediaQuery}:
 * `onMediaQuery` reads the same matches as `MediaQuery.matches` and
 * `MediaQuery.changes`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import { HtmlSubscription } from "effect/ui/html"
 * import { UiSources } from "@thomasfosterau/effect-platform-browser"
 * import { TestMediaQuery } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestMediaQuery.Control
 *   yield* control.set("(prefers-color-scheme: dark)", true)
 *   const queries = yield* HtmlSubscription.MediaQueries
 *   return queries.matches("(prefers-color-scheme: dark)")
 * })
 * const layer = UiSources.layerMediaQueries.pipe(Layer.provideMerge(TestMediaQuery.layer()))
 * Effect.runPromise(Effect.scoped(Effect.provide(program, layer))).then(console.log) // true
 * ```
 *
 * @since 0.11.0
 * @category layers
 */
export const layerMediaQueries: Layer.Layer<never, never, MediaQuery.MediaQuery> = Layer.effect(
  HtmlSubscription.MediaQueries,
  Effect.gen(function* () {
    const { read, signal } = yield* bridge<MediaQuery.MediaQuery>();
    return {
      matches: (query) => read(MediaQuery.matches(query)),
      listen: (query, listener) =>
        signal(MediaQuery.matches(query), MediaQuery.changes(query)).subscribe(listener),
    };
  }),
);

/**
 * `Query.Visibility` (the source of `HtmlSubscription.onVisibility` and of
 * the query cache's refetch on focus) over {@link PageVisibility.PageVisibility}:
 * `true` while the page is `visible`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import { Query } from "effect/ui"
 * import { UiSources } from "@thomasfosterau/effect-platform-browser"
 * import { TestPageVisibility } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.map(Query.Visibility.asEffect(), (visibility) => visibility.get())
 * const layer = UiSources.layerVisibility.pipe(Layer.provideMerge(TestPageVisibility.layer("hidden")))
 * Effect.runPromise(Effect.scoped(Effect.provide(program, layer))).then(console.log) // false
 * ```
 *
 * @since 0.11.0
 * @category layers
 */
export const layerVisibility: Layer.Layer<never, never, PageVisibility.PageVisibility> =
  Layer.effect(
    Query.Visibility,
    Effect.map(bridge<PageVisibility.PageVisibility>(), ({ signal }) =>
      signal(
        Effect.map(PageVisibility.state, (state) => state === "visible"),
        Stream.map(PageVisibility.changes, (state) => state === "visible"),
      ),
    ),
  );

/**
 * `Query.Connectivity` (the source of `HtmlSubscription.onConnectivity` and
 * of the query cache's refetch on reconnect) over {@link Navigator.Navigator}'s
 * `onLine`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import { Query } from "effect/ui"
 * import { UiSources } from "@thomasfosterau/effect-platform-browser"
 * import { TestNavigator } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.map(Query.Connectivity.asEffect(), (connectivity) => connectivity.get())
 * const layer = UiSources.layerConnectivity.pipe(Layer.provideMerge(TestNavigator.layer({ onLine: false })))
 * Effect.runPromise(Effect.scoped(Effect.provide(program, layer))).then(console.log) // false
 * ```
 *
 * @since 0.11.0
 * @category layers
 */
export const layerConnectivity: Layer.Layer<never, never, Navigator.Navigator> = Layer.effect(
  Query.Connectivity,
  Effect.map(bridge<Navigator.Navigator>(), ({ signal }) =>
    signal(Navigator.onLine, Navigator.onLineChanges),
  ),
);

/**
 * `HtmlSubscription.AnimationFrames` (the source of `onAnimationFrame` and
 * `HtmlCommand`'s frame waits) over {@link Frames.Frames}. `now` is the
 * time of the latest frame this source reported, or `Performance.now`
 * before the first; without `requestAnimationFrame` no frame ever fires,
 * as upstream's own source does on the server.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import { HtmlSubscription } from "effect/ui/html"
 * import { UiSources } from "@thomasfosterau/effect-platform-browser"
 * import { TestFrames } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const frames = yield* HtmlSubscription.AnimationFrames
 *   const control = yield* TestFrames.Control
 *   const seen: Array<number> = []
 *   frames.listen((time) => seen.push(time))
 *   yield* Effect.yieldNow
 *   yield* control.frame(16)
 *   yield* Effect.yieldNow
 *   return seen.length
 * })
 * const layer = UiSources.layerAnimationFrames.pipe(Layer.provideMerge(TestFrames.layer()))
 * Effect.runPromise(Effect.scoped(Effect.provide(program, layer))).then(console.log) // 1
 * ```
 *
 * @since 0.11.0
 * @category layers
 */
export const layerAnimationFrames: Layer.Layer<never, never, Frames.Frames> = Layer.effect(
  HtmlSubscription.AnimationFrames,
  Effect.gen(function* () {
    const { read, listen } = yield* bridge<Frames.Frames>();
    const latest = { time: read(Performance.now) };
    const ticks = Stream.catchCause(Frames.ticks, () => Stream.empty);
    return {
      now: () => latest.time,
      listen: (listener) =>
        listen(ticks, ({ time }) => {
          latest.time = time;
          listener(time);
        }),
    };
  }),
);

/**
 * All four sources at once, for an `effect/ui` app that runs beside these
 * services: provide it after `BrowserHost.layer` so it replaces the host's
 * own sources.
 *
 * @example
 * ```ts
 * import * as Layer from "effect/Layer"
 * import { Browser, UiSources } from "@thomasfosterau/effect-platform-browser"
 *
 * export const AppSources = UiSources.layer.pipe(Layer.provide(Browser.layer))
 * ```
 *
 * @since 0.11.0
 * @category layers
 */
export const layer: Layer.Layer<
  never,
  never,
  MediaQuery.MediaQuery | PageVisibility.PageVisibility | Navigator.Navigator | Frames.Frames
> = Layer.mergeAll(layerMediaQueries, layerVisibility, layerConnectivity, layerAnimationFrames);
