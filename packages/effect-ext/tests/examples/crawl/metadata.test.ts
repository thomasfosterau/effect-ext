import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { previewLink } from "../../../examples/crawl/metadata.ts";
import { crawl, fetched, html, web } from "./support.ts";

const article = `<!doctype html>
<html><head>
  <title>Fallback title</title>
  <base href="https://example.com/news/">
  <link rel="canonical" href="launch">
  <meta property="og:title" content="We launched">
  <meta property="og:type" content="article">
  <meta property="og:image" content="/img/launch.png">
  <meta property="og:site_name" content="Example">
  <meta property="article:tag" content="launch">
  <meta property="article:tag" content="product">
  <meta name="twitter:description" content="Twitter's description">
  <meta name="description" content="Plain description">
  <script type="application/ld+json">
    {"@context": "https://schema.org", "@graph": [
      {"@type": "NewsArticle", "headline": "Launch", "datePublished": "2026-12-01T10:00:00+11:00",
       "image": {"@type": "ImageObject", "url": "https://example.com/img/ld.png"}},
      {"@type": ["WebSite", "Thing"], "name": "Example Newsroom"}
    ]}
  </script>
  <script type="application/ld+json">{ not json </script>
</head><body></body></html>`;

describe("previewLink", () => {
  it.effect("reads Open Graph, Twitter and JSON-LD, Open Graph first", () =>
    Effect.gen(function* () {
      const site = web({ "https://example.com/news/launch?utm_source=x": html(article) });
      const metadata = yield* crawl(
        site,
        previewLink("https://example.com/news/launch?utm_source=x"),
      );
      expect(metadata.url).toBe("https://example.com/news/launch");
      expect(metadata.title).toEqual(Option.some("We launched"));
      expect(metadata.description).toEqual(Option.some("Twitter's description"));
      expect(metadata.image).toEqual(Option.some("https://example.com/img/launch.png"));
      expect(metadata.siteName).toEqual(Option.some("Example"));
      expect(metadata.published).toEqual(Option.some("2026-12-01T10:00:00+11:00"));
      expect(metadata.properties["article:tag"]).toEqual(["launch", "product"]);
      expect(metadata.schemaTypes).toEqual(["NewsArticle", "WebSite", "Thing"]);
    }),
  );

  it.effect("falls back to JSON-LD and plain HTML, and honours nosnippet and noimageindex", () =>
    Effect.gen(function* () {
      const site = web({
        "https://example.com/p": html(`<title>  Plain
          title </title>
          <meta name="robots" content="nosnippet, noimageindex">
          <meta name="description" content="Hidden">
          <script type="application/ld+json">{"@type": "Product", "image": ["https://example.com/a.png"]}</script>`),
      });
      const metadata = yield* crawl(site, previewLink("https://example.com/p"));
      expect(metadata.title).toEqual(Option.some("Plain title"));
      expect(metadata.description).toEqual(Option.none());
      expect(metadata.image).toEqual(Option.none());
      expect(metadata.schemaTypes).toEqual(["Product"]);
    }),
  );

  it.effect("rejects a private address without sending a request", () =>
    Effect.gen(function* () {
      const site = web({});
      const error = yield* Effect.flip(crawl(site, previewLink("http://169.254.169.254/latest")));
      expect(error.reason).toBe("not-a-public-url");
      expect(site.requests).toEqual([]);
    }),
  );

  it.effect("rejects what robots.txt disallows, what is missing and what is not HTML", () =>
    Effect.gen(function* () {
      const site = web({
        "https://example.com/robots.txt": {
          body: "User-agent: ExampleBot\nDisallow: /private",
          type: "text/plain",
        },
        "https://example.com/report.pdf": { body: "%PDF-1.7", type: "application/pdf" },
      });
      const reasons = yield* crawl(
        site,
        Effect.forEach(
          [
            "https://example.com/private/x",
            "https://example.com/gone",
            "https://example.com/report.pdf",
          ],
          (url) => Effect.flip(previewLink(url)),
          { concurrency: 1 },
        ),
      );
      expect(reasons.map((error) => error.reason)).toEqual([
        "disallowed-by-robots",
        "unavailable",
        "not-html",
      ]);
      expect(fetched(site)).not.toContain("https://example.com/private/x");
    }),
  );
});
