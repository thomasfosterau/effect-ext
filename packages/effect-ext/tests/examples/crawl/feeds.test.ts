import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { discoverFeeds } from "../../../examples/crawl/feeds.ts";
import { crawl, fetched, html, web, xml } from "./support.ts";

const podcast = `<?xml version="1.0"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title> The Example Show </title>
    <itunes:author>Example</itunes:author>
    <item>
      <title>Episode 2</title>
      <link>/episodes/2</link>
      <pubDate>Tue, 01 Dec 2026 09:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example.com/2.mp3" type="audio/mpeg" length="1"/>
    </item>
    <item><title>Episode 1</title></item>
  </channel>
</rss>`;

const atom = `<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Example blog</title>
  <entry>
    <title>Hello</title>
    <link rel="alternate" href="https://example.com/hello"/>
    <updated>2026-11-30T00:00:00Z</updated>
  </entry>
</feed>`;

describe("discoverFeeds", () => {
  it.effect("follows a page's <link rel=alternate> and recognises a podcast", () =>
    Effect.gen(function* () {
      const site = web({
        "https://example.com/show": html(
          `<!doctype html><title>Show</title>
           <link rel="alternate" type="application/rss+xml" href="/show/feed.xml">
           <link rel="alternate" type="application/rss+xml" href="/show/feed.xml#dup">
           <link rel="stylesheet" href="/style.css">`,
        ),
        "https://example.com/show/feed.xml": { body: podcast, type: "text/xml" },
      });
      const [feed] = yield* crawl(site, discoverFeeds("https://example.com/show"));
      expect(feed?.format).toBe("rss");
      expect(feed?.title).toEqual(Option.some("The Example Show"));
      expect(feed?.podcast).toBe(true);
      expect(feed?.entries.map((entry) => entry.url)).toEqual([
        Option.some("https://example.com/episodes/2"),
        Option.none(),
      ]);
      expect(Option.map(feed?.entries[0]?.published ?? Option.none(), DateTime.formatIso)).toEqual(
        Option.some("2026-12-01T09:00:00.000Z"),
      );
      expect(fetched(site)).toEqual([
        "https://example.com/show",
        "https://example.com/show/feed.xml",
      ]);
    }),
  );

  it.effect("returns the feed itself when the user pasted a feed URL", () =>
    Effect.gen(function* () {
      const site = web({ "https://example.com/atom": { body: atom, type: "application/xml" } });
      const feeds = yield* crawl(site, discoverFeeds("https://example.com/atom"));
      expect(feeds.map((feed) => [feed.format, feed.title, feed.podcast])).toEqual([
        ["atom", Option.some("Example blog"), false],
      ]);
      expect(feeds[0]?.entries[0]?.url).toEqual(Option.some("https://example.com/hello"));
    }),
  );

  it.effect("reads a JSON Feed and its audio attachments", () =>
    Effect.gen(function* () {
      const body = `{"version": "https://jsonfeed.org/version/1.1", "title": "Casts",
        "items": [{"id": "1", "url": "https://example.com/1", "attachments": [{"mime_type": "audio/mp4"}]}]}`;
      const site = web({
        "https://example.com/feed.json": { body, type: "application/feed+json" },
      });
      const [feed] = yield* crawl(site, discoverFeeds("https://example.com/feed.json"));
      expect([feed?.format, feed?.podcast, feed?.entries.length]).toEqual(["json", true, 1]);
    }),
  );

  it.effect("probes common paths when nothing is linked, skipping what robots.txt disallows", () =>
    Effect.gen(function* () {
      const site = web({
        "https://example.com/robots.txt": {
          body: "User-agent: *\nDisallow: /feed$",
          type: "text/plain",
        },
        "https://example.com/": html("<p>No feeds linked here.</p>"),
        "https://example.com/feed": xml(podcast),
        "https://example.com/index.xml": xml(atom),
      });
      const feeds = yield* crawl(site, discoverFeeds("https://example.com/"));
      expect(feeds.map((feed) => feed.url)).toEqual(["https://example.com/index.xml"]);
      expect(fetched(site)).not.toContain("https://example.com/feed");
    }),
  );

  it.effect("does not probe when asked not to", () =>
    Effect.gen(function* () {
      const site = web({ "https://example.com/": html("<p>Nothing.</p>") });
      const feeds = yield* crawl(site, discoverFeeds("https://example.com/", { probe: false }));
      expect(feeds).toEqual([]);
      expect(fetched(site)).toEqual(["https://example.com/"]);
    }),
  );
});
