import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";
import { layer } from "../src/crawler.ts";

/** One page of a stub site: a body and its media type, or a status. */
export type Route = { readonly body: string; readonly type: string } | { readonly status: number };

export const html = (body: string): Route => ({ body, type: "text/html; charset=utf-8" });
export const xml = (body: string): Route => ({ body, type: "application/rss+xml" });

/**
 * A stub web: each URL answers with its route, anything else with a 404
 * (robots.txt included, which allows everything). Records what it was sent.
 */
export const web = (routes: Readonly<Record<string, Route>>) => {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      requests.push(request);
      const route = routes[request.url];
      const response =
        route === undefined
          ? new Response("", { status: 404 })
          : "status" in route
            ? new Response("", { status: route.status })
            : new Response(route.body, { headers: { "content-type": route.type } });
      return HttpClientResponse.fromWeb(request, response);
    }),
  );
  return { client, requests };
};

const page = (title: string, date: string, extra = "") =>
  html(`<title>${title}</title>
    <meta property="og:type" content="article">
    <meta property="article:published_time" content="${date}">${extra}`);

/** A newsroom under `https://example.com/newsroom`: a feed, releases, an archive, a robots.txt rule, a `noindex` page and links out of scope. */
export const newsroomSite = () =>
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

/** The URLs a stub web was sent, robots.txt aside. */
export const fetched = (site: ReturnType<typeof web>) =>
  site.requests.map((request) => request.url).filter((url) => !url.endsWith("/robots.txt"));

/** Gives up after this many quarter-second steps (four hours of test time). */
const MAX_STEPS = 4 * 60 * 60 * 4;

/**
 * Runs an example against a stub web, moving the test clock a quarter-second
 * at a time (and letting `Response` body promises settle between steps) so
 * the polite client's pacing passes at its own time.
 */
export const crawl = <A, E, R>(site: ReturnType<typeof web>, effect: Effect.Effect<A, E, R>) =>
  advancing(
    effect.pipe(
      Effect.provide(
        layer({ identity }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, site.client))),
      ),
    ),
  );

/** The identity the stub crawls send. */
export const identity = {
  token: "ExampleBot",
  userAgent: "ExampleBot/1.0 (+https://example.com/bot)",
  from: Option.none(),
};

/** Runs an effect while moving the test clock, as {@link crawl} does. */
export const advancing = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect);
    yield* Effect.repeat(
      Effect.andThen(TestClock.withLive(Effect.sleep("1 millis")), TestClock.adjust("250 millis")),
      { while: () => fiber.pollUnsafe() === undefined, times: MAX_STEPS },
    );
    return yield* Fiber.join(fiber);
  });
