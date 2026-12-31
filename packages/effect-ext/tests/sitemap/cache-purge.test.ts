/**
 * The Cache-Tag purge-on-mutation helpers, with the eligible-type set as a
 * parameter and the log lines read off Effect's logger.
 */

import { describe, expect, it, vi } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import {
  type CachePurgeContext,
  FEED_CACHE_TAG,
  makePurgeTagsForResourceType,
  purgeCacheTags,
  purgeCacheTagsPromise,
  SITEMAP_CACHE_TAG,
} from "@thomasfosterau/effect-ext/Sitemap";

/** A log line's annotations, as the logger reads them. */
type Annotations = (typeof References.CurrentLogAnnotations)["Service"];

class TestFailure extends Schema.TaggedError<TestFailure, { readonly brand: unique symbol }>()(
  "TestFailure",
  {
    message: Schema.String,
  },
) {}

const purgeTagsForResourceType = makePurgeTagsForResourceType([
  "posts",
  "notes",
  "people",
  "projects",
]);

/** Runs `effect` capturing every log line's annotations. */
const runLogging = <A>(effect: Effect.Effect<A>) =>
  Effect.gen(function* () {
    const lines: Array<{ readonly message: unknown; readonly annotations: Annotations }> = [];
    const capture = Logger.make<unknown, void>(({ message, fiber }) => {
      lines.push({ message, annotations: fiber.getRef(References.CurrentLogAnnotations) });
    });
    const value = yield* effect.pipe(
      Effect.provide(Logger.layer([capture])),
      Effect.provideService(References.MinimumLogLevel, "All"),
    );

    return { value, lines };
  });

describe("makePurgeTagsForResourceType", () => {
  it("tags a sitemap-eligible type with sitemap + feed", () => {
    expect(Array.map(["posts", "notes", "people", "projects"], purgeTagsForResourceType)).toEqual(
      Array.replicate([SITEMAP_CACHE_TAG, FEED_CACHE_TAG], 4),
    );
  });

  it("returns no tags for a resource type outside both surfaces", () => {
    expect(
      Array.map(["comments", "session", "", "not-a-real-type"], purgeTagsForResourceType),
    ).toEqual([[], [], [], []]);
  });

  it("takes a custom tag list", () => {
    expect(makePurgeTagsForResourceType(["posts"], ["og"])("posts")).toEqual(["og"]);
  });
});

/** The `purge` method a `CachePurgeContext` carries, the shape every mock below takes. */
type Purge = NonNullable<CachePurgeContext["cache"]>["purge"];

describe("purgeCacheTags", () => {
  it.effect("calls ctx.cache.purge with the given tags", () =>
    Effect.gen(function* () {
      const purge = vi.fn<Purge>(async () => ({ success: true, errors: [] }));
      yield* purgeCacheTags(Option.some({ cache: { purge } }), ["sitemap", "feed"]);
      expect(purge).toHaveBeenCalledWith({ tags: ["sitemap", "feed"] });
    }),
  );

  it.effect("is a no-op for an empty tag list — never calls purge", () =>
    Effect.gen(function* () {
      const purge = vi.fn<Purge>(async () => ({ success: true, errors: [] }));
      yield* purgeCacheTags(Option.some({ cache: { purge } }), []);
      expect(purge).not.toHaveBeenCalled();
    }),
  );

  it.effect("is a no-op when ctx.cache is absent (local dev, Workers Cache unavailable)", () =>
    Effect.gen(function* () {
      expect(yield* purgeCacheTags(Option.some({}), ["sitemap"])).toBeUndefined();
      expect(yield* purgeCacheTags(Option.none(), ["sitemap"])).toBeUndefined();
    }),
  );

  it.effect("logs a purge failure rather than failing (dropped purge, not a dropped request)", () =>
    Effect.gen(function* () {
      const purge = vi.fn<Purge>(() =>
        Promise.reject(new TestFailure({ message: "purge unavailable" })),
      );
      const { lines } = yield* runLogging(
        purgeCacheTags(Option.some({ cache: { purge } }), ["sitemap"]),
      );
      expect(lines).toHaveLength(1);
      expect(lines[0]?.annotations).toMatchObject({
        event: "cache-purge.failed",
        tags: ["sitemap"],
      });
      expect(lines[0]?.annotations["cause"]).toBe("TestFailure: purge unavailable");
    }),
  );

  it.effect("logs a resolved success: false result rather than dropping it silently", () =>
    Effect.gen(function* () {
      const errors = [{ code: 10000, message: "internal error" }];
      const purge = vi.fn<Purge>(async () => ({ success: false, errors }));
      const { lines } = yield* runLogging(
        purgeCacheTags(Option.some({ cache: { purge } }), ["sitemap"]),
      );
      expect(lines).toHaveLength(1);
      expect(lines[0]?.annotations).toMatchObject({
        event: "cache-purge.rejected",
        tags: ["sitemap"],
        errors,
      });
    }),
  );

  it.effect("does not log when the purge resolves success: true", () =>
    Effect.gen(function* () {
      const purge = vi.fn<Purge>(async () => ({ success: true, errors: [] }));
      const { lines } = yield* runLogging(
        purgeCacheTags(Option.some({ cache: { purge } }), ["sitemap"]),
      );
      expect(lines).toEqual([]);
    }),
  );

  it("the Promise form resolves through the same path, and without a cache", async () => {
    await expect(purgeCacheTagsPromise(Option.none(), ["sitemap"])).resolves.toBeUndefined();
    const purge = vi.fn<Purge>(async () => ({ success: true, errors: [] }));
    await expect(
      purgeCacheTagsPromise(Option.some({ cache: { purge } }), ["feed"]),
    ).resolves.toBeUndefined();
    expect(purge).toHaveBeenCalledWith({ tags: ["feed"] });
  });
});
