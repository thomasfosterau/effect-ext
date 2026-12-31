import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { Origin } from "@thomasfosterau/effect-ext/Origin";
import type { HttpCache } from "@thomasfosterau/effect-ext/Crawl";
import * as R2 from "../../src/cloudflare/r2.ts";
import { bucket, failingBucket } from "./doubles.ts";

const entry: HttpCache.CachedResponse = {
  url: "https://example.com/newsroom",
  status: 200,
  headers: { "content-type": "text/html", etag: '"v1"' },
  body: new TextEncoder().encode("<title>Newsroom</title>"),
  requestTime: 1000,
  responseTime: 1200,
  vary: { "accept-language": "en" },
};

describe("R2 HTTP cache", () => {
  it("frames an entry so it reads back whole", () => {
    expect(R2.decodeEntry(R2.encodeEntry(entry))).toEqual(Option.some(entry));
    expect(R2.decodeEntry(new TextEncoder().encode("not ours"))).toEqual(Option.none());
  });

  it.effect("stores, reads and removes entries by URL", () =>
    Effect.gen(function* () {
      const r2 = bucket();
      const store = R2.httpCacheStore(r2.binding);
      yield* store.set(entry.url, entry);
      expect(yield* store.get(entry.url)).toEqual(Option.some(entry));
      expect([...r2.objects.keys()]).toEqual([expect.stringMatching(/^http\/[0-9a-f]{64}$/)]);
      yield* store.remove(entry.url);
      expect(yield* store.get(entry.url)).toEqual(Option.none());
    }),
  );

  it.effect("treats a failing bucket as a miss", () =>
    Effect.gen(function* () {
      expect(yield* R2.httpCacheStore(failingBucket()).get(entry.url)).toEqual(Option.none());
    }),
  );
});

describe("R2 robots.txt cache", () => {
  it.effect("serves a robots.txt until its TTL passes", () =>
    Effect.gen(function* () {
      const cache = R2.robotsCache(bucket().binding);
      yield* cache.put(Origin.make("https://example.com"), "User-agent: *\nDisallow: /", 60);
      yield* TestClock.adjust("59 seconds");
      expect(yield* cache.get(Origin.make("https://example.com"))).toEqual(
        Option.some("User-agent: *\nDisallow: /"),
      );
      yield* TestClock.adjust("1 second");
      expect(yield* cache.get(Origin.make("https://example.com"))).toEqual(Option.none());
    }),
  );
});
