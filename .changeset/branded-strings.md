---
"@thomasfosterau/effect-ext": minor
---

Add branded string types, each with one canonical spelling, a schema that checks it and a schema that decodes to it: `EmailAddress`, `Origin`, `UrlPath`, `EncodedBytes` (`Base64String`, `Base64UrlString`, `HexString`), `PhoneNumber` (E.164), `Locale` (over `Intl.Locale`), `Integrity` (Subresource Integrity), `HeaderName` and `Mime`'s `MediaType`. `Url.HttpUrl` names the `Url` of either HTTP scheme, and `EntityTag` parses and compares `ETag`s as Effect's `Etag`.

**Breaking:** these take a branded type, not `string`. Wrap a literal in `X.make("…")`, and decode anything else with `XFromString` or `parse`.

- `Origin`: `Web` (`isCrossOrigin`, `isCrossOriginRejected`, `crossOriginMutationRejection` and their Fetch forms; `siteBase`'s `fallback` and result; `normalizeSiteBase`'s result), `Robots` (`fetchRobots`, `RobotsCache`), `Crawl` (`Pacing.paced`, `Pacing.pause`, `PacingStore`) and the `base` of `Sitemap`, `RssFeed`, `AtomFeed` and `JsonFeed`. A cache or store you implement over `string` still fits.
- `UrlPath`: every `path`, `homePath` and `feedPath` of `Sitemap`, `RssFeed`, `AtomFeed` and `JsonFeed`. `//host` is refused, where it used to be collapsed to a path.
- `LanguageTag`, which a `Locale` also is: the feeds' `language`, `Dictation` and `Speaker`.
- `MediaType`: `ImageModel`, `VoiceConversionModel`, `DocumentParseModel` and `MultimodalEmbeddingModel`, in what they take, return and accept.
- `Url.HttpUrl`: `Robots`' `RobotsPolicy.sitemapUrl`.

A crawler `Identity`'s `from` is an `Option<EmailAddress>`, so `Identity.make` refuses more malformed mailboxes. `Extension.mimeTypeFor` and the MIME sniffing `match*` functions return a `MediaType`; `mimeTypeFor` gives `None` for a table entry that is not one.

The robots.txt checker now refuses a URL with an opaque origin (`mailto:`, `data:`) as invalid instead of trying to fetch `null/robots.txt`.
