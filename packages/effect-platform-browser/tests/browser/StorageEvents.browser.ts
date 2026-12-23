import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { StorageEvents } from "@thomasfosterau/effect-platform-browser";

/** The `localStorage` of a second document of this origin, for the case's scope. */
const otherDocument = Effect.acquireRelease(
  Effect.sync(() => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    return frame;
  }),
  (frame) =>
    Effect.sync(() => {
      frame.remove();
      localStorage.clear();
    }),
).pipe(Effect.flatMap((frame) => Effect.fromNullishOr(frame.contentWindow?.localStorage)));

/** Follows the next `count` of `stream`, listening before this returns. */
const follow = <A, E, R>(stream: Stream.Stream<A, E, R>, count: number) =>
  Effect.tap(
    Effect.forkChild(Stream.runCollect(Stream.take(stream, count)), { startImmediately: true }),
    Effect.yieldNow,
  );

describe("StorageEvents in the browser", () => {
  it.live("hears another document's writes and not this one's", () =>
    Effect.gen(function* () {
      const other = yield* otherDocument;
      const changes = yield* follow(StorageEvents.changes("local", "theme"), 2);
      const decoded = yield* follow(
        StorageEvents.keyValueStoreChanges("theme", Schema.Struct({ isDark: Schema.Boolean })),
        2,
      );
      localStorage.setItem("theme", "mine");
      other.setItem("theme", '{"isDark":true}');
      other.removeItem("theme");
      expect(yield* Fiber.join(changes)).toStrictEqual([
        {
          key: Option.some("theme"),
          oldValue: Option.some("mine"),
          newValue: Option.some('{"isDark":true}'),
        },
        {
          key: Option.some("theme"),
          oldValue: Option.some('{"isDark":true}'),
          newValue: Option.none(),
        },
      ]);
      expect(yield* Fiber.join(decoded)).toStrictEqual([
        Option.some({ isDark: true }),
        Option.none(),
      ]);
    }),
  );
});
