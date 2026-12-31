/** Unit tests for `PageLifecycle`, driven through `TestPageLifecycle`. */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { PageLifecycle } from "@thomasfosterau/effect-platform-browser";
import { TestPageLifecycle } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const { Shown, Hidden, Frozen, Resumed } = PageLifecycle.LifecycleEvent;

/** Follows the next `count` of `stream`, listening before this returns. */
const follow = <A, E, R>(stream: Stream.Stream<A, E, R>, count: number) =>
  Effect.tap(
    Effect.forkChild(Stream.runCollect(Stream.take(stream, count)), { startImmediately: true }),
    Effect.yieldNow,
  );

describe("PageLifecycle.events", () => {
  it.effect("follows a page into the back/forward cache and back", () =>
    Effect.gen(function* () {
      const control = yield* TestPageLifecycle.Control;
      const events = yield* follow(PageLifecycle.events, 5);
      const restored = yield* follow(PageLifecycle.restoredFromCache, 1);
      yield* control.show(false);
      yield* control.hide(true);
      yield* control.freeze;
      yield* control.resume;
      yield* control.show(true);
      expect(yield* Fiber.join(events)).toStrictEqual([
        Shown({ persisted: false }),
        Hidden({ persisted: true }),
        Frozen(),
        Resumed(),
        Shown({ persisted: true }),
      ]);
      expect(yield* Fiber.join(restored)).toHaveLength(1);
    }).pipe(Effect.provide(TestPageLifecycle.layer())),
  );

  it.effect("reports a discarded tab", () =>
    Effect.map(PageLifecycle.PageLifecycle, (page) => {
      expect(page.wasDiscarded).toBe(true);
    }).pipe(Effect.provide(TestPageLifecycle.layer({ wasDiscarded: true }))),
  );

  it.effect("is empty without a document, and never flushes", () =>
    Effect.gen(function* () {
      yield* PageLifecycle.onHide(Effect.die("flushed"));
      expect(yield* Stream.runCollect(PageLifecycle.events)).toStrictEqual([]);
      expect(yield* Stream.runCollect(PageLifecycle.restoredFromCache)).toStrictEqual([]);
      expect((yield* PageLifecycle.PageLifecycle).wasDiscarded).toBe(false);
    }).pipe(Effect.provide(PageLifecycle.layer)),
  );
});

describe("PageLifecycle.onHide", () => {
  it.effect("flushes inside the event, once per hide, until the scope closes", () =>
    Effect.gen(function* () {
      const window = new EventTarget();
      const document = new EventTarget();
      const counts = { flushed: 0 };
      const flush = Effect.sync(() => {
        counts.flushed += 1;
      });
      // Dispatched with nothing yielding in between: the count is read as each event returns.
      const after = (target: EventTarget, type: string): number => {
        target.dispatchEvent(new Event(type));
        return counts.flushed;
      };
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* PageLifecycle.onHide(flush);
          expect([after(window, "pagehide"), after(document, "freeze")]).toStrictEqual([1, 1]);
          expect([after(window, "pageshow"), after(window, "pagehide")]).toStrictEqual([1, 2]);
          expect([after(document, "resume"), after(document, "freeze")]).toStrictEqual([2, 3]);
        }),
      ).pipe(
        Effect.provideService(
          PageLifecycle.PageLifecycle,
          PageLifecycle.make({ window, document }),
        ),
      );
      expect([after(window, "pageshow"), after(window, "pagehide")]).toStrictEqual([3, 3]);
    }),
  );

  it.effect("logs a failed flush and flushes again next time", () => {
    const logged: Array<unknown> = [];
    const logger = Logger.make(({ message }) => void logged.push(message));
    return Effect.gen(function* () {
      const control = yield* TestPageLifecycle.Control;
      yield* PageLifecycle.onHide(Effect.fail("offline"));
      yield* control.hide(true);
      yield* control.show(true);
      yield* control.hide(true);
      expect(Array.length(logged)).toBe(2);
    }).pipe(Effect.provide(Layer.merge(TestPageLifecycle.layer(), Logger.layer([logger]))));
  });
});

describe("PageLifecycle.refreshOnRestore", () => {
  it.effect("runs at once, and again only when restored from the cache", () =>
    Effect.gen(function* () {
      const control = yield* TestPageLifecycle.Control;
      const results = yield* Queue.unbounded<number>();
      const counts = { runs: 0 };
      const load = Effect.sync(() => {
        counts.runs += 1;
        return counts.runs;
      });
      yield* Effect.forkScoped(
        Stream.runForEach(PageLifecycle.refreshOnRestore(load), (run) => Queue.offer(results, run)),
      );
      expect(yield* Queue.take(results)).toBe(1);
      yield* control.hide(true);
      yield* control.show(false);
      yield* control.show(true);
      expect(yield* Queue.take(results)).toBe(2);
      expect(counts.runs).toBe(2);
    }).pipe(Effect.provide(TestPageLifecycle.layer())),
  );
});
