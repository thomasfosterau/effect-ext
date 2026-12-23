/**
 * The in-memory `CacheStorage` in the detail a browser cannot script, and
 * the failures `Caches` reports.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  CacheError,
  Caches,
  memoryCacheStorage,
  openCache,
} from "@thomasfosterau/effect-platform-worker-shared/Caches";

const URL_A = "https://example.com/a";

/** A network with everything but `/missing`. */
const answer: typeof globalThis.fetch = (input) =>
  Promise.resolve(
    new Request(input).url.endsWith("/missing")
      ? new Response("", { status: 404 })
      : new Response("ok"),
  );

describe("memoryCacheStorage", () => {
  it("stores, matches and deletes by URL, handing out unread copies", async () => {
    const storage = memoryCacheStorage();
    const cache = await storage.open("v1");
    await cache.put(URL_A, new Response("a", { headers: { "x-kind": "test" } }));
    const first = await cache.match(URL_A);
    expect(await first?.text()).toBe("a");
    expect(first?.headers.get("x-kind")).toBe("test");
    expect(await (await cache.match(URL_A))?.text()).toBe("a");
    expect(await storage.match(URL_A)).toBeInstanceOf(Response);
    expect(await storage.match(URL_A, { cacheName: "other" })).toBeUndefined();
    expect((await cache.keys()).map((request) => request.url)).toStrictEqual([URL_A]);
    expect(await cache.matchAll()).toHaveLength(1);
    expect(await cache.delete(URL_A)).toBe(true);
    expect(await cache.delete(URL_A)).toBe(false);
    expect(await cache.match(URL_A)).toBeUndefined();
  });

  it("replaces an entry in place, and answers a storage match from the first cache holding it", async () => {
    const storage = memoryCacheStorage();
    const first = await storage.open("first");
    const second = await storage.open("second");
    await first.put(URL_A, new Response("old"));
    await first.put(`${URL_A}?b`, new Response("b"));
    await first.put(URL_A, new Response("new"));
    await second.put(URL_A, new Response("second"));
    expect((await first.keys()).map((request) => request.url)).toStrictEqual([URL_A, `${URL_A}?b`]);
    expect(await (await storage.match(URL_A))?.text()).toBe("new");
  });

  it("honours ignoreSearch and ignoreMethod, and never matches a POST otherwise", async () => {
    const cache = await memoryCacheStorage().open("v1");
    await cache.put(`${URL_A}?v=1`, new Response("a"));
    expect(await cache.match(`${URL_A}?v=2`)).toBeUndefined();
    expect(await cache.match(`${URL_A}?v=2`, { ignoreSearch: true })).toBeInstanceOf(Response);
    expect(await cache.keys(URL_A, { ignoreSearch: true })).toHaveLength(1);
    expect(await cache.matchAll(URL_A, { ignoreSearch: true })).toHaveLength(1);
    const post = new Request(`${URL_A}?v=1`, { method: "POST" });
    expect(await cache.match(post)).toBeUndefined();
    expect(await cache.match(post, { ignoreMethod: true })).toBeInstanceOf(Response);
  });

  it("rejects what the browser's Cache.put rejects", async () => {
    const cache = await memoryCacheStorage().open("v1");
    await expect(
      cache.put(new Request(URL_A, { method: "POST" }), new Response("a")),
    ).rejects.toThrow(TypeError);
    await expect(cache.put(URL_A, new Response("a", { status: 206 }))).rejects.toThrow(TypeError);
    await expect(cache.put(URL_A, new Response("a", { headers: { vary: "*" } }))).rejects.toThrow(
      TypeError,
    );
    const used = new Response("a");
    await used.text();
    await expect(cache.put(URL_A, used)).rejects.toThrow(TypeError);
  });

  it("adds through the injected fetch, all or nothing", async () => {
    const storage = memoryCacheStorage({ fetch: answer });
    const cache = await storage.open("v1");
    await cache.add(URL_A);
    expect(await (await cache.match(URL_A))?.text()).toBe("ok");
    await expect(
      cache.addAll(["https://example.com/b", "https://example.com/missing"]),
    ).rejects.toThrow(TypeError);
    expect(await cache.match("https://example.com/b")).toBeUndefined();
  });

  it("opens one cache per name and lists and deletes caches", async () => {
    const storage = memoryCacheStorage();
    expect(await storage.open("v1")).toBe(await storage.open("v1"));
    await storage.open("v2");
    expect(await storage.keys()).toStrictEqual(["v1", "v2"]);
    expect(await storage.has("v1")).toBe(true);
    expect(await storage.delete("v1")).toBe(true);
    expect(await storage.has("v1")).toBe(false);
  });
});

describe("openCache", () => {
  it.effect("fails with a CacheError naming the operation and cache", () =>
    Effect.gen(function* () {
      const quota = new DOMException("quota", "QuotaExceededError");
      const broken = Object.assign(memoryCacheStorage(), { open: () => Promise.reject(quota) });
      const error = yield* Effect.flip(openCache("v1")).pipe(Effect.provideService(Caches, broken));
      expect(error).toBeInstanceOf(CacheError);
      expect(error).toMatchObject({ operation: "open", cacheName: "v1", cause: quota });
    }),
  );
});
