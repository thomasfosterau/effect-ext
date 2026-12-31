---
"@thomasfosterau/effect-ext": minor
---

Add branded string types, each with one canonical spelling, a schema that checks it and a schema that decodes to it: `EmailAddress`, `Origin`, `EncodedBytes` (`Base64String`, `Base64UrlString`, `HexString`), `PhoneNumber` (E.164) and `Mime`'s `MediaType`.

**Breaking:** origins are `Origin`, not `string`, in `Web` (`isCrossOrigin`, `isCrossOriginRejected`, `crossOriginMutationRejection` and their Fetch forms; `siteBase`'s `fallback` and result; `normalizeSiteBase`'s result), `Robots` (`fetchRobots`, `RobotsCache`) and `Crawl` (`Pacing.paced`, `Pacing.pause`, `PacingStore`). Wrap a literal in `Origin.make("https://example.com")`; a cache or store you implement over `string` still fits. A crawler `Identity`'s `from` is an `Option<EmailAddress>`, so `Identity.make` refuses more malformed mailboxes. `Extension.mimeTypeFor` returns a `MediaType`, and `None` for a table entry that is not one.

The robots.txt checker now refuses a URL with an opaque origin (`mailto:`, `data:`) as invalid instead of trying to fetch `null/robots.txt`.
