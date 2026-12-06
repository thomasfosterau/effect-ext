---
"@thomasfosterau/effect-ext": minor
---

Add `@thomasfosterau/effect-ext/Crawl`, for scalable and ethical automated access. `PoliteClient.make` (or `PoliteClient.layer` / `layerMemory`) wraps any `HttpClient` so each request is identified (`Identity`), allowed by robots.txt, paced per origin with robots.txt `Crawl-delay`, paused on `429` / `503` and `Retry-After`, cached and revalidated as RFC 9111 describes (`HttpCache`), bounded in time and size, and SSRF-checked on every redirect hop. `Pacing.PacingStore` and `HttpCache.HttpCacheStore` are services with in-memory implementations, so several processes can share a schedule and a cache. `Directives` reads `X-Robots-Tag` and `<meta name="robots">`. `Crawl` needs the optional peer `@thomasfosterau/effect-parse`, as `Robots` does.
