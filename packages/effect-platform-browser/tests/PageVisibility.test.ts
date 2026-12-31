/**
 * Unit tests for `Browser`'s `PageVisibility`, driven through
 * `BrowserTesting`'s `TestPageVisibility`.
 */

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { PageVisibility } from "@thomasfosterau/effect-platform-browser";
import {
  TestPageVisibility,
  observe,
} from "@thomasfosterau/effect-platform-browser/BrowserTesting";

describe("PageVisibility", () => {
  it.effect("reads and follows the visibility state", () =>
    Effect.gen(function* () {
      const result = yield* Effect.provide(
        Effect.gen(function* () {
          const control = yield* TestPageVisibility.Control;
          const seen = yield* observe(PageVisibility.changes, 3);
          yield* control.set("hidden");
          yield* control.set("hidden");
          yield* control.set("visible");

          return { seen: yield* Fiber.join(seen), now: yield* PageVisibility.state };
        }),
        TestPageVisibility.layer(),
      );
      expect(result).toStrictEqual({ seen: ["visible", "hidden", "visible"], now: "visible" });
    }),
  );

  it.effect("is always visible without a document, and under Node's live layer", () =>
    Effect.gen(function* () {
      const visibility = PageVisibility.make();
      expect(yield* Stream.runCollect(visibility.changes)).toStrictEqual(["visible"]);
      expect(yield* Effect.provide(PageVisibility.state, PageVisibility.layer)).toBe("visible");
    }),
  );

  it.effect("waits for visibility with awaitVisible", () =>
    Effect.gen(function* () {
      const log = yield* Effect.provide(
        Effect.gen(function* () {
          const control = yield* TestPageVisibility.Control;
          const entries: Array<string> = [];
          const fiber = yield* Effect.forkChild(
            Effect.andThen(
              PageVisibility.awaitVisible,
              Effect.sync(() => entries.push("visible")),
            ),
          );
          entries.push("hidden");
          yield* control.set("visible");
          yield* Fiber.join(fiber);

          return entries;
        }),
        TestPageVisibility.layer("hidden"),
      );
      expect(log).toStrictEqual(["hidden", "visible"]);
    }),
  );

  it.effect("runs work only while visible, restarting it on each return", () =>
    Effect.gen(function* () {
      const log = yield* Effect.provide(
        Effect.gen(function* () {
          const control = yield* TestPageVisibility.Control;
          const events = yield* Queue.unbounded<string>();
          const work = Queue.offer(events, "start").pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Queue.offer(events, "stop")),
          );
          const fiber = yield* Effect.forkChild(PageVisibility.whileVisible(work));
          const entries = [yield* Queue.take(events)];
          yield* control.set("hidden");
          entries.push(yield* Queue.take(events));
          yield* control.set("visible");
          entries.push(yield* Queue.take(events));
          yield* Fiber.interrupt(fiber);
          entries.push(yield* Queue.take(events));

          return entries;
        }),
        TestPageVisibility.layer(),
      );
      expect(log).toStrictEqual(["start", "stop", "start", "stop"]);
    }),
  );

  it.effect("fails whileVisible when the work fails", () =>
    Effect.gen(function* () {
      const error = yield* Effect.provide(
        Effect.flip(PageVisibility.whileVisible(Effect.fail("boom"))),
        TestPageVisibility.layer(),
      );
      expect(error).toBe("boom");
    }),
  );
});
