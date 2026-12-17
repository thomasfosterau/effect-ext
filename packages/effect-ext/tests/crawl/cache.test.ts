import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as TestClock from "effect/testing/TestClock";
import { HttpCache } from "@thomasfosterau/effect-ext/Crawl";
import { scripted, withStores } from "./support.ts";

const PAGE = "https://example.com/page";
const entry = (headers: Record<string, string>, status = 200): HttpCache.CachedResponse => ({
  url: PAGE,
  status,
  headers,
  body: new Uint8Array(),
  requestTime: 0,
  responseTime: 0,
  vary: {},
});

const sized = (bytes: number): HttpCache.CachedResponse => ({
  ...entry({}),
  body: new Uint8Array(bytes),
});

describe("HttpCache freshness", () => {
  it("prefers max-age, then Expires less Date, then the Last-Modified heuristic", () => {
    expect(
      HttpCache.freshnessLifetime(
        entry({ "cache-control": "s-maxage=10, max-age=60", expires: "0" }),
      ),
    ).toBe(60);
    expect(
      HttpCache.freshnessLifetime(
        entry({ date: "Mon, 01 Jan 2024 00:00:00 GMT", expires: "Mon, 01 Jan 2024 00:10:00 GMT" }),
      ),
    ).toBe(600);
    expect(HttpCache.freshnessLifetime(entry({ expires: "0" }))).toBe(0);
    // A tenth of ten days, capped at one day.
    const lastModified = {
      date: "Thu, 11 Jan 2024 00:00:00 GMT",
      "last-modified": "Mon, 01 Jan 2024 00:00:00 GMT",
    };
    expect(HttpCache.freshnessLifetime(entry(lastModified))).toBe(24 * 60 * 60);
    expect(HttpCache.freshnessLifetime(entry(lastModified, 500))).toBe(0);
  });

  it("has no heuristic lifetime without Last-Modified", () => {
    expect(HttpCache.freshnessLifetime(entry({}))).toBe(0);
  });

  it("counts the apparent age a Date header shows", () => {
    // 2024-01-01T00:00:30Z, thirty seconds after the response's Date.
    const arrived = 1_704_067_230_000;
    const stored = {
      ...entry({ date: "Mon, 01 Jan 2024 00:00:00 GMT" }),
      requestTime: arrived,
      responseTime: arrived,
    };
    expect(HttpCache.currentAge(stored, arrived + 30_000)).toBe(60);
  });

  it("ages a response by its Age header, its transit and its time in the cache", () => {
    const stored = { ...entry({ age: "5" }), requestTime: 1000, responseTime: 3000 };
    expect(HttpCache.currentAge(stored, 13_000)).toBe(5 + 2 + 10);
  });

  it("never serves no-cache without revalidating", () => {
    expect(HttpCache.isFresh(entry({ "cache-control": "no-cache, max-age=600" }), 0)).toBe(false);
  });

  it("stores only what it may and what it can use", () => {
    expect(HttpCache.isStorable({}, 200, {})).toBe(true);
    expect(HttpCache.isStorable({ "cache-control": "no-store" }, 200, {})).toBe(false);
    expect(HttpCache.isStorable({}, 200, { vary: "Accept, *" })).toBe(false);
    expect(HttpCache.isStorable({}, 500, {})).toBe(false);
    expect(HttpCache.isStorable({}, 500, { "cache-control": "max-age=5" })).toBe(true);
    // A validator alone is no permission to store, and a partial response never is.
    expect(HttpCache.isStorable({}, 503, { etag: '"a"' })).toBe(false);
    expect(
      HttpCache.isStorable({}, 206, { "last-modified": "Mon, 01 Jan 2024 00:00:00 GMT" }),
    ).toBe(false);
    expect(HttpCache.isStorable({}, 500, { "cache-control": "private" })).toBe(true);
  });
});

describe("HttpCache.cached", () => {
  it.effect("answers a fresh GET from the store", () =>
    Effect.gen(function* () {
      const site = scripted(
        () => new Response("v1", { headers: { "cache-control": "max-age=60" } }),
      );
      const client = HttpCache.cached(site.client);
      yield* client.get(PAGE);
      const second = yield* client.get(PAGE);
      expect(yield* second.text).toBe("v1");
      expect(site.requests).toHaveLength(1);
    }).pipe(withStores),
  );

  it.effect("revalidates a stale response and serves the stored body on 304", () =>
    Effect.gen(function* () {
      const site = scripted((_, index) =>
        index === 0
          ? new Response("v1", { headers: { "cache-control": "max-age=60", etag: '"a"' } })
          : new Response(null, {
              status: 304,
              headers: { "cache-control": "max-age=120", etag: '"a"' },
            }),
      );
      const client = HttpCache.cached(site.client);
      yield* client.get(PAGE);
      yield* TestClock.adjust("61 seconds");
      const revalidated = yield* client.get(PAGE);
      expect(site.requests[1]?.headers["if-none-match"]).toBe('"a"');
      expect(revalidated.status).toBe(200);
      expect(yield* revalidated.text).toBe("v1");
      // The 304's max-age now applies from its arrival.
      yield* TestClock.adjust("100 seconds");
      yield* client.get(PAGE);
      expect(site.requests).toHaveLength(2);
    }).pipe(withStores),
  );

  it.effect("misses when a Vary header differs, and never stores no-store", () =>
    Effect.gen(function* () {
      const site = scripted((request) =>
        request.url.endsWith("/private")
          ? new Response("secret", { headers: { "cache-control": "no-store" } })
          : new Response("text", {
              headers: { "cache-control": "max-age=60", vary: "Accept-Language" },
            }),
      );
      const client = HttpCache.cached(site.client);
      yield* client.execute(HttpClientRequest.get(PAGE, { headers: { "accept-language": "en" } }));
      yield* client.execute(HttpClientRequest.get(PAGE, { headers: { "accept-language": "fr" } }));
      yield* client.get("https://example.com/private");
      yield* client.get("https://example.com/private");
      expect(site.requests).toHaveLength(4);
      const store = yield* HttpCache.HttpCacheStore;
      expect(Option.isNone(yield* store.get("https://example.com/private"))).toBe(true);
    }).pipe(withStores),
  );

  it.effect("drops an entry when an unsafe request to its URL succeeds", () =>
    Effect.gen(function* () {
      const site = scripted(
        () => new Response("v", { headers: { "cache-control": "max-age=60" } }),
      );
      const client = HttpCache.cached(site.client);
      yield* client.get(PAGE);
      yield* client.post(PAGE);
      yield* client.get(PAGE);
      expect(site.requests.map((request) => request.method)).toStrictEqual(["GET", "POST", "GET"]);
    }).pipe(withStores),
  );

  it.effect(
    "passes other methods through, keeps an entry after a failed unsafe request, and drops one no longer storable",
    () =>
      Effect.gen(function* () {
        const site = scripted((request, index) =>
          request.method === "POST"
            ? new Response("no", { status: 403 })
            : index < 3
              ? new Response("v", { headers: { "cache-control": "max-age=1", vary: "Accept" } })
              : new Response("gone", { headers: { "cache-control": "no-store" } }),
        );
        const client = HttpCache.cached(site.client);
        yield* client.get(PAGE);
        yield* client.head(PAGE);
        yield* client.post(PAGE);
        const store = yield* HttpCache.HttpCacheStore;
        expect(Option.isSome(yield* store.get(PAGE))).toBe(true);
        yield* TestClock.adjust("2 seconds");
        yield* client.get(PAGE);
        expect(Option.isNone(yield* store.get(PAGE))).toBe(true);
        expect(site.requests.map((request) => request.method)).toStrictEqual([
          "GET",
          "HEAD",
          "POST",
          "GET",
        ]);
      }).pipe(withStores),
  );

  it.effect("removes an entry on request", () =>
    Effect.gen(function* () {
      const store = yield* HttpCache.makeMemory();
      yield* store.set("a", entry({}));
      yield* store.remove("a");
      yield* store.remove("missing");
      expect(Option.isNone(yield* store.get("a"))).toBe(true);
    }),
  );

  it.effect("bypasses the cache for a Range request", () =>
    Effect.gen(function* () {
      const site = scripted((request) =>
        request.headers["range"] === undefined
          ? new Response("whole", { headers: { "cache-control": "max-age=60" } })
          : new Response("part", {
              status: 206,
              headers: {
                "cache-control": "max-age=60",
                "last-modified": "Mon, 01 Jan 2024 00:00:00 GMT",
              },
            }),
      );
      const client = HttpCache.cached(site.client);
      yield* client.execute(HttpClientRequest.get(PAGE, { headers: { range: "bytes=0-3" } }));
      const whole = yield* client.get(PAGE);
      expect(whole.status).toBe(200);
      expect(yield* whole.text).toBe("whole");
      // The stored whole response does not answer a later range request either.
      yield* client.execute(HttpClientRequest.get(PAGE, { headers: { range: "bytes=0-3" } }));
      expect(site.requests).toHaveLength(3);
    }).pipe(withStores),
  );

  it.effect("does not store a response it could never reuse", () =>
    Effect.gen(function* () {
      const site = scripted(() => new Response("dynamic"));
      const client = HttpCache.cached(site.client);
      yield* client.get(PAGE);
      const store = yield* HttpCache.HttpCacheStore;
      expect(Option.isNone(yield* store.get(PAGE))).toBe(true);
    }).pipe(withStores),
  );

  it.effect("evicts the least recently used entry, and keeps bodies under maxBytes", () =>
    Effect.gen(function* () {
      const store = yield* HttpCache.makeMemory({ maxEntries: 2, maxBytes: 10 });
      yield* store.set("a", sized(4));
      yield* store.set("b", sized(4));
      yield* store.get("a");
      yield* store.set("c", sized(4));
      expect(Option.isSome(yield* store.get("a"))).toBe(true);
      expect(Option.isNone(yield* store.get("b"))).toBe(true);
      yield* store.set("d", sized(8));
      expect(Option.isNone(yield* store.get("a"))).toBe(true);
      expect(Option.isNone(yield* store.get("c"))).toBe(true);
      expect(Option.isSome(yield* store.get("d"))).toBe(true);
      yield* store.set("huge", sized(11));
      expect(Option.isNone(yield* store.get("huge"))).toBe(true);
      expect(Option.isSome(yield* store.get("d"))).toBe(true);
    }),
  );

  it.effect("evicts the oldest entry past maxEntries", () =>
    Effect.gen(function* () {
      const store = yield* HttpCache.makeMemory({ maxEntries: 1 });
      yield* store.set("a", entry({}));
      yield* store.set("b", entry({}));
      expect(Option.isNone(yield* store.get("a"))).toBe(true);
      expect(Option.isSome(yield* store.get("b"))).toBe(true);
    }),
  );
});
