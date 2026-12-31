import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { crawlNewsroom } from "../src/newsroom.ts";
import { crawl, fetched, newsroomSite as site } from "./support.ts";

describe("crawlNewsroom", () => {
  it.effect("merges feed entries with the pages it crawls, newest first", () =>
    Effect.gen(function* () {
      const newsroom = site();
      const report = yield* crawl(newsroom, crawlNewsroom("https://example.com/newsroom"));
      expect(
        report.releases.map((release) => [
          release.url.replace("https://example.com/newsroom/", ""),
          Option.getOrUndefined(release.title),
          Option.getOrUndefined(Option.map(release.published, DateTime.formatIsoDate)),
          release.source,
        ]),
      ).toEqual([
        ["2026/new-office", "New office", "2026-12-02", "page"],
        ["2026/annual-results", "Annual results", "2026-11-30", "feed"],
        ["2025/older", "Older", "2025-06-01", "page"],
        ["2025/linked-from-noindex", "Linked from noindex", "2025-01-01", "page"],
        ["2024/ancient", "Ancient", "2024-01-01", "page"],
        ["2026/quiet", "Quiet update", undefined, "feed"],
      ]);
      expect(report.skipped).toEqual([
        { url: "https://example.com/newsroom/drafts/secret", reason: "RobotsDisallowed" },
      ]);
      const outOfBounds = [
        "https://example.com/careers",
        "https://elsewhere.example/news",
        "https://example.com/newsroom/factsheet.pdf",
        "https://example.com/newsroom/2026/sponsored",
        "https://example.com/newsroom/drafts/secret",
      ];
      expect(Array.intersection(fetched(newsroom), outOfBounds)).toEqual([]);
    }),
  );

  it.effect("stops at maxDepth and maxPages", () =>
    Effect.gen(function* () {
      const shallow = yield* crawl(
        site(),
        crawlNewsroom("https://example.com/newsroom", { maxDepth: 1 }),
      );
      expect(shallow.releases.map((release) => release.url)).not.toContain(
        "https://example.com/newsroom/2025/older",
      );
      const capped = yield* crawl(
        site(),
        crawlNewsroom("https://example.com/newsroom", { maxPages: 3 }),
      );
      expect(capped.pagesFetched).toBe(3);
    }),
  );
});
