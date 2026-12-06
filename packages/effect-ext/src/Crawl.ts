/**
 * `@thomasfosterau/effect-ext/Crawl` — scalable, ethical automated access
 * for Effect.
 *
 * - `PoliteClient` — any `HttpClient` made polite: identified, robots.txt
 *   enforced, paced per origin, backed off on `429` / `503`, cached and
 *   revalidated, bounded, SSRF-checked on every hop.
 * - `Identity` — the crawler's product token, `User-Agent` and contact.
 * - `Pacing` — per-origin slots behind a shareable `PacingStore`.
 * - `HttpCache` — an RFC 9111 private cache behind an `HttpCacheStore`.
 * - `Directives` — `X-Robots-Tag` and `<meta name="robots">`.
 *
 * Needs the optional peer `@thomasfosterau/effect-parse` (through `Robots`).
 *
 * @since 0.7.0
 */
export * as Directives from "./crawl/directives.ts";
export * as HttpCache from "./crawl/cache.ts";
export * as Identity from "./crawl/identity.ts";
export * as Pacing from "./crawl/pacing.ts";
export * as PoliteClient from "./crawl/client.ts";
