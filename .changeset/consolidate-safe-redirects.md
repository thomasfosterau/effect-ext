---
"@thomasfosterau/effect-ext": minor
---

Complete the shared SSRF-safe redirect policy in `Crawl.PoliteClient`. Page and robots.txt clients now apply the same `Net.withSafeRedirects` options, with new `httpsOnly`, `sensitiveHeaders` and `allowCrossOriginBody` settings alongside `maxRedirects`. Robots redirect refusals keep their typed `UnsafeUrl` / `RedirectRejected` errors instead of making a `TransportError` round-trip, and refused robots.txt chains remain uncached.
