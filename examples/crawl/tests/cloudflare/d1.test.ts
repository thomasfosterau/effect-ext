import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as D1 from "../../src/cloudflare/d1.ts";
import { database } from "./doubles.ts";

const newsroom = "https://example.com/newsroom";
const task = (path: string, depth = 1) => ({
  url: `https://example.com/newsroom/${path}`,
  newsroom,
  depth,
});
const urls = (tasks: ReadonlyArray<{ readonly url: string }>) =>
  Array.map(tasks, (target) => target.url);

describe("CrawlDb.claim", () => {
  it.effect("claims a URL once per run, for the page that found it first", () =>
    Effect.gen(function* () {
      const db = D1.make(database().binding);
      yield* db.startRun({ url: newsroom, maxPages: 10, maxDepth: 2 }, 1000);
      const first = yield* db.claim(newsroom, newsroom, [task("a"), task("b")], 1000);
      const second = yield* db.claim(task("a").url, newsroom, [task("b"), task("c", 2)], 1001);
      expect(urls(first)).toEqual([task("a").url, task("b").url]);
      expect(urls(second)).toEqual([task("c").url]);
    }),
  );

  it.effect("hands a retried page back the links it claimed but did not send", () =>
    Effect.gen(function* () {
      const db = D1.make(database().binding);
      yield* db.startRun({ url: newsroom, maxPages: 10, maxDepth: 2 }, 1000);
      yield* db.claim(newsroom, newsroom, [task("a"), task("b")], 1000);
      yield* db.recordPage(task("a").url, "fetched", Option.none(), 1002);
      // The first delivery failed after claiming; the retry claims nothing new.
      const retried = yield* db.claim(newsroom, newsroom, [task("a"), task("b")], 1003);
      expect(urls(retried)).toEqual([task("b").url]);
    }),
  );

  it.effect("stops claiming at the run's page budget", () =>
    Effect.gen(function* () {
      const db = D1.make(database().binding);
      yield* db.startRun({ url: newsroom, maxPages: 2, maxDepth: 2 }, 1000);
      const claimed = yield* db.claim(newsroom, newsroom, [task("a"), task("b"), task("c")], 1000);
      expect(urls(claimed)).toEqual([task("a").url, task("b").url]);
    }),
  );

  it.effect("lets a new run claim the last run's pages again", () =>
    Effect.gen(function* () {
      const db = D1.make(database().binding);
      yield* db.startRun({ url: newsroom, maxPages: 2, maxDepth: 2 }, 1000);
      yield* db.claim(newsroom, newsroom, [task("a"), task("b")], 1000);
      yield* db.recordPage(task("a").url, "fetched", Option.none(), 1001);
      yield* db.recordPage(task("b").url, "fetched", Option.none(), 1001);
      yield* db.startRun({ url: newsroom, maxPages: 2, maxDepth: 2 }, 2000);
      const again = yield* db.claim(newsroom, newsroom, [task("a"), task("b"), task("c")], 2000);
      expect(urls(again)).toEqual([task("a").url, task("b").url]);
    }),
  );
});

describe("CrawlDb.saveReleases", () => {
  it.effect("keeps a feed's date and source, and fills in what the page adds", () =>
    Effect.gen(function* () {
      const db = D1.make(database().binding);
      yield* db.startRun({ url: newsroom, maxPages: 10, maxDepth: 2 }, 0);
      const release = {
        url: task("a").url,
        newsroom,
        title: Option.some("From the feed"),
        description: Option.none(),
        image: Option.none(),
        published: Option.some(DateTime.makeUnsafe("2026-11-30T00:00:00Z")),
        schemaTypes: [],
        source: "feed" as const,
      };
      yield* db.saveReleases([release], 1);
      yield* db.saveReleases(
        [
          {
            ...release,
            title: Option.some("From the page"),
            description: Option.some("Summary"),
            published: Option.some(DateTime.makeUnsafe("2026-12-01T00:00:00Z")),
            schemaTypes: ["NewsArticle"],
            source: "page",
          },
        ],
        2,
      );
      expect(yield* db.releases(newsroom, 10)).toEqual([
        {
          ...release,
          description: Option.some("Summary"),
          schemaTypes: ["NewsArticle"],
        },
      ]);
    }),
  );
});
