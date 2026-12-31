import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as TestClock from "effect/testing/TestClock";
import { Origin } from "@thomasfosterau/effect-ext/Origin";
import { memoryRobotsCache, rebuild } from "../../src/internal/crawl.ts";

describe("memoryRobotsCache", () => {
  it.effect("sweeps expired origins once it holds many", () =>
    Effect.gen(function* () {
      const cache = yield* memoryRobotsCache;
      yield* Effect.forEach(
        Array.range(1, 1000),
        (count) => cache.put(Origin.make(`https://${count}.example`), "", 1),
        {
          concurrency: 1,
        },
      );
      yield* cache.put(Origin.make("https://kept.example"), "kept", 3600);
      yield* TestClock.adjust("2 seconds");
      yield* cache.put(Origin.make("https://new.example"), "new", 3600);
      expect(yield* cache.get(Origin.make("https://kept.example"))).toStrictEqual(
        Option.some("kept"),
      );
      expect(Option.isNone(yield* cache.get(Origin.make("https://1.example")))).toBe(true);
    }),
  );
});

describe("rebuild", () => {
  it.effect("copies a body not backed by an ArrayBuffer", () =>
    Effect.gen(function* () {
      const shared = new Uint8Array(new SharedArrayBuffer(2));
      shared.set([104, 105]);
      const response = rebuild(HttpClientRequest.get("https://example.com/"), 200, {}, shared);
      expect(yield* response.text).toBe("hi");
      expect(response.headers["content-length"]).toBe("2");
    }),
  );
});
