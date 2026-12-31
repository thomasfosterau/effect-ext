import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Origin } from "@thomasfosterau/effect-ext/Origin";
import { Pacing } from "@thomasfosterau/effect-ext/Crawl";
import { withStores } from "./support.ts";

const ORIGIN = Origin.make("https://example.com");

describe("Pacing store", () => {
  it.effect("hands out slots an interval apart, per origin", () =>
    Effect.gen(function* () {
      const store = yield* Pacing.makeMemory;
      expect(yield* store.reserve(ORIGIN, 1000, 0)).toBe(0);
      expect(yield* store.reserve(ORIGIN, 1000, 0)).toBe(1000);
      expect(yield* store.reserve(Origin.make("https://other.example"), 1000, 0)).toBe(0);
      expect(yield* store.reserve(ORIGIN, 1000, 5000)).toBe(5000);
    }),
  );

  it.effect("defer only ever moves the next slot later", () =>
    Effect.gen(function* () {
      const store = yield* Pacing.makeMemory;
      yield* store.defer(ORIGIN, 10_000);
      yield* store.defer(ORIGIN, 2_000);
      expect(yield* store.reserve(ORIGIN, 0, 0)).toBe(10_000);
    }),
  );
});

describe("Pacing.paced", () => {
  it.effect("spaces concurrent requests start to start", () =>
    Effect.gen(function* () {
      const starts: Array<number> = [];
      const request = Effect.fn("request")(function* () {
        starts.push(yield* Effect.clockWith((clock) => clock.currentTimeMillis));
        yield* Effect.sleep("500 millis");
      });
      const fiber = yield* Effect.forkChild(
        Effect.all(
          [
            Pacing.paced(ORIGIN, "1 second")(request()),
            Pacing.paced(ORIGIN, "1 second")(request()),
          ],
          {
            concurrency: "unbounded",
          },
        ),
      );
      yield* TestClock.adjust("10 seconds");
      yield* Fiber.join(fiber);
      expect(starts).toStrictEqual([0, 1000]);
    }).pipe(withStores),
  );

  it.effect("spaces sequential requests from the end of one to the start of the next", () =>
    Effect.gen(function* () {
      const starts: Array<number> = [];
      const request = Effect.fn("request")(function* () {
        starts.push(yield* Effect.clockWith((clock) => clock.currentTimeMillis));
        yield* Effect.sleep("500 millis");
      });
      const fiber = yield* Effect.forkChild(
        Effect.all(
          [
            Pacing.paced(ORIGIN, "1 second")(request()),
            Pacing.paced(ORIGIN, "1 second")(request()),
          ],
          { concurrency: 1 },
        ),
      );
      yield* TestClock.adjust("10 seconds");
      yield* Fiber.join(fiber);
      expect(starts).toStrictEqual([0, 1500]);
    }).pipe(withStores),
  );

  it.effect("a pause holds every later request to the origin", () =>
    Effect.gen(function* () {
      yield* Pacing.pause(ORIGIN, "30 seconds");
      const fiber = yield* Effect.forkChild(
        Pacing.paced(ORIGIN, "1 second")(Effect.clockWith((clock) => clock.currentTimeMillis)),
      );
      yield* TestClock.adjust("1 minute");
      expect(yield* Fiber.join(fiber)).toBe(30_000);
    }).pipe(withStores),
  );
});
