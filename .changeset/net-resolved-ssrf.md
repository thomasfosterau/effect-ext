---
"@thomasfosterau/effect-ext": minor
---

Net: `isBlockedHost` judges a Teredo (`2001::/32`) address by its client IPv4 address. New `HostResolver` service and `checkUrlResolved`, which refuse a name when any address it resolves to is blocked (SEC-SSRF-006), with a new `unresolved` `UnsafeUrl` reason; `NetNode.layerResolver` (new `./NetNode` subpath) resolves through `node:dns`. `Crawl`'s polite client uses the resolved check whenever a `HostResolver` is in context.
