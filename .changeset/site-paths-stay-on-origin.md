---
"@thomasfosterau/effect-ext": patch
---

`Sitemap`, `RssFeed`, `AtomFeed` and `JsonFeed` keep every entry, home and feed path on the canonical origin: a path starting with `//` (or `/\`) was a network-path reference and resolved to another host, and now resolves under `base` (`//evil.test/x` becomes `https://example.com/evil.test/x`). A path without a leading slash is read from the root. Image and attachment URLs, which may be absolute, are unchanged.
