import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { crawlNewsroom } from "../../../examples/crawl/newsroom.ts";
import { crawl, fetched, html, web, xml } from "./support.ts";

const page = (title: string, date: string, extra = "") =>
  html(`<title>${title}</title>
    <meta property="og:type" content="article">
    <meta property="article:published_time" content="${date}">${extra}`);

const site = () =>
  web({
    "https://example.com/robots.txt": {
      body: "User-agent: *\nDisallow: /newsroom/drafts",
      type: "text/plain",
    },
    "https://example.com/newsroom": html(`
      <link rel="alternate" type="application/rss+xml" href="/newsroom/feed.xml">
      <a href="/newsroom/2026/annual-results">Annual results</a>
      <a href="/newsroom/2026/new-office">New office</a>
      <a href="/newsroom/2026/staff-only">Staff only</a>
      <a href="/newsroom/archive">Archive</a>
      <a href="/newsroom/drafts/secret">Draft</a>
      <a href="/newsroom/2026/sponsored" rel="nofollow sponsored">Sponsored</a>
      <a href="/newsroom/factsheet.pdf">Fact sheet</a>
      <a href="/careers">Careers</a>
      <a href="https://elsewhere.example/news">Partner news</a>`),
    "https://example.com/newsroom/feed.xml": xml(`<rss version="2.0"><channel><title>News</title>
      <item><title>Annual results</title><link>https://example.com/newsroom/2026/annual-results</link>
        <pubDate>Mon, 30 Nov 2026 00:00:00 GMT</pubDate></item>
      <item><title>Quiet update</title><link>https://example.com/newsroom/2026/quiet</link></item>
    </channel></rss>`),
    "https://example.com/newsroom/2026/annual-results": page(
      "Annual results (page)",
      "2026-11-30T00:00:00Z",
    ),
    "https://example.com/newsroom/2026/new-office": page(
      "New office",
      "2026-12-02T00:00:00Z",
      `<a href="/newsroom/2025/older">Older</a>`,
    ),
    "https://example.com/newsroom/2026/staff-only": page(
      "Staff only",
      "2026-12-03T00:00:00Z",
      `<meta name="robots" content="noindex"><a href="/newsroom/2025/linked-from-noindex">More</a>`,
    ),
    "https://example.com/newsroom/archive": html(`<a href="/newsroom/2024/ancient">Ancient</a>`),
    "https://example.com/newsroom/2025/older": page("Older", "2025-06-01T00:00:00Z"),
    "https://example.com/newsroom/2025/linked-from-noindex":
      html(`<script type="application/ld+json">
      {"@type": "NewsArticle", "headline": "Linked from noindex", "datePublished": "2025-01-01"}</script>`),
    "https://example.com/newsroom/2024/ancient": page("Ancient", "2024-01-01T00:00:00Z"),
  });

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
      expect(Arr.intersection(fetched(newsroom), outOfBounds)).toEqual([]);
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
