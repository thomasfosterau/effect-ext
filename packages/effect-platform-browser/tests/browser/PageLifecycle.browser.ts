import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { PageLifecycle } from "@thomasfosterau/effect-platform-browser";

const { Shown, Hidden, Frozen, Resumed } = PageLifecycle.LifecycleEvent;

/**
 * Fires each lifecycle event on this page's own window and document. A test
 * page cannot leave and come back, so the events are made here, with the
 * browser's own `PageTransitionEvent`.
 */
const fire = Effect.sync(() => {
  window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
  document.dispatchEvent(new Event("freeze"));
  document.dispatchEvent(new Event("resume"));
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
});

/** Follows the next `count` of `stream`, listening before this returns. */
const follow = <A, E, R>(stream: Stream.Stream<A, E, R>, count: number) =>
  Effect.tap(
    Effect.forkChild(Stream.runCollect(Stream.take(stream, count)), { startImmediately: true }),
    Effect.yieldNow,
  );

describe("PageLifecycle in the browser", () => {
  it.live("reads the page's own events, and flushes before pagehide returns", () =>
    Effect.gen(function* () {
      const events = yield* follow(PageLifecycle.events, 4);
      const restored = yield* follow(PageLifecycle.restoredFromCache, 1);
      const state = { flushed: 0 };
      yield* PageLifecycle.onHide(
        Effect.sync(() => {
          state.flushed += 1;
        }),
      );
      yield* fire;
      expect(state.flushed).toBe(1);
      expect(yield* Fiber.join(events)).toStrictEqual([
        Hidden({ persisted: true }),
        Frozen(),
        Resumed(),
        Shown({ persisted: true }),
      ]);
      expect(yield* Fiber.join(restored)).toHaveLength(1);
      expect((yield* PageLifecycle.PageLifecycle).wasDiscarded).toBe(false);
    }).pipe(Effect.provide(PageLifecycle.layer)),
  );
});
