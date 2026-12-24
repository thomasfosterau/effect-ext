/**
 * Unit tests for `BrowserTesting`'s `observe`.
 */

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { observe } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

describe("observe", () => {
  it.effect("returns once the first element is out, and collects `count` elements", () =>
    Effect.gen(function* () {
      const result = yield* Effect.flatMap(observe(Stream.make(1, 2, 3), 2), Fiber.join);
      expect(result).toStrictEqual([1, 2]);
    }),
  );

  it.effect("returns when the stream ends, or fails, before emitting", () =>
    Effect.gen(function* () {
      const empty = yield* Effect.flatMap(observe(Stream.empty, 1), Fiber.join);
      expect(empty).toStrictEqual([]);
      const failed = yield* Effect.flip(
        Effect.flatMap(observe(Stream.fail("boom"), 1), Fiber.join),
      );
      expect(failed).toBe("boom");
    }),
  );
});
