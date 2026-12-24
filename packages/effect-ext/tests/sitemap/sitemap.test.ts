/**
 * The sitemap renderers (a static-shell page list is the fixture), the
 * stream form, the index, and `lastmodOf`.
 */

import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import {
  chunkSitemap,
  escapeXml,
  lastmodOf,
  LOW_CHURN_CACHE_CONTROL,
  renderSitemap,
  renderSitemapIndex,
  renderUrl,
  SITEMAP_CACHE_TAG,
  SITEMAP_MAX_URLS,
  type SitemapUrl,
  sitemapResponse,
  sitemapStream,
  URLSET_CLOSE,
  URLSET_OPEN,
} from "@thomasfosterau/effect-ext/Sitemap";

const BASE = "https://example.com";
const STATIC_PAGES: ReadonlyArray<SitemapUrl> = [
  { path: "/" },
  { path: "/election-events" },
  { path: "/people" },
];

describe("lastmodOf", () => {
  it("takes the day of a Date or an ISO string, and nothing from anything else", () => {
    expect(lastmodOf("2026-03-04T05:06:07.000Z")).toStrictEqual(Option.some("2026-03-04"));
    expect(lastmodOf("2026-03-04")).toStrictEqual(Option.some("2026-03-04"));
    expect(
      lastmodOf(DateTime.toDateUtc(DateTime.makeUnsafe("2026-03-04T23:59:59Z"))),
    ).toStrictEqual(Option.some("2026-03-04"));
    // An invalid `Date` (its time is `NaN`), which `DateTime` never constructs.
    const invalid = DateTime.toDateUtc(DateTime.makeUnsafe(0));
    invalid.setTime(Number.NaN);
    expect(lastmodOf(invalid)).toStrictEqual(Option.none());
    expect(lastmodOf("not a date")).toStrictEqual(Option.none());
    expect(lastmodOf(12345)).toStrictEqual(Option.none());
    expect(lastmodOf(undefined)).toStrictEqual(Option.none());
  });
});

describe("renderUrl", () => {
  it("renders the loc on the base, with lastmod only when present", () => {
    expect(renderUrl(BASE, { path: "/people/abc", lastmod: "2026-03-04" })).toBe(
      `<url><loc>${BASE}/people/abc</loc><lastmod>2026-03-04</lastmod></url>`,
    );
    expect(renderUrl(BASE, { path: "/" })).toBe(`<url><loc>${BASE}/</loc></url>`);
  });

  it("escapes the loc and the lastmod", () => {
    expect(renderUrl(BASE, { path: "/o'brien?q=a&page=2", lastmod: "2026-03-04<" })).toBe(
      `<url><loc>${BASE}/o&apos;brien?q=a&amp;page=2</loc><lastmod>2026-03-04&lt;</lastmod></url>`,
    );
  });

  it("resolves against the base even with a trailing slash on it", () => {
    expect(renderUrl(`${BASE}/`, { path: "/people/abc" })).toContain(`${BASE}/people/abc`);
  });
});

describe("renderSitemap", () => {
  it("emits the declaration, the urlset and every entry in order", () => {
    const xml = renderSitemap(BASE, [
      ...STATIC_PAGES,
      { path: "/people/abc", lastmod: "2026-03-04" },
    ]);
    expect(xml.startsWith(URLSET_OPEN)).toBe(true);
    expect(xml.endsWith(URLSET_CLOSE)).toBe(true);
    expect(xml).toBe(
      [
        `<?xml version="1.0" encoding="UTF-8"?>`,
        `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
        ...STATIC_PAGES.map((entry) => renderUrl(BASE, entry)),
        renderUrl(BASE, { path: "/people/abc", lastmod: "2026-03-04" }),
        `</urlset>`,
      ].join(""),
    );
  });

  it.effect("escapes query separators without changing URL encoding", () =>
    Effect.gen(function* () {
      const entries = [{ path: "/people?q=Jane%20Doe&lang=en", lastmod: "2026-03-04" }];
      const loc = `<loc>${BASE}/people?q=Jane%20Doe&amp;lang=en</loc>`;
      expect(renderSitemap(BASE, entries)).toContain(loc);
      const chunks = yield* Stream.runCollect(sitemapStream(BASE, Stream.fromIterable(entries)));
      expect(chunks.join("")).toContain(loc);
    }),
  );

  it("renders an empty urlset for no entries", () => {
    expect(renderSitemap(BASE, [])).toBe(`${URLSET_OPEN}${URLSET_CLOSE}`);
  });
});

describe("sitemapStream / sitemapResponse", () => {
  it.effect("streams the same document, one string per chunk of entries", () =>
    Effect.gen(function* () {
      const entries = [...STATIC_PAGES, { path: "/people/abc", lastmod: "2026-03-04" }];
      const whole = yield* Stream.runCollect(sitemapStream(BASE, Stream.fromIterable(entries)));
      expect(whole).toHaveLength(3);
      expect(whole.join("")).toBe(renderSitemap(BASE, entries));
      const rechunked = yield* Stream.runCollect(
        sitemapStream(BASE, Stream.rechunk(Stream.fromIterable(entries), 1)),
      );
      expect(rechunked).toHaveLength(entries.length + 2);
      expect(rechunked.join("")).toBe(renderSitemap(BASE, entries));
    }),
  );

  it("answers with application/xml, the low-churn cache policy and the cache tag", async () => {
    const response = sitemapResponse(BASE, Stream.fromIterable(STATIC_PAGES), {
      cacheTag: SITEMAP_CACHE_TAG,
    });
    expect(response.headers["content-type"]).toContain("application/xml");
    expect(response.headers["cache-control"]).toBe(LOW_CHURN_CACHE_CONTROL);
    expect(response.headers["cache-tag"]).toBe("sitemap");
    await expect(HttpServerResponse.toWeb(response).text()).resolves.toBe(
      renderSitemap(BASE, STATIC_PAGES),
    );
  });

  it("omits the cache tag when none is given and takes a custom cache-control", () => {
    const response = sitemapResponse(BASE, Stream.empty, { cacheControl: "no-store" });
    expect(response.headers["cache-tag"]).toBeUndefined();
    expect(response.headers["cache-control"]).toBe("no-store");
  });
});

describe("chunkSitemap / renderSitemapIndex", () => {
  it("splits at the protocol cap by default and renders the index", () => {
    expect(SITEMAP_MAX_URLS).toBe(50_000);
    const entries = Array.from({ length: 5 }, (_, i) => ({ path: `/p/${i}` }));
    expect(chunkSitemap(entries, 2).map((chunk) => chunk.length)).toEqual([2, 2, 1]);
    expect(chunkSitemap([])).toEqual([]);
    expect(chunkSitemap(entries)).toHaveLength(1);
    expect(
      renderSitemapIndex(BASE, [
        { path: "/sitemap-1.xml", lastmod: "2026-03-04" },
        { path: "/sitemap-2.xml" },
      ]),
    ).toBe(
      `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${BASE}/sitemap-1.xml</loc><lastmod>2026-03-04</lastmod></sitemap><sitemap><loc>${BASE}/sitemap-2.xml</loc></sitemap></sitemapindex>`,
    );
    expect(renderSitemapIndex(BASE, [{ path: "/sitemap.xml?a=1&b=2" }])).toContain(
      `<loc>${BASE}/sitemap.xml?a=1&amp;b=2</loc>`,
    );
  });

  it("escapes query separators in the sitemap index", () => {
    expect(
      renderSitemapIndex(BASE, [
        { path: "/sitemap.xml?section=docs&page=2", lastmod: "2026-03-04" },
      ]),
    ).toContain(
      `<sitemap><loc>${BASE}/sitemap.xml?section=docs&amp;page=2</loc><lastmod>2026-03-04</lastmod></sitemap>`,
    );
  });
});

describe("escapeXml", () => {
  it("escapes the five reserved characters", () => {
    expect(escapeXml(`a & b < c > "d" 'e'`)).toBe(
      "a &amp; b &lt; c &gt; &quot;d&quot; &apos;e&apos;",
    );
  });
});

describe("paths stay on the canonical origin", () => {
  it.each(["//evil.test/x", "/\\evil.test/x", "///evil.test/x", "https://evil.test/x"])(
    "resolves %s under the base",
    (path) => {
      expect(renderUrl("https://example.com", { path })).toMatch(
        /^<url><loc>https:\/\/example\.com\//,
      );
      expect(renderSitemapIndex("https://example.com", [{ path }])).toContain(
        "<sitemap><loc>https://example.com/",
      );
    },
  );

  it("reads a path without a leading slash from the root", () => {
    expect(renderUrl("https://example.com/blog/", { path: "posts/1" })).toBe(
      "<url><loc>https://example.com/posts/1</loc></url>",
    );
  });
});
