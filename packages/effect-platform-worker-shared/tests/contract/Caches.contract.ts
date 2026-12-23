/**
 * What `Caches` promises, over `memoryCacheStorage` and over each browser's
 * Cache Storage. Each case has a cache of its own, since caches outlive a test.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Caches from "@thomasfosterau/effect-platform-worker-shared/Caches";

const URL_A = "https://example.com/a";

/** A cache of the case's own, deleted when its scope closes. */
const fresh = Effect.acquireRelease(
  Effect.suspend(() => Caches.openCache(`contract-${crypto.randomUUID()}`)),
  (cache) => Effect.ignore(Caches.deleteCache(cache.name)),
);

/** The body of a match, if there was one. */
const text = (hit: Option.Option<Response>) =>
  Effect.tryPromise({
    try: () => Promise.resolve(Option.getOrUndefined(hit)?.text()),
    catch: String,
  });

/** Registers the `Caches` contract cases for `layer`. */
export const cachesContract = (label: string, layer: Layer.Layer<never>): void => {
  describe(`Caches contract (${label})`, () => {
    it.live("stores, matches, replaces and deletes a response", () =>
      Effect.gen(function* () {
        const cache = yield* fresh;
        yield* cache.put(URL_A, new Response("old"));
        yield* cache.put(URL_A, new Response("new"));
        expect(yield* text(yield* cache.match(URL_A))).toBe("new");
        expect(yield* text(yield* cache.match(URL_A))).toBe("new");
        expect((yield* cache.keys).map(({ url }) => url)).toStrictEqual([URL_A]);
        expect(yield* cache.match(`${URL_A}?v=2`)).toStrictEqual(Option.none());
        const anyQuery = yield* cache.match(`${URL_A}?v=2`, { ignoreSearch: true });
        expect(Option.isSome(anyQuery)).toBe(true);
        expect([yield* cache.delete(URL_A), yield* cache.delete(URL_A)]).toStrictEqual([
          true,
          false,
        ]);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.live("fails with a CacheError for a request that is not a GET", () =>
      Effect.gen(function* () {
        const cache = yield* fresh;
        const post = new Request(URL_A, { method: "POST" });
        const error = yield* Effect.flip(cache.put(post, new Response("a")));
        expect({ operation: error.operation, cacheName: error.cacheName }).toStrictEqual({
          operation: "put",
          cacheName: cache.name,
        });
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.live("sweeps the caches it is not told to keep, by list or by predicate", () =>
      Effect.gen(function* () {
        const [one, two, three] = [yield* fresh, yield* fresh, yield* fresh];
        const others = (yield* Caches.cacheNames).filter((name) => name !== one.name);
        expect(yield* Caches.deleteCachesExcept(others)).toStrictEqual([one.name]);
        const swept = yield* Caches.deleteCachesExcept((name) => name !== two.name);
        expect(swept).toStrictEqual([two.name]);
        const left = yield* Caches.cacheNames;
        expect([one, two, three].map(({ name }) => left.includes(name))).toStrictEqual([
          false,
          false,
          true,
        ]);
        expect(yield* Caches.deleteCache(one.name)).toBe(false);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
  });
};
