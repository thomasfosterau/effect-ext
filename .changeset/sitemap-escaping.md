---
"@thomasfosterau/effect-ext": patch
---

Sitemap: `sitemapStream` renders each chunk of entries into one string rather than one string per entry (the bytes are unchanged), so Node no longer assembles the response in superlinear time.
