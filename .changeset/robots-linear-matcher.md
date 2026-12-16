---
"@thomasfosterau/effect-ext": minor
---

Security fixes in `Robots`, `Crawl` and `Net`:

- `Robots`: rule paths are matched by a linear-time wildcard matcher instead of a `.*` regular expression, so a robots.txt full of `*` can no longer stall the event loop through backtracking. Runs of `*` collapse, each rule is compiled once, and `makeRobotsChecker` parses each fetched body once rather than on every check.
- `Robots.fetchRobots` (and so `Crawl`'s robots.txt fetch) reads at most `maxBytes` (500 KiB by default) of the body and cancels the rest, rather than reading the whole body before truncating it. The cap now counts bytes, not UTF-16 code units.
- `Net.followRedirects` / `fetchFollowingRedirects` rewrite each hop as `fetch` does: a `303`, and a `301` / `302` of a POST, continue as a GET without the body or its content headers, and a hop to another origin drops `Authorization`, `Cookie`, `Proxy-Authorization` and the new `sensitiveHeaders` option's names. A hop that would replay the body to another origin (a `307` / `308`) now fails with `RedirectRejected` reason `"cross-origin-body"` unless `allowCrossOriginBody: true` is passed; `RedirectRejectedReason` gains that member, so an exhaustive match over it needs a new case.
