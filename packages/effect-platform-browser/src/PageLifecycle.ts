/**
 * What happens to a page after it leaves the screen: `pagehide` and
 * `pageshow` (including into and out of the back/forward cache), and
 * Chromium's `freeze` and `resume` around a suspended or discarded tab.
 * `PageVisibility` covers the step before, on screen or not.
 *
 * A page restored from the back/forward cache carries on where it stopped,
 * with its fibers alive and its data as old as the visit:
 * {@link refreshOnRestore} reloads it. Hiding is the last moment a page can
 * rely on, and nothing asynchronous is sure to finish after it:
 * {@link onHide} starts a flush inside the event.
 *
 * @since 0.15.0
 */
import type * as PlatformAdapter from "@thomasfosterau/effect-platform-worker-shared/PlatformAdapter";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ambientPageLifecycle } from "./internal/globals.ts";

/**
 * One step in a page's life.
 *
 * - `Shown` — `pageshow`: the page loaded, or, with `persisted`, came back
 *   from the back/forward cache.
 * - `Hidden` — `pagehide`: the user left. With `persisted` the page may go
 *   into the back/forward cache; without it, it is being unloaded.
 * - `Frozen` / `Resumed` — `freeze` and `resume` (Chromium): the browser
 *   suspended the page's tasks, or let them run again.
 *
 * @since 0.15.0
 * @category models
 */
export type LifecycleEvent =
  | { readonly _tag: "Shown"; readonly persisted: boolean }
  | { readonly _tag: "Hidden"; readonly persisted: boolean }
  | { readonly _tag: "Frozen" }
  | { readonly _tag: "Resumed" };

/**
 * Constructors and matchers for {@link LifecycleEvent}.
 *
 * @example
 * ```ts
 * import { PageLifecycle } from "@thomasfosterau/effect-platform-browser"
 *
 * const event = PageLifecycle.LifecycleEvent.Shown({ persisted: true })
 * console.log(PageLifecycle.LifecycleEvent.$is("Shown")(event)) // true
 * ```
 *
 * @since 0.15.0
 * @category models
 */
export const LifecycleEvent = /*#__PURE__*/ Data.taggedEnum<LifecycleEvent>();

/**
 * What {@link make} reads: the window, which fires `pageshow` and
 * `pagehide`, and the document, which fires `freeze` and `resume` and
 * holds Chromium's `wasDiscarded`.
 *
 * @since 0.15.0
 * @category models
 */
export interface PageLifecycleEnvironment {
  readonly window: PlatformAdapter.EventTargetLike;
  readonly document: PlatformAdapter.EventTargetLike & { readonly wasDiscarded?: boolean };
}

/**
 * The page-lifecycle service. Provide {@link layer} in a page, or
 * `TestPageLifecycle.layer` from `@thomasfosterau/effect-platform-browser/BrowserTesting`
 * in tests.
 *
 * - `events` — each {@link LifecycleEvent}, from when the stream starts. A
 *   consumer runs after the event, so it may see `Hidden` only once the
 *   page is back.
 * - `restoredFromCache` — each return from the back/forward cache.
 * - `wasDiscarded` — whether the browser had discarded this tab to save
 *   memory, and has now reloaded it (`false` outside Chromium).
 * - `listen` — calls `f` inside each event, until the scope closes: the
 *   way to start work before the page is suspended.
 *
 * @since 0.15.0
 * @category services
 */
export class PageLifecycle extends Context.Service<
  PageLifecycle,
  {
    readonly events: Stream.Stream<LifecycleEvent>;
    readonly restoredFromCache: Stream.Stream<void>;
    readonly wasDiscarded: boolean;
    readonly listen: (
      f: (event: LifecycleEvent) => void,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@thomasfosterau/effect-platform-browser/PageLifecycle") {}

const isRestore = (event: LifecycleEvent): boolean =>
  LifecycleEvent.$match(event, {
    Shown: ({ persisted }) => persisted,
    Hidden: () => false,
    Frozen: () => false,
    Resumed: () => false,
  });

type Listen = PageLifecycle["Service"]["listen"];

const listenTo =
  ({ window, document }: PageLifecycleEnvironment): Listen =>
  (transform) =>
    Effect.asVoid(
      Effect.acquireRelease(
        Effect.sync(() => {
          const listeners: ReadonlyArray<
            readonly [PlatformAdapter.EventTargetLike, string, (event: PageTransitionEvent) => void]
          > = [
            [window, "pageshow", ({ persisted }) => transform(LifecycleEvent.Shown({ persisted }))],
            [
              window,
              "pagehide",
              ({ persisted }) => transform(LifecycleEvent.Hidden({ persisted })),
            ],
            [document, "freeze", () => transform(LifecycleEvent.Frozen())],
            [document, "resume", () => transform(LifecycleEvent.Resumed())],
          ];
          Array.forEach(listeners, ([target, type, run]) => target.addEventListener(type, run));
          return listeners;
        }),
        (listeners) =>
          Effect.sync(() =>
            Array.forEach(listeners, ([target, type, run]) =>
              target.removeEventListener(type, run),
            ),
          ),
      ),
    );

/**
 * Builds the {@link PageLifecycle} service over a window and its document;
 * without them, the service of a page that is never hidden: its streams are
 * empty. {@link layer} passes the ambient ones.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { PageLifecycle } from "@thomasfosterau/effect-platform-browser"
 *
 * const lifecycle = PageLifecycle.make()
 * Effect.runPromise(Stream.runCollect(lifecycle.events)).then(console.log) // []
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (environment?: PageLifecycleEnvironment): PageLifecycle["Service"] => {
  if (environment === undefined) {
    return PageLifecycle.of({
      events: Stream.empty,
      restoredFromCache: Stream.empty,
      wasDiscarded: false,
      listen: () => Effect.void,
    });
  }
  const listen = listenTo(environment);
  const events = Stream.callback<LifecycleEvent>((queue) =>
    listen((event) => {
      Queue.offerUnsafe(queue, event);
    }),
  );
  return PageLifecycle.of({
    events,
    restoredFromCache: Stream.map(Stream.filter(events, isRestore), () => undefined),
    wasDiscarded: environment.document.wasDiscarded ?? false,
    listen,
  });
};

/**
 * The {@link PageLifecycle} service over the ambient `window` and
 * `document`; its streams are empty where there is no document (a worker, a
 * server render).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PageLifecycle } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.map(PageLifecycle.PageLifecycle, (page) => page.wasDiscarded)
 * Effect.runPromise(Effect.provide(program, PageLifecycle.layer)).then(console.log) // false
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<PageLifecycle> = Layer.sync(PageLifecycle, () =>
  make(Option.getOrUndefined(ambientPageLifecycle())),
);

/**
 * Every lifecycle event, from the {@link PageLifecycle} service.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { PageLifecycle } from "@thomasfosterau/effect-platform-browser"
 * import { TestPageLifecycle } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestPageLifecycle.Control
 *   const seen = yield* Effect.forkChild(Stream.runCollect(Stream.take(PageLifecycle.events, 2)))
 *   yield* Effect.yieldNow
 *   yield* control.hide(true)
 *   yield* control.freeze
 *   return yield* Fiber.join(seen)
 * })
 * Effect.runPromise(Effect.provide(program, TestPageLifecycle.layer())).then((events) =>
 *   console.log(events.map((event) => event._tag)), // ["Hidden", "Frozen"]
 * )
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const events: Stream.Stream<LifecycleEvent, never, PageLifecycle> = Stream.unwrap(
  Effect.map(PageLifecycle, (page) => page.events),
);

/**
 * Every return from the back/forward cache, from the {@link PageLifecycle}
 * service.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { PageLifecycle } from "@thomasfosterau/effect-platform-browser"
 * import { TestPageLifecycle } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestPageLifecycle.Control
 *   const restored = yield* Effect.forkChild(
 *     Stream.runCollect(Stream.take(PageLifecycle.restoredFromCache, 1)),
 *   )
 *   yield* Effect.yieldNow
 *   yield* control.show(false)
 *   yield* control.show(true)
 *   return (yield* Fiber.join(restored)).length
 * })
 * Effect.runPromise(Effect.provide(program, TestPageLifecycle.layer())).then(console.log) // 1
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const restoredFromCache: Stream.Stream<void, never, PageLifecycle> = Stream.unwrap(
  Effect.map(PageLifecycle, (page) => page.restoredFromCache),
);

/**
 * Runs `flush` each time the page is hidden or frozen, until the scope
 * closes: to save a draft, or send the last analytics with
 * `Navigator.sendBeacon`. It starts inside the event and runs on without
 * yielding for as long as it stays synchronous; what follows its first
 * suspension may wait until the page is back, or never run. A page that is
 * hidden and then frozen flushes once. A failure is logged.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PageLifecycle } from "@thomasfosterau/effect-platform-browser"
 * import { TestPageLifecycle } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.scoped(
 *   Effect.gen(function* () {
 *     const control = yield* TestPageLifecycle.Control
 *     yield* PageLifecycle.onHide(Effect.sync(() => console.log("flushed")))
 *     yield* control.hide(false) // flushed
 *   }),
 * )
 * Effect.runPromise(Effect.provide(program, TestPageLifecycle.layer()))
 * ```
 *
 * @since 0.15.0
 * @category combinators
 */
export const onHide = <E, R>(
  flush: Effect.Effect<void, E, R>,
): Effect.Effect<void, never, Scope.Scope | R | PageLifecycle> =>
  Effect.gen(function* () {
    const page = yield* PageLifecycle;
    const run = yield* FiberSet.makeRuntime<R>();
    const state = { flushed: false };
    const start = () => {
      if (state.flushed) return;
      state.flushed = true;
      run(Effect.catchCause(flush, (cause) => Effect.logError("page flush failed", cause)));
    };
    const reset = () => {
      state.flushed = false;
    };
    yield* page.listen(
      LifecycleEvent.$match({ Shown: reset, Resumed: reset, Hidden: start, Frozen: start }),
    );
  });

/**
 * Runs `self` now, and again each time the page comes back from the
 * back/forward cache, emitting each result: the data on a restored page is
 * as old as the visit. A restore while `self` is running starts it over.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { PageLifecycle } from "@thomasfosterau/effect-platform-browser"
 *
 * const prices = PageLifecycle.refreshOnRestore(Effect.succeed({ aud: 12 }))
 * Effect.runPromise(
 *   Effect.provide(Stream.runHead(prices), PageLifecycle.layer),
 * ).then(console.log) // Some({ aud: 12 })
 * ```
 *
 * @since 0.15.0
 * @category combinators
 */
export const refreshOnRestore = <A, E, R>(
  self: Effect.Effect<A, E, R>,
): Stream.Stream<A, E, R | PageLifecycle> =>
  Stream.switchMap(Stream.merge(Stream.succeed(undefined), restoredFromCache), () =>
    Stream.fromEffect(self),
  );
