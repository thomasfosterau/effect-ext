---
"@thomasfosterau/effect-ext": minor
---

`Robots`: follow RFC 9309 more closely, and load each origin's robots.txt once.

- An empty `Disallow:` now ends a group, so `User-agent: Googlebot\nDisallow:\n\nUser-agent: *\nDisallow: /` no longer gives Googlebot the `*` group's rules. `encode` writes a group with no rules as an empty `Disallow:`.
- Every group for the same user agent is combined (rules concatenated, the first crawl delay), instead of only the first being used.
- **Breaking:** a group binds a crawler only when its product token equals the crawler's, case-insensitively. A shorter token is no longer a prefix match: `User-agent: Google` does not bind `googlebot`.
- Paths and rule patterns are compared after RFC 9309 percent-encoding normalisation, so `Disallow: /café` blocks `/caf%C3%A9` and `Disallow: /%7Euser` blocks `/~user`.
- `makeRobotsChecker`: a URL that does not parse is an `allowed: false` decision (`ROBOTS_INVALID_URL_REASON`) rather than a defect; concurrent checks on one origin share a single robots.txt load; parsed bodies are kept in an LRU, sized by the new `parsedCacheSize` option (default `PARSED_ROBOTS_CACHE_SIZE`, 1024).
