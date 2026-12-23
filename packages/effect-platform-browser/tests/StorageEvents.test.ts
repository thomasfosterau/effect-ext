/** Unit tests for `StorageEvents`, with `TestStorageEvents` as the other tab. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { StorageEvents } from "@thomasfosterau/effect-platform-browser";
import { TestStorageEvents } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const change = (
  key: Option.Option<string>,
  oldValue: Option.Option<string>,
  newValue: Option.Option<string>,
): StorageEvents.StorageChange => ({ key, oldValue, newValue });

const { none, some } = Option;

/** Follows the next `count` of `stream`, listening before this returns. */
const follow = <A, E, R>(stream: Stream.Stream<A, E, R>, count: number) =>
  Effect.tap(
    Effect.forkChild(Stream.runCollect(Stream.take(stream, count)), { startImmediately: true }),
    Effect.yieldNow,
  );

describe("StorageEvents.changes", () => {
  it.effect("follows every write, removal and clear of the area, and no other area", () =>
    Effect.gen(function* () {
      const otherTab = yield* TestStorageEvents.Control;
      const local = yield* follow(StorageEvents.changes(), 4);
      const session = yield* follow(StorageEvents.changes("session"), 1);
      yield* otherTab.remove("a");
      yield* otherTab.clear();
      yield* otherTab.set("a", "1");
      yield* otherTab.set("a", "1");
      yield* otherTab.set("s", "x", "session");
      yield* otherTab.set("a", "2");
      yield* otherTab.remove("a");
      yield* otherTab.set("b", "3");
      expect(yield* Fiber.join(local)).toStrictEqual([
        change(some("a"), none(), some("1")),
        change(some("a"), some("1"), some("2")),
        change(some("a"), some("2"), none()),
        change(some("b"), none(), some("3")),
      ]);
      expect(yield* Fiber.join(session)).toStrictEqual([change(some("s"), none(), some("x"))]);
    }).pipe(Effect.provide(TestStorageEvents.layer)),
  );

  it.effect("follows one key, which a clear changes too", () =>
    Effect.gen(function* () {
      const otherTab = yield* TestStorageEvents.Control;
      const seen = yield* follow(StorageEvents.changes("local", "theme"), 2);
      yield* otherTab.set("other", "1");
      yield* otherTab.set("theme", "dark");
      yield* otherTab.clear();
      expect(yield* otherTab.get("theme")).toStrictEqual(none());
      expect(yield* Fiber.join(seen)).toStrictEqual([
        change(some("theme"), none(), some("dark")),
        change(none(), none(), none()),
      ]);
    }).pipe(Effect.provide(TestStorageEvents.layer)),
  );

  it.effect("is empty without a window, or where the area is denied", () =>
    Effect.gen(function* () {
      expect(yield* Stream.runCollect(StorageEvents.changes())).toStrictEqual([]);
      const denied = StorageEvents.make({ window: new EventTarget(), session: {} });
      expect(yield* Stream.runCollect(denied.changes("local"))).toStrictEqual([]);
    }),
  );
});

describe("StorageEvents.keyValueStoreChanges", () => {
  it.effect("decodes each value, and drops and logs one that does not decode", () => {
    const logged: Array<unknown> = [];
    const logger = Logger.make(({ message }) => void logged.push(message));
    return Effect.gen(function* () {
      const otherTab = yield* TestStorageEvents.Control;
      const seen = yield* follow(
        StorageEvents.keyValueStoreChanges("session", Schema.Struct({ since: Schema.Date })),
        2,
      );
      yield* otherTab.set("session", '{"since":"2026-01-02T00:00:00.000Z"}');
      yield* otherTab.set("session", '{"started":1}');
      yield* otherTab.remove("session");
      const values = yield* Fiber.join(seen);
      expect(values).toMatchObject([
        some({ since: { toISOString: expect.any(Function) } }),
        none(),
      ]);
      expect(logged).toHaveLength(1);
    }).pipe(Effect.provide(Layer.merge(TestStorageEvents.layer, Logger.layer([logger]))));
  });
});
