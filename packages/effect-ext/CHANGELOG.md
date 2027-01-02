# @thomasfosterau/effect-ext

## 0.20.0

### Minor Changes

- [#492](https://github.com/thomasfosterau/effect-ext/pull/492) [`f15c6ae`](https://github.com/thomasfosterau/effect-ext/commit/f15c6aed747fc0e1bc36f873f76d3eca06fe5e78) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `SshServer`: an SSH 2.0 server over any Effect `Socket`, for terminals and commands, with no runtime-specific code. It has not been reviewed for public use yet.

### Patch Changes

- [#485](https://github.com/thomasfosterau/effect-ext/pull/485) [`df9fa53`](https://github.com/thomasfosterau/effect-ext/commit/df9fa53114f080a7d5c80da4f63227d902ab8dde) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Accept `@thomasfosterau/effect-xml` 0.7, 0.8 and 0.9 as the optional peer of `Feed` and `Opml`, as well as 0.6. effect-xml 0.9 needs effect-parse 0.7 or later.

## 0.19.0

### Minor Changes

- [#479](https://github.com/thomasfosterau/effect-ext/pull/479) [`9290869`](https://github.com/thomasfosterau/effect-ext/commit/92908695d408663dd12840663642924fd8609537) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `DocumentParseModel` can return where the text is on a page. Pass `includeLayout: true` and each page has a `layout`: its blocks (paragraphs, tables, headings) with their positions as fractions of the page, and its words with how sure the model is of each. `MistralDocumentParseModel` supports it. A provider that does says so with `returnsLayout` in `accepts`; the others refuse the option.

## 0.18.1

No changes in this release.

## 0.18.0

### Minor Changes

- [#469](https://github.com/thomasfosterau/effect-ext/pull/469) [`4048f55`](https://github.com/thomasfosterau/effect-ext/commit/4048f55a0b712d00ecd1907f3e3d89b5b4cc082d) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add branded string types, each with one canonical spelling, a schema that checks it and a schema that decodes to it: `EmailAddress`, `Origin`, `UrlPath`, `EncodedBytes` (`Base64String`, `Base64UrlString`, `HexString`), `PhoneNumber` (E.164), `Locale` (over `Intl.Locale`), `Integrity` (Subresource Integrity), `HeaderName` and `Mime`'s `MediaType`. `Url.HttpUrl` names the `Url` of either HTTP scheme, and `EntityTag` parses and compares `ETag`s as Effect's `Etag`.
  
  **Breaking:** these take a branded type, not `string`. Wrap a literal in `X.make("…")`, and decode anything else with `XFromString` or `parse`.
  
  - `Origin`: `Web` (`isCrossOrigin`, `isCrossOriginRejected`, `crossOriginMutationRejection` and their Fetch forms; `siteBase`'s `fallback` and result; `normalizeSiteBase`'s result), `Robots` (`fetchRobots`, `RobotsCache`), `Crawl` (`Pacing.paced`, `Pacing.pause`, `PacingStore`) and the `base` of `Sitemap`, `RssFeed`, `AtomFeed` and `JsonFeed`. A cache or store you implement over `string` still fits.
  - `UrlPath`: every `path`, `homePath` and `feedPath` of `Sitemap`, `RssFeed`, `AtomFeed` and `JsonFeed`. `//host` is refused, where it used to be collapsed to a path.
  - `LanguageTag`, which a `Locale` also is: the feeds' `language`, `Dictation` and `Speaker`.
  - `MediaType`: `ImageModel`, `VoiceConversionModel`, `DocumentParseModel` and `MultimodalEmbeddingModel`, in what they take, return and accept.
  - `Url.HttpUrl`: `Robots`' `RobotsPolicy.sitemapUrl`.
  
  A crawler `Identity`'s `from` is an `Option<EmailAddress>`, so `Identity.make` refuses more malformed mailboxes. `Extension.mimeTypeFor` and the MIME sniffing `match*` functions return a `MediaType`; `mimeTypeFor` gives `None` for a table entry that is not one.
  
  The robots.txt checker now refuses a URL with an opaque origin (`mailto:`, `data:`) as invalid instead of trying to fetch `null/robots.txt`.

### Patch Changes

- [#468](https://github.com/thomasfosterau/effect-ext/pull/468) [`230bddf`](https://github.com/thomasfosterau/effect-ext/commit/230bddfb243fa0a9a2acc6a435c54dba47a188da) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Accept `@thomasfosterau/effect-parse` 0.8 to 0.11 as a peer. Behaviour is unchanged.

- [#467](https://github.com/thomasfosterau/effect-ext/pull/467) [`291cf2f`](https://github.com/thomasfosterau/effect-ext/commit/291cf2f324dde2c3a6f1399bb3b9e8e54b49f6bb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.

- [#473](https://github.com/thomasfosterau/effect-ext/pull/473) [`7a70a58`](https://github.com/thomasfosterau/effect-ext/commit/7a70a5849b8df8ad9cf9f4afe06c18a3f1eed602) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Bundlers now drop the parts of the library an app doesn't use. Importing one module from the root entry kept all of it, and all it reached. `dist/` has one file per module, and the calls each makes while loading are marked pure.

## 0.17.0

No changes in this release.

## 0.16.0

### Minor Changes

- [#461](https://github.com/thomasfosterau/effect-ext/pull/461) [`5ff84d8`](https://github.com/thomasfosterau/effect-ext/commit/5ff84d8e1de98a9d7d9d88060742663294d7a8fa) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `/GeoJson`: GeoJSON (RFC 7946) schemas for every geometry, `Feature` and `FeatureCollection`, and the parts they are built from (`Position`, `LinearRing`, `BoundingBox`).

## 0.15.0

### Minor Changes

- [#438](https://github.com/thomasfosterau/effect-ext/pull/438) [`4022306`](https://github.com/thomasfosterau/effect-ext/commit/4022306edd42692fc786874583a587888eeb5a57) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `DocumentParseModel`, for turning a PDF, office document or image into Markdown.
  
  - `DocumentParseModel.parse({ document, pages, includeImages })` gives the document's pages as Markdown. A media type, size, URL, page selection or image request the provider does not support fails with an `AiError` before any request.
  - `MistralDocumentParseModel` implements it over `/v1/ocr`, with page selection and page images. `MistralClient` gains `createOcr`.
  - `WorkersAiDocumentParseModel` implements it over `env.AI.toMarkdown` or Cloudflare's REST API. A document is one page.
  - `CohereDocumentParseModel` implements it over `/v2/parse`, for images. `CohereClient` gains `parse`.

- [#439](https://github.com/thomasfosterau/effect-ext/pull/439) [`e303198`](https://github.com/thomasfosterau/effect-ext/commit/e30319881e54c08e35d5f5638e661755e6a2af62) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Edtf.relates` tells whether one date or period is before, after, overlaps, contains, is during or equals another, certainly (on every reading) or possibly (on some reading). `Edtf.asAt` asks whether a date falls in a period, `Edtf.extent` gives the start and end days they compare, and `Edtf.DateOrPeriod` is the schema of what they take. `Query.fields` gains `relates` and `asAt` over `Edtf` fields, as a new `Relate` node: a backend that matches every `Query.Expr` tag needs a case for it. `QueryParams` reads it as `filter[valid][certainlyContains]=1985-06` and `certainlyContains(valid, '1985-06')`. `Edtf` fields now also work in `Query.FilterFor` and `QueryParams`, which used to reject their values.

- [#436](https://github.com/thomasfosterau/effect-ext/pull/436) [`3687518`](https://github.com/thomasfosterau/effect-ext/commit/3687518576d51163d3e7782f7add14021d8537c9) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The evals toolkit reports tokens and cost, compares runs, and writes CI reports.
  
  - `usage` on every metric, case and suite result totals the tokens of its `LanguageModel` calls by model, in the terminal and JSON reports too. Provide `Usage.Pricing` for a cost. `usage` is a required field of `Result.MetricAggregate`, `CaseResult` and `SuiteResult`: code that builds these by hand adds `Usage.empty`.
  - `Baseline.compare` finds the metrics that improved or regressed since a stored JSON report. The CLI takes `--baseline <file>`, `--tolerance <n>` and `--fail-on-regression`.
  - `Reporter.junit` and `Reporter.githubSummary`, and the CLI's `--reporter junit` and `--reporter github`.

- [#459](https://github.com/thomasfosterau/effect-ext/pull/459) [`3f50577`](https://github.com/thomasfosterau/effect-ext/commit/3f50577e8506dbf349daab6a6e90cb9c2eb0fa0d) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `MergePatch.fromStruct`: the schema of a JSON Merge Patch for the documents a struct describes. An absent member stays absent, `null` decodes to `Option.none()` and a value to `Option.some(value)`; nested structs take patches in turn. `rejectNull: true` refuses `null` for a member the document requires.

- [#437](https://github.com/thomasfosterau/effect-ext/pull/437) [`4e7ed3a`](https://github.com/thomasfosterau/effect-ext/commit/4e7ed3a64749565dabf242d8e3af713c834735e1) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `MultimodalEmbeddingModel`, for embedding text, images and video into one vector space.
  
  - `MultimodalEmbeddingModel.embed({ inputs, inputType })` gives one vector per input. An input is an array of parts made with `text`, `image` and `video`. A media type, file size, pixel count or URL the provider does not take fails with an `AiError` before any request.
  - `VoyageMultimodalEmbeddingModel` implements it over `/v1/multimodalembeddings`, and `VoyageClient` gains `createMultimodalEmbeddings`.
  - `CohereMultimodalEmbeddingModel` implements it over `/v2/embed`, for text and images.
  - `AiProvider.batchByWeight` splits items into batches within a provider's per-request limits.

- [#430](https://github.com/thomasfosterau/effect-ext/pull/430) [`db8ccbc`](https://github.com/thomasfosterau/effect-ext/commit/db8ccbc99d07dab213c1a461bd16274007be155a) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `StructuredField`: parse and serialise Structured Field Values for HTTP (RFC 9651), the Items, Lists and Dictionaries behind `Permissions-Policy`, `Priority`, `Cache-Status` and Client Hints, with a `Schema` for each.

- [#440](https://github.com/thomasfosterau/effect-ext/pull/440) [`6e1e028`](https://github.com/thomasfosterau/effect-ext/commit/6e1e02841da4ac0567d67de434d097a8d85b1e4a) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Wacz` reads and writes WACZ 1.1.1 files, the ZIP of WARC data, index, pages and hashes that `replayweb.page` and the Webrecorder tools use. `Wacz.read` checks every hash and reaches any record by its index entry; `Wacz.write` packs `Warc` records and a list of pages.

### Patch Changes

- [#434](https://github.com/thomasfosterau/effect-ext/pull/434) [`162c2a0`](https://github.com/thomasfosterau/effect-ext/commit/162c2a006a65120158c035ee84585b1e927a98b5) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `ElevenLabsTranscriptionModel.layerRealtime` (and `makeRealtime`) transcribes live audio through `TranscriptionModel.transcribeLive`, over Scribe's realtime WebSocket (`scribe_v3_live` by default, or `scribe_v2_realtime`). It needs a `Socket.WebSocketConstructor` that can send headers, such as `NodeSocket.layerWebSocketConstructor`; the API key is never put in the URL.
  
  `ElevenLabsTranscriptionModel.layer` now defaults to `scribe_v3` instead of `scribe_v1`, which ElevenLabs has deprecated. Pass `modelId: "scribe_v1"` to keep the old model. `Model` also lists `scribe_v2` and `scribe_v2_medical`.
  
  `ElevenLabsClient.Service` gains a `speechToTextRealtime` method, which a hand-written double must now provide.

- [#431](https://github.com/thomasfosterau/effect-ext/pull/431) [`e5fc08b`](https://github.com/thomasfosterau/effect-ext/commit/e5fc08b4f6d434b709fd38c19f7d23ba9dc3b480) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `LinkHeader.parse` takes linear time on a header full of unclosed `<`: a link target can no longer contain `<` (RFC 8288 targets are URI references, which cannot).

## 0.14.1

### Patch Changes

- [#423](https://github.com/thomasfosterau/effect-ext/pull/423) [`3cbce35`](https://github.com/thomasfosterau/effect-ext/commit/3cbce356ae22532dab197b9ff1f9fb3875e25915) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Feed.detect` and `Feed.parse` find the root element in time linear in the body's length. A body of comments or processing instructions with no root element took exponential time: 26 empty comments blocked the thread for seconds. A comment and a processing instruction now end at their first terminator, as XML requires, one DOCTYPE is read, and a `]` inside a literal, comment or instruction of its internal subset no longer ends the subset.

- [#425](https://github.com/thomasfosterau/effect-ext/pull/425) [`080b3ec`](https://github.com/thomasfosterau/effect-ext/commit/080b3ec5dd242631e0b3a90f07d5927f00c0eb97) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Fix parser bugs found by fuzzing:
  
  - `Edtf.parse` refuses a year with an exponent above 15 (`Y-17E777777777`) at once, instead of hanging or throwing while computing it. Such a year is always out of range.
  - `RationalExt.parse` returns `Option.none()` for an exponent beyond ±10,000 instead of hanging or throwing.
  - `RRule.parser` refuses a `COUNT` or `INTERVAL` past `Number.MAX_SAFE_INTEGER`, which was read inexactly and could not be formatted.
  - `MimeType.parse` takes linear time on long runs of white space.

## 0.14.0

### Minor Changes

- [#420](https://github.com/thomasfosterau/effect-ext/pull/420) [`a4edee2`](https://github.com/thomasfosterau/effect-ext/commit/a4edee20dc7c47add1a0c4410195d8526309e46a) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `MergePatch`: apply a JSON Merge Patch (RFC 7396), and find the one between two documents.

## 0.13.0

### Minor Changes

- [#415](https://github.com/thomasfosterau/effect-ext/pull/415) [`5cf1fd7`](https://github.com/thomasfosterau/effect-ext/commit/5cf1fd71669ac59b400e8ede16f759040c9adfa6) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Complete the shared SSRF-safe redirect policy in `Crawl.PoliteClient`. Page and robots.txt clients now apply the same `Net.withSafeRedirects` options, with new `httpsOnly`, `sensitiveHeaders` and `allowCrossOriginBody` settings alongside `maxRedirects`. Robots redirect refusals keep their typed `UnsafeUrl` / `RedirectRejected` errors instead of making a `TransportError` round-trip, and refused robots.txt chains remain uncached.

- [#411](https://github.com/thomasfosterau/effect-ext/pull/411) [`f5026d3`](https://github.com/thomasfosterau/effect-ext/commit/f5026d3c6fbdcf7e4bc725b802e3dea980dc70b9) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `httpsOnly` to `Net.followRedirects` and `Net.withSafeRedirects` to refuse plain-HTTP initial URLs and redirect hops before requesting them. Cross-origin redirects now strip `Signature` and `Signature-Input` alongside other credential headers, and the SSRF block list now covers `192.88.99.0/24`, `3fff::/20`, and `2001:2::/48`.

## 0.12.0

### Minor Changes

- [#393](https://github.com/thomasfosterau/effect-ext/pull/393) [`3d2eb9c`](https://github.com/thomasfosterau/effect-ext/commit/3d2eb9ce90a0c1d4693f3b6ade7b293803e19413) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Write OpenTelemetry GenAI attributes (`gen_ai.provider.name`, `gen_ai.operation.name`, request parameters, response id and finish reasons, token usage) on the provider spans. Mistral and Cohere annotate chat calls, including the final streaming chunk; Cohere and Voyage annotate embeddings and rerank; ElevenLabs annotates text-to-speech, speech-to-text and speech-to-speech. `AiProvider.annotateCurrentSpan` is the shared helper, and does nothing outside a span.

- [#398](https://github.com/thomasfosterau/effect-ext/pull/398) [`7cc3d2a`](https://github.com/thomasfosterau/effect-ext/commit/7cc3d2a564fc4c482622061a4812330bc8d23473) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Align the AI tags with `effect/ai` 4.2: every tag (`RerankerModel`, `ClassifierModel`, `ModerationModel`, `SpeechModel`, `ImageModel`, `VoiceConversionModel`) gains a `TypeId` brand with an `isX` guard, a module-level accessor per operation (`RerankerModel.rerank(...)`), `metadata` on its response, and a `gen_ai.operation.name` attribute on its span. `RerankerModel` documents may be `{ text, id? }`, and each result carries the caller's `id` back. `ClassifierModel.fromDecisionModel(labels)` backs a classifier with an `effect/ai` `DecisionModel`. Cohere's reranker returns its response id as `metadata.cohere.id`.

- [#376](https://github.com/thomasfosterau/effect-ext/pull/376) [`b48f068`](https://github.com/thomasfosterau/effect-ext/commit/b48f068a1ff17ffe3e60c9e2db377046b339ff2f) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Crawl: the polite client holds a global concurrency slot only while a request is in flight, so one origin's crawl delay no longer blocks others, and drops idle per-origin semaphores. The HTTP cache no longer stores `206` responses or serves `Range` requests, stores only responses it can reuse (a validator alone no longer makes a status storable), and its memory store is an LRU bounded by `maxBytes` (`DEFAULT_MEMORY_MAX_BYTES`, 32 MiB) as well as entries. The in-memory robots cache sweeps expired origins, and buffered bodies are no longer copied twice.

- [#394](https://github.com/thomasfosterau/effect-ext/pull/394) [`60903d6`](https://github.com/thomasfosterau/effect-ext/commit/60903d64046c34636857adbe091fd43e44cdbf6c) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Web`: the cross-origin mutation guard takes its rejection as a parameter. `crossOriginMutationRejection(request, expectedOrigin, { reject })` and `crossOriginMutationRejectionWeb(request, expectedOrigin, { reject })` now answer, by default, with an RFC 9457 problem (`CROSS_ORIGIN_PROBLEM`, `application/problem+json`, from Effect's `ProblemDetails`) instead of a JSON:API document with fixed application codes. **Breaking:** a JSON:API app that relied on the old body passes it explicitly: `{ reject: () => jsonApiErrorResponseWeb(CROSS_ORIGIN_REJECTED) }`. The response is still stamped `private, no-store`. `isUnsafeMethod` and `isMutatingMethod` move to their own module; their import path through `Web` is unchanged.

- [#381](https://github.com/thomasfosterau/effect-ext/pull/381) [`c202dec`](https://github.com/thomasfosterau/effect-ext/commit/c202dec468eb616fc486ac5520969babf61231d8) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Edtf`: the Extended Date/Time Format (ISO 8601-2, levels 0 to 2) as values that print back exactly as written, with their inclusive day bounds, a sort order that agrees with equality, `Schema`s from the string, and conversion to and from a date with a Wikibase precision and calendar. It imports only `effect`, so it is on the `.` barrel and needs no optional peer.

- [#401](https://github.com/thomasfosterau/effect-ext/pull/401) [`f763b45`](https://github.com/thomasfosterau/effect-ext/commit/f763b45d41ec1df1d7fda70e6d5cabc6d8c20100) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The Effect line moves in lockstep: every `@effect/*` peer (`@effect/ai-anthropic`, `@effect/ai-cloudflare`, `@effect/platform-browser`, `@effect/platform-node`) now needs `^4.2.0`, the floor `effect` already had. Install the `@effect/*` packages at the same release as `effect`.

- [#403](https://github.com/thomasfosterau/effect-ext/pull/403) [`3e6fa6d`](https://github.com/thomasfosterau/effect-ext/commit/3e6fa6ddb76c7817f3e614786c53fb55cd489b18) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Feed` and `Opml`: readers for RSS 0.9x / 2.0, RSS 1.0, Atom and JSON Feed (one normalised model, format detection, the common extensions, `xml:base` resolution, lenient dates and diagnostics) and for OPML outlines and their subscriptions. Both need the new optional peer `@thomasfosterau/effect-xml` (`^0.6.0`), which reads through effect-parse's `Parser.combinator` (first in 0.5.0), so the `@thomasfosterau/effect-parse` peer floor rises from `^0.4.1` to `^0.5.0`.

- [#380](https://github.com/thomasfosterau/effect-ext/pull/380) [`12384bf`](https://github.com/thomasfosterau/effect-ext/commit/12384bf1bc7a920ac3591827bef6bcd0f9543444) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Net: `isBlockedHost` judges a Teredo (`2001::/32`) address by its client IPv4 address. New `HostResolver` service and `checkUrlResolved`, which refuse a name when any address it resolves to is blocked (SEC-SSRF-006), with a new `unresolved` `UnsafeUrl` reason; `NetNode.layerResolver` (new `./NetNode` subpath) resolves through `node:dns`. `Crawl`'s polite client uses the resolved check whenever a `HostResolver` is in context.

- [#388](https://github.com/thomasfosterau/effect-ext/pull/388) [`a1cb9b4`](https://github.com/thomasfosterau/effect-ext/commit/a1cb9b4b4a1bc109c052b6ac406c955282ee8f4d) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Pool` is renamed `ObjectPool` (`@thomasfosterau/effect-ext/ObjectPool`, and `ObjectPool` on the barrel), so it no longer shares a name with `effect/Pool`, an unrelated pool of scoped resources. The interface `Pool.Pool` is now `ObjectPool.ObjectPool`; nothing else changes. `@thomasfosterau/effect-ext/Pool` and the barrel's `Pool` stay as deprecated aliases for this minor and are removed in 0.12.0.

- [#392](https://github.com/thomasfosterau/effect-ext/pull/392) [`dc17224`](https://github.com/thomasfosterau/effect-ext/commit/dc172244d84b9ffc76e4053e477ca76db2f85cd4) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Parallel`: a value that does not encode or decode with a task's schemas, on the page or in the worker, and a worker with no handler for the task, now fail with `ParallelError` instead of dying, so a stale worker bundle can be caught and retried. `ParallelError` gains a `reason` (`WorkerFailed`, `UnknownTask`, `Encode` or `Decode`, exported as `ParallelErrorReason`), which defaults to `WorkerFailed` when constructed. A custom `Parallel` service's `run` and a `Handler`'s `run` may now fail with `ParallelError`.

### Patch Changes

- [#385](https://github.com/thomasfosterau/effect-ext/pull/385) [`4424fb9`](https://github.com/thomasfosterau/effect-ext/commit/4424fb99cd307d69b145f401309f6200b73b4f1c) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - AsyncAPI references are written and read with `effect/JsonPointer`. `AsyncApi` percent-encodes a channel id in a `$ref` (a space, `%` or `#` in a key now gives a valid URI fragment), and the generator matches a reference to its target however the reference spells it, so a key with `%` round-trips.

- [#397](https://github.com/thomasfosterau/effect-ext/pull/397) [`5bbe3f2`](https://github.com/thomasfosterau/effect-ext/commit/5bbe3f20c6ff63016afc37f2ee492879f5a32b78) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Sitemap`, `RssFeed`, `AtomFeed` and `JsonFeed` keep every entry, home and feed path on the canonical origin: a path starting with `//` (or `/\`) was a network-path reference and resolved to another host, and now resolves under `base` (`//evil.test/x` becomes `https://example.com/evil.test/x`). A path without a leading slash is read from the root. Image and attachment URLs, which may be absolute, are unchanged.

- [#382](https://github.com/thomasfosterau/effect-ext/pull/382) [`3b0e062`](https://github.com/thomasfosterau/effect-ext/commit/3b0e0627ebaaa1305cda6a7eeb8198c6e5579387) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Sitemap: `sitemapStream` renders each chunk of entries into one string rather than one string per entry (the bytes are unchanged), so Node no longer assembles the response in superlinear time.

## 0.11.0

### Minor Changes

- [#389](https://github.com/thomasfosterau/effect-ext/pull/389) [`f8cdfb4`](https://github.com/thomasfosterau/effect-ext/commit/f8cdfb4532019feb832e68842379861eb97d0537) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - A rate-limited provider response now says how long to wait. `AiProvider`'s mapping reads `Retry-After` (seconds or an HTTP date) into `RateLimitError.retryAfter` on a 429, and on a 503 that sends it, and records the provider's `ratelimit-*` / `x-ratelimit-*` headers (and ElevenLabs' concurrency headers) in the error's metadata. `AiProvider` adds `retryAfterFromHeaders` and `ErrorMappers.reasonFromResponse`. The evals runner's default retry schedule waits at least an error's `retryAfter`; a schedule you pass is used unchanged.

- [#384](https://github.com/thomasfosterau/effect-ext/pull/384) [`f35c4d9`](https://github.com/thomasfosterau/effect-ext/commit/f35c4d9697a8898d05c00ea3a5c4afa7c7cbb137) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** the AI model tags now report fields a provider may not supply as `T | undefined`, as `effect/ai`'s own `EmbeddingModel` does, instead of `Option<T>`. This covers `usage.inputTokens` (`RerankerModel`, `ClassifierModel`, `ImageModel`, `ModerationModel`), `usage.inputCharacters` (`SpeechModel`), `usage.durationSeconds` (`VoiceConversionModel`), and a moderation result's `flags` and a moderation response's `modelId`. Both the `ProviderResponse` contracts and the `Schema.Class` response models change. The encoded form is unchanged: an unreported value is still an omitted key.
  
  To migrate, read these fields as plain values: replace `Option.getOrUndefined(response.usage.inputTokens)` with `response.usage.inputTokens`, or wrap the field with `Option.fromUndefinedOr(...)` where you still want an `Option`. A provider built with `make` now returns `undefined` (or the number) in place of `Option.none()` (or `Option.some(n)`).

- [#374](https://github.com/thomasfosterau/effect-ext/pull/374) [`af4059b`](https://github.com/thomasfosterau/effect-ext/commit/af4059befeea60c797645fefbabf4121519793bd) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Robots`: follow RFC 9309 more closely, and load each origin's robots.txt once.
  
  - An empty `Disallow:` now ends a group, so `User-agent: Googlebot\nDisallow:\n\nUser-agent: *\nDisallow: /` no longer gives Googlebot the `*` group's rules. `encode` writes a group with no rules as an empty `Disallow:`.
  - Every group for the same user agent is combined (rules concatenated, the first crawl delay), instead of only the first being used.
  - **Breaking:** a group binds a crawler only when its product token equals the crawler's, case-insensitively. A shorter token is no longer a prefix match: `User-agent: Google` does not bind `googlebot`.
  - Paths and rule patterns are compared after RFC 9309 percent-encoding normalisation, so `Disallow: /café` blocks `/caf%C3%A9` and `Disallow: /%7Euser` blocks `/~user`.
  - `makeRobotsChecker`: a URL that does not parse is an `allowed: false` decision (`ROBOTS_INVALID_URL_REASON`) rather than a defect; concurrent checks on one origin share a single robots.txt load; parsed bodies are kept in an LRU, sized by the new `parsedCacheSize` option (default `PARSED_ROBOTS_CACHE_SIZE`, 1024).

- [#378](https://github.com/thomasfosterau/effect-ext/pull/378) [`7acb694`](https://github.com/thomasfosterau/effect-ext/commit/7acb694e12bdede27250383e3611123de60cf8c9) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `@thomasfosterau/effect-ext/AiProvider`: the `AiError` mapping for an HTTP client's failures (`makeErrorMappers`), `redactHeaders`, `optionalField` and `fileToImageUrl`, shared by the provider packages. Mistral, Cohere, Voyage and ElevenLabs now use it instead of their own copies, so they classify failures identically; `effect-ai-mistral` gains a dependency on `@thomasfosterau/effect-ext`.

- [#375](https://github.com/thomasfosterau/effect-ext/pull/375) [`7a22b8e`](https://github.com/thomasfosterau/effect-ext/commit/7a22b8e4b27dd4347ccc973b9554db0e16084dbd) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `TextAnchor`: schemas for every Web Annotation selector (with `refinedBy`), `describe` to turn a passage of plain text into quote and position selectors, and `anchor` to find it again after edits (position, then exact quote, then a fuzzy match scored on the quote, its context and its old position), failing with a tagged `AnchorError` when the passage is gone. Offsets are Unicode code points, as the specification counts them.

### Patch Changes

- [#346](https://github.com/thomasfosterau/effect-ext/pull/346) [`6342746`](https://github.com/thomasfosterau/effect-ext/commit/6342746b87dfd0ff7a3b5074a482773ae06c8882) Thanks [@feiiiiii5](https://github.com/feiiiiii5)! - Escape sitemap and sitemap index element text so URLs with query separators produce valid XML.

## 0.10.0

### Minor Changes

- [#371](https://github.com/thomasfosterau/effect-ext/pull/371) [`84f360d`](https://github.com/thomasfosterau/effect-ext/commit/84f360d8dabe7fb7fb7bf35b877c55421918b2d3) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Harden the SSRF and CSRF guards.
  
  - `Net.isBlockedHost` now classifies IP literals on their bits with `effect/net`'s `NetAddress` and `IpNetwork` instead of string prefixes, and blocks every literal that is not public unicast: IPv4 and IPv6 multicast, limited broadcast and `240.0.0.0/4`, `192.0.0.0/24`, the documentation and benchmarking ranges, deprecated site-local `fec0::/10`, the deprecated IPv4-compatible `::/96` form, NAT64 local use `64:ff9b:1::/48`, discard-only `100::/64`, and IPv4-mapped, NAT64 and 6to4 literals that carry a blocked IPv4 address. The host is read as the WHATWG URL parser reads it, so `0x7f.1`, `2130706433` and `local%68ost` are judged as the address or name they are, and a host the parser refuses (including a bracketed literal that is not an IPv6 address) is blocked. More hosts are refused; no signature changes.
  - New `Net.withSafeRedirects(options)(client)`: the SSRF-safe redirect policy as `HttpClient` middleware, the one policy `Net.followRedirects` and `Crawl`'s `PoliteClient` now share. `Net.followRedirects` runs on it, so interrupting the effect (a timeout, a cancelled fiber) now aborts the request in flight. The cross-origin credential headers now include `baggage`.
  - `Crawl`'s `PoliteClient` follows redirects with `withSafeRedirects` rather than `HttpClient.followRedirects`: a redirect chain that runs past `maxRedirects`, a 3xx with no or an invalid `Location`, or a `307` / `308` that would replay a body to another origin now fails with `Net.RedirectRejected` (added to `CrawlError`) instead of returning the last 3xx. Handle `RedirectRejected` where you matched on `CrawlError`.
  - `Web.isUnsafeMethod` replaces `isMutatingMethod` (kept as a deprecated alias): every method except `GET`, `HEAD`, `OPTIONS` and `TRACE` is unsafe, compared case-sensitively. The SEC-CSRF-001 guard (`crossOriginMutationRejection`, `crossOriginMutationRejectionWeb`) therefore also checks extension methods (`MKCOL`, `PROPPATCH`, `PURGE`, …), and `Negotiate` negotiates an extension method on `Content-Type` (and `requestForRouter` relabels it) as it does a `POST`, where it used to fall back.

## 0.9.0

### Minor Changes

- [#334](https://github.com/thomasfosterau/effect-ext/pull/334) [`5730ef4`](https://github.com/thomasfosterau/effect-ext/commit/5730ef472f1c2a29875619b569d344e9885e8e72) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Security fixes in `Robots`, `Crawl` and `Net`:
  
  - `Robots`: rule paths are matched by a linear-time wildcard matcher instead of a `.*` regular expression, so a robots.txt full of `*` can no longer stall the event loop through backtracking. Runs of `*` collapse, each rule is compiled once, and `makeRobotsChecker` parses each fetched body once rather than on every check.
  - `Robots.fetchRobots` (and so `Crawl`'s robots.txt fetch) reads at most `maxBytes` (500 KiB by default) of the body and cancels the rest, rather than reading the whole body before truncating it. The cap now counts bytes, not UTF-16 code units.
  - `Net.followRedirects` / `fetchFollowingRedirects` rewrite each hop as `fetch` does: a `303`, and a `301` / `302` of a POST, continue as a GET without the body or its content headers, and a hop to another origin drops `Authorization`, `Cookie`, `Proxy-Authorization` and the new `sensitiveHeaders` option's names. A hop that would replay the body to another origin (a `307` / `308`) now fails with `RedirectRejected` reason `"cross-origin-body"` unless `allowCrossOriginBody: true` is passed; `RedirectRejectedReason` gains that member, so an exhaustive match over it needs a new case.

## 0.8.1

### Patch Changes

- [#285](https://github.com/thomasfosterau/effect-ext/pull/285) [`288b4a7`](https://github.com/thomasfosterau/effect-ext/commit/288b4a76510f2712eb7f2a302040f3466af50e02) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The `@thomasfosterau/effect-parse` peer range admits 0.7 (`^0.4.1 || ^0.5.0 || ^0.6.0 || ^0.7.0`), so an app on effect-parse 0.7 no longer has an unmet peer.

## 0.8.0

### Minor Changes

- [#282](https://github.com/thomasfosterau/effect-ext/pull/282) [`7b64659`](https://github.com/thomasfosterau/effect-ext/commit/7b64659197145ab5754673b86fe6669279ee14f6) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Recyclable`, a trait for objects that reset themselves for reuse, and `Pool`, pools of reusable objects that a reset frees all at once: `take`, an O(1) `reset`, `makeScoped`, `resetOnClose` / `resetAfter` to reset with a `Scope` or around an effect, and `checked` pools whose `isCurrent` / `checkUnsafe` catch an instance kept past a reset.

## 0.7.0

### Minor Changes

- [#275](https://github.com/thomasfosterau/effect-ext/pull/275) [`f38568f`](https://github.com/thomasfosterau/effect-ext/commit/f38568f26f83e34258408709ba496bf0ff89041e) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `@thomasfosterau/effect-ext/Crawl`, for scalable and ethical automated access. `PoliteClient.make` (or `PoliteClient.layer` / `layerMemory`) wraps any `HttpClient` so each request is identified (`Identity`), allowed by robots.txt, paced per origin with robots.txt `Crawl-delay`, paused on `429` / `503` and `Retry-After`, cached and revalidated as RFC 9111 describes (`HttpCache`), bounded in time and size, and SSRF-checked on every redirect hop. `Pacing.PacingStore` and `HttpCache.HttpCacheStore` are services with in-memory implementations, so several processes can share a schedule and a cache. `Directives` reads `X-Robots-Tag` and `<meta name="robots">`. `Crawl` needs the optional peer `@thomasfosterau/effect-parse`, as `Robots` does.

## 0.6.0

### Minor Changes

- [#270](https://github.com/thomasfosterau/effect-ext/pull/270) [`7ee3ebd`](https://github.com/thomasfosterau/effect-ext/commit/7ee3ebd4f6e314186ebc8004a5a2f131386e428a) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Kernel`, `ComputeBackend` and `ComputeConformance`: array kernels (maps, broadcast binary operations, reductions, scans, histograms and Philox fills) described as data, a `ComputeBackend` reference that runs them on arrays resident on a device and defaults to the CPU, and the conformance suite a GPU backend runs against the CPU.

- [#271](https://github.com/thomasfosterau/effect-ext/pull/271) [`b493643`](https://github.com/thomasfosterau/effect-ext/commit/b4936432d68ffe557e8a95d549711a041e84c3dd) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `DataFrameWindow` (rolling, expanding and exponentially weighted windows, ranks and shifts, optionally within groups), `DataFrameStack` (`melt`, `stack`, `unstack`), `LazyFrame` (lazy queries with filter and projection push-down), `DataFrameCsv` (streaming CSV checked against a `Schema` per column) and `DataFrameArrow` (Arrow IPC stream and file), all experimental.

- [#271](https://github.com/thomasfosterau/effect-ext/pull/271) [`65eb9f8`](https://github.com/thomasfosterau/effect-ext/commit/65eb9f8aed0e8e12d7a5fc6e0203cae21fbe769e) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Column` and `DataFrame`, an experimental columnar table: typed-array and dictionary-encoded categorical columns with Arrow validity bitmaps and a `Schema` per column and row; filter, `sortBy`, split-apply-combine `groupBy`, hash `join`, `crossing` (post-stratification cells) and `pivot`, matching pandas (and Polars, for joins) on fixtures, nulls included.

- [#269](https://github.com/thomasfosterau/effect-ext/pull/269) [`cd0a0c9`](https://github.com/thomasfosterau/effect-ext/commit/cd0a0c9bbc35a09f9d5cf0ec7d9ad93212a8ce56) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Layout` describes WGSL buffers: `vector` and `matrix` lay out `vec2f` … `mat4x4f` as WGSL does (a struct field may sit in a `vec3`'s padding, as `extent` reports), and `wgslIssues` lists what stops a layout describing a storage or uniform buffer.

- [#267](https://github.com/thomasfosterau/effect-ext/pull/267) [`32b3f97`](https://github.com/thomasfosterau/effect-ext/commit/32b3f97f592c8ff82ea6eb9bc60db5ccd9ec4b86) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `DType`, `NdArray` and `Ufunc`: n-dimensional arrays over `Allocator` memory with NumPy's type promotion, zero-copy slicing, transposes, reshapes and broadcasts, `take`, `where`, `argsort`, element-wise arithmetic, comparisons and float functions with broadcasting, and pairwise reductions over the whole array or one axis.

- [#268](https://github.com/thomasfosterau/effect-ext/pull/268) [`67bdc78`](https://github.com/thomasfosterau/effect-ext/commit/67bdc781d53b708209034eb5441562a452a5d364) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Parallel`, a worker pool on `effect/workers` and `effect/rpc` that splits `[0, n)` into chunks, each writing its own slice of arrays the workers share. Arrays from `Parallel.alloc` are in shared memory where it is available and are copied per chunk elsewhere, through the same API; `Parallel.layerInline` runs the same handlers in-thread for runtimes without threads.

## 0.5.0

### Minor Changes

- [#257](https://github.com/thomasfosterau/effect-ext/pull/257) [`fc5d945`](https://github.com/thomasfosterau/effect-ext/commit/fc5d945237f10a0716c48b7b6a97bb555084e404) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `AsyncApi` and `SocketApi`. `AsyncApi.fromRpcGroup` describes an Effect `RpcGroup` and its JSON wire protocol as an AsyncAPI 3 document, and `AsyncApi.fromSocketApi` describes `SocketApi` contracts: typed client and server messages for a socket endpoint, with `SocketApi.client` and `SocketApi.server` giving each side a schema-checked connection over an Effect `Socket`.

- [#255](https://github.com/thomasfosterau/effect-ext/pull/255) [`397a00e`](https://github.com/thomasfosterau/effect-ext/commit/397a00e6c4ece2d8ff30dfc0edb2449ebc76ebcd) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Dataflow`: incremental queries in the style of Differential Dataflow, built on `Query`. Collections change by `[record, diff]` updates; `map`, `filter`, `flatMap`, `concat`, `negate`, `where` (a `Query` filter), `query` (a whole `Query`, its sort and window maintained), `distinct`, `reduce`, `count`, `sum`, `join`, `semijoin`, `antijoin` and `iterate` (fixed points, nested loops included) build a graph, and `Dataflow.make` / `Dataflow.step` run it, each step returning only the changes to its outputs. `Dataflow.stream` runs one over a `Stream` of change batches.

- [#254](https://github.com/thomasfosterau/effect-ext/pull/254) [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Require Effect 4.2: every package's `effect` peer is now `^4.2.0`. The `effect-evals` CLI builds on 4.2's `PathFilter`-based `FileSystem.glob`, and the cookie-store test double reads 4.2's array-valued `Cookies.cookies`.

- [#243](https://github.com/thomasfosterau/effect-ext/pull/243) [`38a568d`](https://github.com/thomasfosterau/effect-ext/commit/38a568debd5c5388d22a6f2b154e08d2a8d9e9fe) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Breaking: the `effect` peer floor rises from `^4.0.0` to `^4.0.5`. `Har` and `Warc` redact recorded query parameters through Effect's own `UrlParams.CurrentRedactedNames`, which first shipped in effect 4.0.5. To migrate, upgrade `effect` to 4.0.5 or later; to change which query parameters a recording redacts, provide `UrlParams.CurrentRedactedNames`.

- [#238](https://github.com/thomasfosterau/effect-ext/pull/238) [`6f3812e`](https://github.com/thomasfosterau/effect-ext/commit/6f3812e4832fda75a366d0d827fbf34fc4595489) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Har`: HTTP Archive (HAR 1.2) documents. The schemas read a browser's export (`parse`, failing `HarError`) and `stringify` writes one. `recordClient` wraps an `HttpClient` and `recordServer` is server middleware, both recording each exchange into a `Recorder`, with headers in `Headers.CurrentRedactedNames` and query parameters in `UrlParams.CurrentRedactedNames` written as `"<redacted>"`. `replayClient` answers requests from a document by method and URL.

- [#254](https://github.com/thomasfosterau/effect-ext/pull/254) [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `LinkHeader.fromHeadersLink` and `LinkHeader.toHeadersLink` convert between this module's typed `Link` and Effect 4.2's `Headers.Link` (what `Headers.parseLink`, `Headers.formatLink` and `HttpClientResponse.links` use).

- [#233](https://github.com/thomasfosterau/effect-ext/pull/233) [`c990546`](https://github.com/thomasfosterau/effect-ext/commit/c9905461377966b77322fd36af58d4317d995c3f) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Query`: LINQ-style queries as data. `Query.fields<A>()` builds typed filters and sort keys, `Query.run` evaluates a query over any iterable, and `Query.FilterFor` / `Query.SortFor` derive wire codecs from a `Schema.Struct` and `Query.QueryFor` covers a whole query, so a query can be stored or sent and run in memory or by a backend. Add `QueryParams`: read and write `Query`s as URL query strings through a pluggable `Dialect`, with JSON:API-style `brackets` and an `odata` subset built in.

- [#236](https://github.com/thomasfosterau/effect-ext/pull/236) [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Brand every `Schema` error and value class (`Schema.TaggedError<Self, { readonly brand: unique symbol }>`, and the same on effect-ext's AI response classes such as `ClassifyResponse`, `RerankResponse` and `SpeechResponse`). A structurally identical object no longer type-checks where one of these classes is expected: construct it with `new` instead.

- [#236](https://github.com/thomasfosterau/effect-ext/pull/236) [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Observability`'s `logStructured`, `logEvent`, `logWarningEvent` and `logErrorEvent` take `LogFields` (new, a record of `Schema.Json` values) instead of `Record<string, unknown>`. Render a failure with `describeError` before logging it, and leave an absent field out rather than passing `undefined`.

- [#252](https://github.com/thomasfosterau/effect-ext/pull/252) [`f7ff718`](https://github.com/thomasfosterau/effect-ext/commit/f7ff718c15df6fbca782df5e482b83be5e1ba7e9) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Query` filters can cross relationships and reach nested fields. A new `Exists` node matches when a related record matches its nested filter (`Query.exists`, or `fields<A>().exists` for embedded records), and `Compare`, `In`, `Text` and `Present` take dotted field paths (`address.city`), typed by `fields<A>()`. `Query.run` and `Query.toPredicate` take a `resolve` option to find related records (`Query.embedded` by default); `FilterFor` and `QueryFor` take the `relationships` an `Exists` may name. `QueryParams` decodes and encodes both in each dialect: brackets spell a relationship as a path segment (`filter[notes.text][contains]=cat`), OData as `notes/any(x: contains(x/text, 'cat'))` (and reads `all`), and `Options.relationships` declares them. A struct field whose name contains `.` can no longer be filtered on.

- [#259](https://github.com/thomasfosterau/effect-ext/pull/259) [`e16823f`](https://github.com/thomasfosterau/effect-ext/commit/e16823f3bd3df737d98180dfdaf0d9d7b4b41fce) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - New `Random` module: seeded generators for simulation and statistics. `philox` (Philox4x32-10, counter-based, matching the Random123 known-answer vectors) and `pcg32` (matching the reference `pcg32_srandom_r`) take a numeric or string seed and a named `stream`; every generator has `nextU32`, `nextDouble` (53 bits), `nextBelow` (unbiased, Lemire), bulk `fillU32` / `fillDouble` into typed arrays, `split(name)` for independent child streams and `clone`. `keyedPhilox` and `keyedMix` are stateless draws from up to three integer keys. `mulberry32` and `mix` keep two widely copied small generators bit-for-bit, so data seeded with them stays reproducible. `toEffectRandom` and `withGenerator` run Effect's own `Random` service from any generator.

- [#254](https://github.com/thomasfosterau/effect-ext/pull/254) [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Ratio` is replaced by Effect's own `Rational`. The new `RationalExt` module adds only what `Rational` lacks, over Effect's values: `floor`, `ceil`, `trunc`, `round`, `fract`, `recip`, `mediant`, `limitDenominator`, `approximate`, `parse` (fractions and decimals with exponents), `toFixed`, and `Field`, the `Num` instance for generic code (`Num.sum(RationalExt.Field)`, `Range.rangeInclusive(RationalExt.Field)`).
  
  Migration: `Ratio.make(n, d)` → `Rational.makeUnsafe(BigInt(n), BigInt(d))`; `add` / `sub` / `mul` / `div` → `Rational.sum` / `subtract` / `multiply` / `divide` (`Option`, not `Result`); `numer` / `denom` → `numerator` / `denominator`; `Ratio.toString` → `Rational.format` (always `n/d`); `Ratio.schema` / `schemaFromString` → `Schema.Rational` / `Schema.RationalFromString`; `Ratio.Field` → `RationalExt.Field`.

- [#237](https://github.com/thomasfosterau/effect-ext/pull/237) [`115b582`](https://github.com/thomasfosterau/effect-ext/commit/115b58281c8dd5722513e6aad7ff87147df57720) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Speaker` and `Dictation` to effect-ext: provider-neutral services for speech said out loud on the device (`say`) and live speech to text (`listen`, a stream of `Transcript` readings), each built with `make` and failing only with `AiError`.
  
  effect-platform-browser now depends on effect-ext and adds two modules. `AudioOutput` plays audio bytes through an `<audio>` element, finishing when the clip ends; `Browser.layer` includes it, and `BrowserTesting` adds `TestAudioOutput`. `LiveSpeech` provides `Speaker` and `Dictation` as layers over the browser: `speakerFromSynthesis` (the browser's own voices), `speakerFromModel` (any `SpeechModel`, played through `AudioOutput`) and `dictationFromRecognition` (the browser's own recogniser), mapping each browser failure onto an `AiError` reason.

- [#246](https://github.com/thomasfosterau/effect-ext/pull/246) [`9298de4`](https://github.com/thomasfosterau/effect-ext/commit/9298de4afa4a67bd1df7a31118a71f6cf69c785b) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Breaking: misuse of the binary-data and numeric modules now throws, or dies with, a tagged error instead of a bare `RangeError` / `TypeError`.
  
  - The new `Panic` module defines `IndexOutOfBoundsError`, `CapacityError`, `CharBoundaryError` and `InvalidArgumentError` (all `Schema.TaggedError`s), plus `isPanic`.
  - `Vec`, `StructOfArrays`, `Str`, `StringBuf`, `Layout` and `BufferStruct` use them: an out-of-range `getUnsafe`, a `pushUnsafe` into a full container, a `splitOff` off a character boundary, a reserved field name and so on.
  - `Clamped`, `Complex`, `FixedInt`, `Integer`, `Ratio`, `Range` and `Num` throw `ArithmeticError.DomainError` for an argument they cannot accept (a zero step, a fractional exponent, an invalid bit width).
  
  Migration: code that catches these with `instanceof RangeError` or `instanceof TypeError`, or that reads `.message`, should match the new class or its `_tag` instead (`Cause.findDefect` reads one from an `Effect` form's defect). Messages keep the same wording, except a full `pushUnsafe`, which now reads `"<type>: length <n> out of bounds (capacity <cap>)"`.

- [#254](https://github.com/thomasfosterau/effect-ext/pull/254) [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Speech-to-text is now Effect's own `TranscriptionModel` from `effect/ai` (new in Effect 4.2); effect-ext's `TranscriptionModel` module and subpath are removed.
  
  - `ElevenLabsTranscriptionModel.layer` provides `effect/ai`'s `TranscriptionModel`. Call `TranscriptionModel.transcribe({ audio: { mediaType, data } })`, where `data` is bytes, base64 text or a `URL` (sent to Scribe as `cloud_storage_url`). A stream of chunks is no longer accepted: collect it first. Segment offsets and the duration are `Duration`s, absent values are `undefined` rather than `Option`, and `usage.durationSeconds` is `usage.audioDuration`. `transcribeLive` fails with `InvalidUserInputError`, since Scribe has no live endpoint.
  - `Dictation.listen` streams `effect/ai` `TranscriptionModel.SegmentUpdate`s (`{ _tag: "SegmentUpdate", id, text, final }`, `id` the phrase's index as a string) instead of `Dictation.Transcript`, which is removed. Providers still supply `{ index, text, isFinal }` readings, so `LiveSpeech.dictationFromRecognition` is unchanged apart from what it emits.

- [#239](https://github.com/thomasfosterau/effect-ext/pull/239) [`4092266`](https://github.com/thomasfosterau/effect-ext/commit/4092266f70bcd05ed613f823a9d02437e8ee3ae5) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Warc`: Web ARChive (WARC 1.0 / 1.1) files. `parse` and the streaming `decodeStream` read records strictly (failing `WarcError` with a byte offset), `encode` / `encodeAll` write them, and `makeRecord` and `warcinfo` build them. `recordClient` and `recordServer` record each exchange into a `Recorder` as a response and a request record, redacted as `Har` redacts.

### Patch Changes

- [#244](https://github.com/thomasfosterau/effect-ext/pull/244) [`c874466`](https://github.com/thomasfosterau/effect-ext/commit/c874466831d09a9a00fbe8a41b006ebc8b2dd723) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Evals: `jsonValidity` parses through `Schema.fromJsonString`, so the `reason` for unparseable output is now the schema error's message. `Cache.hashKey` hex-encodes with `effect/encoding`'s `Hex` (keys are unchanged). The `effect-evals` CLI discovers eval files through `FileSystem.glob` instead of Node's `fs.promises.glob`; as before, `node_modules` and `.git` are skipped, and so are other dot-directories.

## 0.4.0

### Minor Changes

- [#172](https://github.com/thomasfosterau/effect-ext/pull/172) [`c36ba2b`](https://github.com/thomasfosterau/effect-ext/commit/c36ba2b2eb3ff3163513af7fdb1a70f7246ab048) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Breaking: the `Browser` and `BrowserTesting` subpaths and the `Browser` barrel namespace are removed, and `@effect/platform-browser` is no longer a peer. They now live in `@thomasfosterau/effect-platform-browser`: each service is its own subpath there (`Locks`, `Navigator`, `PageVisibility`, …), `Browser.layer` provides them all, and `BrowserTesting` holds the doubles. Their `Context` keys moved too, from `@thomasfosterau/effect-ext/Browser/<Service>` to `@thomasfosterau/effect-platform-browser/<Service>`.

- [#165](https://github.com/thomasfosterau/effect-ext/pull/165) [`a0537be`](https://github.com/thomasfosterau/effect-ext/commit/a0537bebd53a8c2c742625f0b176c52a40737344) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Breaking: the `ServiceWorker` subpath and barrel namespace are removed. They now live in `@thomasfosterau/effect-platform-service-worker`, split into `Caches`, `Fetch`, `Events` and `Notifications`; change the import to the module each name moved to. `fetchRequest` and the strategies fail with that package's `Fetch.FetchFailed` (same `_tag` and fields as `Net.FetchFailed`).

- [#194](https://github.com/thomasfosterau/effect-ext/pull/194) [`402f2ef`](https://github.com/thomasfosterau/effect-ext/commit/402f2ef4fc539c5ed9ad8b78bdbc8db97767759e) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Rename the growable UTF-8 string module from `String` to `StringBuf`, so importing it no longer shadows the global `String`. `Str` is unchanged.
  
  Migration: `import { String } from "@thomasfosterau/effect-ext"` becomes `import { StringBuf } from "@thomasfosterau/effect-ext"`, the `./String` subpath becomes `./StringBuf`, the `String` type becomes `StringBuf.StringBuf`, and `String.isString` becomes `StringBuf.isStringBuf`. The type id (`~effect-ext/StringBuf`) and the `toJSON` `_id` (`"StringBuf"`) change to match.

- [#196](https://github.com/thomasfosterau/effect-ext/pull/196) [`2d4860f`](https://github.com/thomasfosterau/effect-ext/commit/2d4860fc8e1e2db9ba7ff47277134117a2168297) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds synchronous appends to `Vec` and `StructOfArrays`, so a hot loop can fill them without running an `Effect` per element: `pushResult` and `reserveResult` (allocation failure as a `Result`), `pushUnsafe` (into reserved capacity), and `setLenUnsafe` with `Vec.spareCapacity` / `Vec.spareBytes` / `StructOfArrays.spareColumn` for bulk fills of the memory past the length, as Rust's `spare_capacity_mut` and `set_len`. Reading a whole struct record (a struct `Layout`'s `read`, `Vec.get` of a struct, `StructOfArrays.get` / `getUnsafe`) is about a quarter faster.

### Patch Changes

- [#195](https://github.com/thomasfosterau/effect-ext/pull/195) [`8f37e97`](https://github.com/thomasfosterau/effect-ext/commit/8f37e97a6f7f3b403ed8453b05208f7c9328cabc) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Str`: equality, `Str.Order` and `Equal.equals` compare bytes in an indexed loop rather than a callback per byte (about 3× faster for 12 bytes, 5× for 64), and `toString` on a `Str` or `StringBuf` of up to 12 ASCII bytes builds the string without `TextDecoder`; `String(str)` no longer goes through the ordinary `valueOf`-then-`toString` conversion. Results are unchanged for every input.

## 0.3.2

### Patch Changes

- [#143](https://github.com/thomasfosterau/effect-ext/pull/143) [`6f13842`](https://github.com/thomasfosterau/effect-ext/commit/6f13842554e778bf908a3af35c84cfdc7d0f7607) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Doc comments no longer reference issues or history.

## 0.3.1

### Patch Changes

- [#130](https://github.com/thomasfosterau/effect-ext/pull/130) [`e2a2866`](https://github.com/thomasfosterau/effect-ext/commit/e2a2866cc209a814b35198f5186da3ac7c7a7c24) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Widen the optional `@thomasfosterau/effect-parse` peer, used by `Robots` and the time modules, from `^0.4.1 || ^0.5.0` to `^0.4.1 || ^0.5.0 || ^0.6.0`, so an app on effect-parse 0.6 no longer gets an unmet-peer warning. effect-parse 0.6's breaking changes do not reach what these modules use. Every repetition in their grammars consumes input; they don't serialise a `ParseError`'s `input`; and they don't use `ParserStream`. The robots and time suites pass on 0.6.0.

## 0.3.0

### Minor Changes

- [#126](https://github.com/thomasfosterau/effect-ext/pull/126) [`9210f78`](https://github.com/thomasfosterau/effect-ext/commit/9210f7825de4a0582f0404313e54b64c5a0da5f2) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Clamped.Options.name` is `readonly name?: string`, not `string | undefined`, following the package's options-member rule ([#17](https://github.com/thomasfosterau/effect-ext/issues/17)). A caller holding `undefined` omits the key: spread `OptionalKey.optionalKey("name", name)`.

- [#94](https://github.com/thomasfosterau/effect-ext/pull/94) [`0aae924`](https://github.com/thomasfosterau/effect-ext/commit/0aae924ff2e1fce4845e95088adbdbe42a81ebe1) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Negotiate` is now media-type-agnostic, and effect-ext drops its optional peer `@thomasfosterau/effect-jsonapi`. **Breaking.**
  
  `NegotiationOptions` is now `{ accept, contentType? }`, lists of `Representation`s (`{ mediaType, servesPath?, acceptsParameters? }`) in priority order, replacing `isApiPath`, `isMarkdownPath` and `extensions`. `Negotiation` is now a `Data.TaggedEnum` (`Selected`, `Fallback`, `NotAcceptable`, `UnsupportedMediaType`, with the `Negotiation` constructors, `$is` and `$match`) replacing the `{ representation, dispatch, markdown, error }` object. `NOT_ACCEPTABLE`, `UNSUPPORTED_MEDIA_TYPE` and the old `Representation` string union are removed; `Negotiate` is also now on the `.` barrel.
  
  Migration: build a `markdown` representation (`{ mediaType: MARKDOWN_MEDIA_TYPE, servesPath: makeMarkdownPathMatcher(segments) }`) and a JSON:API one (`servesPath: makeApiPathMatcher(...)`, `acceptsParameters` for the `ext` / `profile` rule), pass `accept: [markdown, jsonApi]` and `contentType: [jsonApi]`, and switch on `verdict._tag` instead of `dispatch` / `markdown` / `error`. The JSON:API rules and its 406 / 415 error documents now come from effect-jsonapi, built on this module.

- [#100](https://github.com/thomasfosterau/effect-ext/pull/100) [`d3a6bac`](https://github.com/thomasfosterau/effect-ext/commit/d3a6bac4bc36d7f895b605efcaaf1da1487fc92e) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The AI abstractions and the evals toolkit now spell absence the way the rest of the package does ([#17](https://github.com/thomasfosterau/effect-ext/issues/17)): an optional setting in an options object is `x?: T`, and a value that may be absent in a result is an `Option`. This is breaking on 0.x.
  
  **Options objects: `x?: T | undefined` is now `x?: T`.** A caller holding `undefined` omits the key (or spreads, or uses `Struct.pick`). Affected: `RerankOptions` / `RerankerModel.ProviderOptions` (`topN`), `ClassifyOptions` / `ClassifierModel.ProviderOptions` (`labels`, `multiLabel`, `examples`; `ProviderOptions.multiLabel` stays a required `boolean`), `SpeechOptions`, `ImageOptions`, `TranscriptionOptions`, `VoiceConversionOptions` and each `ProviderOptions` (`voice`, `format`, `sampleRate`, `size`, `count`, `mediaType`, `language`), the evals' `RetrievalGolden.name`, `RetrievalSuite.metrics`, `Ranking.MetricsAtKOptions` (`metrics`, `thresholds`), `Cache.CacheKeyInput.judgeModelId`, `GEvalTemplateParams` and `GEval.judge`'s params (`criteria`, `evaluationSteps`, `rubric`). A `ProviderOptions` now has a key only when the caller supplied it, so a provider that destructures is unaffected.
  
  **Results and provider responses: `T | undefined` is now `Option.Option<T>`, required.**
  
  - `*Usage.inputTokens` (Reranker, Classifier, Image, Moderation), `SpeechUsage.inputCharacters`, `TranscriptionUsage.durationSeconds` and `VoiceConversionUsage.durationSeconds` are `Option<number>`; in a `Schema.Class` model the encoded form is an omitted key (`Schema.OptionFromOptionalKey`), not `undefined`.
  - `TranscriptionResponse.segments` and `.language` are `Option`. `ModerationResult.flags` and `ModerationResponse.modelId` are `Option` (were `Schema.optional`).
  - Every `ProviderResponse` mirrors this: `usage.*` is an `Option`, `TranscriptionModel`'s `segments` / `language` and `ModerationModel`'s `flags` / `modelId` are required `Option`s. A provider that built `{ usage: { inputTokens: n } }` now builds `{ usage: { inputTokens: Option.fromUndefinedOr(n) } }`.
  - Evals: `Result.MetricAggregate.summary` is `Option<Summary>` and `Result.formatSpread` takes an `Option<Summary>`; `ExtractThenClassify.Verdict.reason` is `Option<string>`. The JSON reports are unchanged (`summary` is still the object or `null`; verdicts in `Score.metadata` still omit `reason` when there is none): use the new `Result.summaryReplacer` when stringifying a `SuiteResult` yourself, and `ExtractThenClassify.verdictMetadata` for the metadata form.
  - `GEvalCase`, `GEvalConversationalCase` (now a type alias) and `RagCase` are `Pick`s of the `Golden` / `EvalCase` decoded types instead of hand-written `?: T | undefined` members, so they still accept a decoded case.
  
  The provider packages' published code changed only to build the new `ProviderResponse` shapes; their own APIs are unchanged.
  
  `evals/Cache.hashKey` now canonicalises a golden to `Schema.Json` before hashing. The JSON it hashes is the same as before for every value `JSON.stringify` could already encode, so existing cache keys keep their digests (a pinned-digest test checks this). One key changes: a golden holding a `bigint` used to make `hashKey` die, because `JSON.stringify` throws on one; it is now keyed as `{ "__bigint": "<digits>" }`.

- [#119](https://github.com/thomasfosterau/effect-ext/pull/119) [`87e9258`](https://github.com/thomasfosterau/effect-ext/commit/87e92588099c642f9d7805b2923dcec9b7330c96) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Browser` / `BrowserTesting`: absence is an `Option`, optional members are `?: T` ([#17](https://github.com/thomasfosterau/effect-ext/issues/17)). Breaking:
  
  - Every `make` that took `X | undefined` now takes an optional parameter, `make(x?: X)`: `PageVisibility.make`, `MediaQuery.make`, `WakeLock.make`, `Broadcast.make`, `ScreenOrientation.make`, `Battery.make`, `Fullscreen.make`, `IdleDetection.make`, `Locks.make`. Before: `WakeLock.make(undefined)`; after: `WakeLock.make()` (passing `undefined` still compiles).
  - `Navigator.make` / `NavigatorEnvironment`: `navigator` and `events` are optional members (`navigator?: NavigatorLike`, `events?: Stream.EventListener`) instead of required `T | undefined`. Before: `make({ navigator, events: undefined })`; after: `make({ navigator })`.
  - `Notifications.make` / `NotificationsEnvironment`: `Notification?` and `userActivation?` are optional members. Before: `make({ Notification: undefined })`; after: `make({})`.
  - `LockOptions`, `LockManagerRequestOptions`, `LockManagerLike.query`'s result, `LockInfoLike`, `StorageManagerLike.estimate`'s result, `NavigatorLike` (except `userActivation`) and `DocumentFullscreenLike.fullscreenEnabled`: `?: T | undefined` is now `?: T`. An object built by hand with an explicit `undefined` member no longer type-checks under `exactOptionalPropertyTypes`: omit the key.
  - `LockManagerLike.request`'s callback returns `Promise<void>` rather than `Promise<void> | undefined`; a callback that declined the lock returns `Promise.resolve()`.
  - `TestNotifications.Shown.options` is `Option.Option<NotificationOptions>` (was `NotificationOptions | undefined`). Before: `shown[0].options`; after: `Option.getOrUndefined(shown[0].options)`.
  - `TestScreenOrientation.Control.setRefusal` takes an optional parameter (`setRefusal(refusal?)`); before `setRefusal(undefined)`, after `setRefusal()`.
  - Every `BrowserTesting` `Options` interface (`TestBattery`, `TestFullscreen`, `TestGeolocation.Fix`, `TestIdleDetection`, `TestNavigator`, `TestNotifications`, `TestScreenOrientation`, `TestWakeLock`) and `TestNavigator.ConnectionInit`: `?: T | undefined` is now `?: T`.
  
  Left as the platform spells them: `NetworkInformationLike`'s members and `NavigatorLike.userActivation` (`?: T | undefined`, they read `undefined` live), the `Lock | null` callback argument, `DocumentFullscreenLike.fullscreenElement`, `IdleDetectorInstanceLike.userState` / `screenState` and `NavigatorLike.sendBeacon`'s `data`.

- [#118](https://github.com/thomasfosterau/effect-ext/pull/118) [`0f60093`](https://github.com/thomasfosterau/effect-ext/commit/0f6009334aa10e7d3160cf052001eec4cc2468b9) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Option for absent values in `JsonFeed`, `RssFeed`, `AtomFeed` and `Sitemap` ([#17](https://github.com/thomasfosterau/effect-ext/issues/17)). The rendered bytes are unchanged, and an absent member is still an omitted key. Optional input members are now `x?: T` with no `| undefined` (the package builds with `exactOptionalPropertyTypes`): a caller holding `undefined` omits the key instead of passing it. This reaches `JsonFeedOptions`, `JsonFeedEntry`, `JsonFeedAuthor`, `JsonFeedAttachment`, `JsonFeedResponseOptions`, `RssChannel`, `RssItem`, `RssResponseOptions`, `AtomPerson`, `AtomFeedOptions`, `AtomEntry`, `AtomResponseOptions`, and `Sitemap`'s `SitemapUrl`, `DocumentCacheOptions`, `JsonFeedOptions` and `CachePurgeContext`. `FeedEntry.title` / `summary` stay `string | null` (the SQL wire shape) but are no longer `| undefined`. The `JsonFeed`, `JsonFeedItem` documents (built and read) keep their native optional members: they are the JSON Feed wire shape.
  
  Changed signatures:
  
  - `Sitemap.lastmodOf(value)`: `string | undefined` → `Option<string>`. Spread it into the entry, `...Option.match(lastmodOf(d), { onNone: () => ({}), onSome: (lastmod) => ({ lastmod }) })`, instead of `lastmod: lastmodOf(d)`.
  - `Sitemap.purgeCacheTags(ctx, tags)` and `purgeCacheTagsPromise(ctx, tags)`: `ctx: CachePurgeContext | undefined` → `ctx: Option<CachePurgeContext>`. Pass `Option.fromUndefinedOr(ctx)`.
  - `Sitemap.CachePurgeContext.cache`: `cache?: {...} | undefined` → `cache?: {...}`.

- [#120](https://github.com/thomasfosterau/effect-ext/pull/120) [`3950735`](https://github.com/thomasfosterau/effect-ext/commit/395073596084c6e90cb6087e00ed904b41b5846d) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Request-side web modules (`Web`, `Net`, `Observability`, `Negotiate`, `ServiceWorker`, `Robots`): absent values are `Option`, and option members are plain `?: T` ([#17](https://github.com/thomasfosterau/effect-ext/issues/17)).
  
  - `RobotGroup.crawlDelay`: `number | undefined` (optional) -> `Option.Option<number>` (required). Migrate `new RobotGroup({ userAgents, rules })` to `new RobotGroup({ userAgents, rules, crawlDelay: Option.none() })` and `crawlDelay: 10` to `crawlDelay: Option.some(10)`; read it with `Option` helpers instead of `=== undefined`.
  - `getCrawlDelay(robotsTxt, userAgent)`: `number | undefined` -> `Option.Option<number>`. Use `Option.getOrUndefined(...)` to keep the old shape.
  - `ServiceWorker.Registration`: `Context.Reference<ServiceWorkerRegistrationLike | undefined>` -> `Context.Reference<Option.Option<ServiceWorkerRegistrationLike>>`. Provide `Option.some(registration)` instead of `registration` and `Option.none()` instead of `undefined`.
  - Option members drop `| undefined` (omit the key instead of passing `undefined`, under `exactOptionalPropertyTypes`): `RouteClassifier.isLocaleInvariantAsset` / `isFormatNegotiatedAsset`, `FollowRedirectsOptions.maxHops` / `fetch`, the `Observability` auth-outcome input's `hasApiKey`, `ServiceWorker`'s `cacheable`, `matchOptions`, `timeout`, `action`, `tag` and `fetch` members, and `Robots`' `timeout`, `maxBytes`, `isRefusal`, `cache`, `cacheTtlSeconds`, `unavailableTtlSeconds`, `matchQuery`, `maxCrawlDelaySeconds`, `comments`.

- [#117](https://github.com/thomasfosterau/effect-ext/pull/117) [`37af9fd`](https://github.com/thomasfosterau/effect-ext/commit/37af9fd34cf88d38995af7f81846dadc8c32a0a1) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Text-format modules (`UriTemplate`, `Langtag`, `LangtagRegistry`, `Css`, `Encoding`, `Mime`): optional members and parameters drop `| undefined` (owner rules, [#17](https://github.com/thomasfosterau/effect-ext/issues/17)). A caller holding `undefined` omits the key (`{ ...options }`, or `Struct.pick`) instead of passing `undefined` under `exactOptionalPropertyTypes`.
  
  - `LinkHeader.LinkOptions` (`rel`, `anchor`, `type`, `media`, `title`, `titleStar`, `hreflang`, `params`): `x?: T | undefined` → `x?: T`. Migration: omit the key rather than passing `undefined`.
  - `Encoding.DecodeOptions` (`encoding`, `fatal`, `bomHandling`) and `Encoding.EncodeOptions` (`encoding`, `errorMode`): `x?: T | undefined` → `x?: T`. Same migration.
  - `Mime.Sniff.SniffOptions` (`supplied`, `noSniff`, `scriptable`, `signatures`, `checkForApacheBug`): `x?: T | undefined` → `x?: T`. Same migration.
  - `LangtagRegistry.CanonicalizeOptions.suppressScript`: `suppressScript?: boolean | undefined` → `suppressScript?: boolean`.
  - `negotiateLanguage(available, header)`: `header: string | undefined` (required) → `header?: string`. Existing calls still compile; `negotiateLanguage(available)` now also works.
  
  `UriTemplate.Value` keeps accepting `null` and `undefined` (RFC 6570: both, like `[]` and `{}`, are undefined variables). The CSS tokenizer and parser keep their structure; only the internal token cursor now returns `Option`.

- [#122](https://github.com/thomasfosterau/effect-ext/pull/122) [`a6de9db`](https://github.com/thomasfosterau/effect-ext/commit/a6de9dba3de047e0c817866625177ed6bf502349) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `OptionalKey.presentFields(input)` copies the members of `input` that are neither `null` nor `undefined`, typed `Present<T>`: each member that admits `null` or `undefined` becomes optional without them, and every other member stays required. It is for the row-to-resource boundary, where a nullable column becomes an optional key. Keep `fields` for a tri-state update input, where `null` means "clear".

- [#113](https://github.com/thomasfosterau/effect-ext/pull/113) [`d8677d2`](https://github.com/thomasfosterau/effect-ext/commit/d8677d274de3ea8902e6a6701a971bbc2f2b2761) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds the `OptionalKey` module (`@thomasfosterau/effect-ext/OptionalKey`, and `OptionalKey` on the barrel). Under `exactOptionalPropertyTypes`, spread `optionalKey(key, value?)` instead of `...(value !== undefined ? { key: value } : {})`: the result holds the key exactly when the value is not `undefined`. `null` and other falsy values keep their key. `fromOption(key, option)` is the same over an `Option`, and `fields(input)` is the whole-object form: it copies the members that are not `undefined`, typed `Defined<T>`. Every absent result is one shared, frozen empty object, so an absent key allocates nothing.

### Patch Changes

- [#99](https://github.com/thomasfosterau/effect-ext/pull/99) [`68c6983`](https://github.com/thomasfosterau/effect-ext/commit/68c69831c24ebc74bbba2416b790a9e4a51f300e) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Observability.countingProxy` takes its method names as any `Iterable<string>` (an array, a `HashSet` or a `Set`), not only a native `ReadonlySet` ([#98](https://github.com/thomasfosterau/effect-ext/issues/98)). They are read once, into a `HashSet`, when the proxy is made, so each call still costs one lookup. Every existing call keeps working.

- [#96](https://github.com/thomasfosterau/effect-ext/pull/96) [`1ed5c76`](https://github.com/thomasfosterau/effect-ext/commit/1ed5c768a53bb715343af16763f18784e9d74371) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `IanaTimeZone.known` returns the runtime's canonical zone (`US/Eastern` gives `America/New_York`) on Effect 4.1 as it did on 4.0; Effect 4.1's `DateTime.zoneMakeNamed` keeps the alias it is given.

- [#95](https://github.com/thomasfosterau/effect-ext/pull/95) [`c6daa75`](https://github.com/thomasfosterau/effect-ext/commit/c6daa75a9e3f7cb315ad0888ccccd6fa150d6f8f) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Web.applyToWebHeaders` and `Web.updateWebHeaders` now apply a header the policy removes ([#93](https://github.com/thomasfosterau/effect-ext/issues/93)). They used to write only the headers a policy added or changed, so a policy that stripped an upstream header (`Headers.remove(headers, "vary")`, say, before `responseVary(…, "locale-invariant")`) silently kept it. `updateWebHeaders` still returns the same response when the policy changed nothing, and a clone otherwise.

- [#97](https://github.com/thomasfosterau/effect-ext/pull/97) [`00d27f5`](https://github.com/thomasfosterau/effect-ext/commit/00d27f5950e5189fe5127d2a02931d4fc5c5ec89) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Doc comments use the canonical Effect namespace aliases and type-parameter names; no API change.

- [#91](https://github.com/thomasfosterau/effect-ext/pull/91) [`5e4c9f2`](https://github.com/thomasfosterau/effect-ext/commit/5e4c9f275cea1fd5c2e83b44070a859a5f916f1e) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Lower `engines.node` from `>=22.18` to `>=22`, the library's real floor ([#71](https://github.com/thomasfosterau/effect-ext/issues/71)): the suite passes on Node 22.0.0. Only the `effect-evals` CLI needs 22.18 (default type stripping, `module.registerHooks()`), so its bin now checks the Node version at start-up and exits with a message naming the requirement, instead of failing inside the loader. `URL.parse` (Node 22.1) is replaced by a `URL.canParse`-based helper in `Net`, `Mime`'s `DataUrl` and `UriTemplate`'s `WellKnown`. Consumers on Node 22.0–22.17 no longer get `EBADENGINE`.

- [#110](https://github.com/thomasfosterau/effect-ext/pull/110) [`c88e834`](https://github.com/thomasfosterau/effect-ext/commit/c88e834ae130b24fab8f22b5af4fce65b7b21385) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Encoding`'s `DecodeError` / `EncodeError` (`offset`, `codePoint`), `ServiceWorker`'s `PrecacheRejected` (`status`) and `UriTemplate`'s `TemplateError` (`position`) declare their numeric fields as `Schema.Int` instead of `Schema.Number`. These fields always held integers; their schemas now say so, and they reject `NaN` and the infinities.

- [#121](https://github.com/thomasfosterau/effect-ext/pull/121) [`55fc0bd`](https://github.com/thomasfosterau/effect-ext/commit/55fc0bdce98da68d7f89f570cba870175a97e7bf) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `TriState.read`, `TriState.suppliedValue` and `TriState.toNullOr` declare their parameter as optional, `field?: Option.Option<A>`, instead of `field: Option.Option<A> | undefined`. The parameter accepts exactly the same arguments, so this is not a break: an absent key read from a decoded input (`undefined`) is still the tri-state's outer "absent" half.

## 0.2.0

### Minor Changes

- [#76](https://github.com/thomasfosterau/effect-ext/pull/76) [`5b8cbd8`](https://github.com/thomasfosterau/effect-ext/commit/5b8cbd8eadcb6de5202890f1e0f4dc254a23fee9) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Allocator and Layout fixes ([#18](https://github.com/thomasfosterau/effect-ext/issues/18), [#19](https://github.com/thomasfosterau/effect-ext/issues/19)):
  
  - `Allocator.tracked` now tracks its blocks by identity. A double free, or freeing a block it never handed out, no longer drives `liveBlocks` / `liveBytes` negative. Such a call is counted in a new `Stats.invalidDeallocations` and isn't passed on to the underlying allocator, so a stale free can't release the arena block that now occupies the same bytes. A block replaced by `reallocate` is no longer live.
  - `Layout.alignUp`, the arena's offset rounding and the alignment check use arithmetic instead of 32-bit bitwise operators. They are now exact at 2^31 bytes and beyond, where `alignUp(2 ** 31, 8)` returned `-2147483648` before.
  - `Allocator.makeArena` fails with `AllocationError`, and `makeArenaUnsafe` throws it, for a capacity that isn't a non-negative integer (`1.5` was accepted with `buffer.byteLength` 1).
  - The arena's "full" message is the same whether a block grows in place or a new one is bumped: `arena exhausted (N of M bytes free)`.

- [#73](https://github.com/thomasfosterau/effect-ext/pull/73) [`2c387ee`](https://github.com/thomasfosterau/effect-ext/commit/2c387ee9c878a9b8debb3c47cfba72b32e1b53ec) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Issues.pointers` keeps a struct-level check's `message` when the check points its failure at a field (`{ path, issue: new SchemaIssue.InvalidValue() }`), where it said "Expected a valid value" ([#69](https://github.com/thomasfosterau/effect-ext/issues/69)). The walk now carries the nearest `Filter` down through `Pointer`, `Composite`, `AnyOf` and `Encoding`, as effect-jsonapi's `issueLeaves` does. `Issues.Leaf` gains `describedBy` (the check that describes a message-less `InvalidValue`), and the new `Issues.message(leaf)` formats a leaf the way `pointers` does, so a caller with its own error envelope can build on `Issues.leaves`.

### Patch Changes

- [#81](https://github.com/thomasfosterau/effect-ext/pull/81) [`ff06937`](https://github.com/thomasfosterau/effect-ext/commit/ff06937db249eda44fe49be614d219be428a4469) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Internal lint clean-up of the AI providers and the evals toolkit ([#24](https://github.com/thomasfosterau/effect-ext/issues/24)). Behaviour is unchanged. Some emitted declarations now omit type arguments equal to their defaults (`Redacted.Redacted` for `Redacted.Redacted<string>`, `Schedule.Schedule<unknown>` for `Schedule.Schedule<unknown, unknown>`); they denote the same types.

- [#74](https://github.com/thomasfosterau/effect-ext/pull/74) [`6354c4b`](https://github.com/thomasfosterau/effect-ext/commit/6354c4bd06786e7d1dba236d47f7e4b196563e09) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Complex.sqrt` no longer loses a part that is tiny next to the other one to cancellation ([#39](https://github.com/thomasfosterau/effect-ext/issues/39)): `sqrt(1 + 1e-10i)` is `1 + 5e-11i` (was `1 + 0i`) and `sqrt(-1 + 1e-10i)` is `5e-11 + 1i` (was `0 + 1i`), matching num-complex. It now uses the stable form, which recovers the smaller part by division rather than by subtracting nearly equal terms.

- [#78](https://github.com/thomasfosterau/effect-ext/pull/78) [`16c15fd`](https://github.com/thomasfosterau/effect-ext/commit/16c15fd2a93c9c0ed1d294d3a781354666f37f5d) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Widen the optional `@thomasfosterau/effect-parse` peer, used by `Robots` and the time modules, from `^0.4.1` to `^0.4.1 || ^0.5.0`, so a consumer on effect-parse 0.5 no longer gets a peer warning. Both minors pass the type check and test suite.

- [#80](https://github.com/thomasfosterau/effect-ext/pull/80) [`dd58f51`](https://github.com/thomasfosterau/effect-ext/commit/dd58f515b3a572c5e81fa5fda62c5672dbdf7b88) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Robots` group selection now compares product tokens ([#79](https://github.com/thomasfosterau/effect-ext/issues/79)). Both the `User-agent:` value and the crawler's name are reduced to their leading run of letters, `_` and `-` (RFC 9309 §2.2.1), so `User-agent: GardeneriaBot/1.0` binds the `GardeneriaBot` crawler, and a crawler passing its versioned name still finds its group. Matching remains exact or prefix, never substring, and a line with no token matches nothing.

- [#77](https://github.com/thomasfosterau/effect-ext/pull/77) [`5ed07b2`](https://github.com/thomasfosterau/effect-ext/commit/5ed07b280c68a39f4722a5994a9e8d15f5093238) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The published tarball now includes `CHANGELOG.md`, so the release notes can be read from `node_modules` ([#72](https://github.com/thomasfosterau/effect-ext/issues/72)).

- [#82](https://github.com/thomasfosterau/effect-ext/pull/82) [`38f447e`](https://github.com/thomasfosterau/effect-ext/commit/38f447e6331bf995b8029e62e1cf5b407e382e6c) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Internal lint clean-up of the web-platform modules ([#31](https://github.com/thomasfosterau/effect-ext/issues/31)). Behaviour is unchanged. Two parameters were renamed in the emitted declarations, `UriTemplate.match(self, url)` (was `matcher`) and `WellKnown.suffixOf(uri)` (was `url`), with the same types.

## 0.1.0

### Minor Changes

- [#57](https://github.com/thomasfosterau/effect-ext/pull/57) [`b888bd8`](https://github.com/thomasfosterau/effect-ext/commit/b888bd8816a3df41e082bac718d3996ee695ac09) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `@thomasfosterau/effect-ai-ext` and `@thomasfosterau/effect-evals` join `@thomasfosterau/effect-ext`. Both were published to 0.5.1 and are deprecated on npm in favour of this package; moving is an import change.
  
  - **AI service abstractions** (were `@thomasfosterau/effect-ai-ext`) — `RerankerModel`, `ClassifierModel`, `SpeechModel`, `TranscriptionModel`, `ImageModel`, `ModerationModel` and `VoiceConversionModel`, each one subpath (`@thomasfosterau/effect-ai-ext/RerankerModel` → `@thomasfosterau/effect-ext/RerankerModel`) and a namespace on the root barrel. The root barrel does not re-export `effect/ai` as effect-ai-ext's did: import `LanguageModel`, `EmbeddingModel`, `AiError` and the other upstream modules from `effect/ai`. Each service's `Context` key moves too (`@thomasfosterau/effect-ai-ext/RerankerModel` becomes `@thomasfosterau/effect-ext/RerankerModel`), so a layer from the old package does not provide the new service.
  - **Evals** (was `@thomasfosterau/effect-evals`) — the toolkit's barrel is `@thomasfosterau/effect-ext/evals` (`import { Runner, Ranking } from "@thomasfosterau/effect-ext/evals"`), and each of its modules is also a subpath under `./evals/` mirroring its file (`./evals/Runner`, `./evals/metrics/Ranking`, `./evals/metrics/rag/Faithfulness`, `./evals/scorers/ExactMatch`, …). It stays off the root barrel, whose names would otherwise include a `Result`, a `Cache` and a `Metric` beside Effect's own. The `effect-evals` bin ships with this package, and `@effect/platform-node` (`^4.0.0`) is an optional peer, needed by the CLI only. `engines.node` becomes `>=22.18`, which the CLI's type stripping needs.
  
  Changes since effect-ai-ext 0.5.1 and effect-evals 0.5.1:
  
  - **`ModerationModel` screens images and reports more of the provider's reading** (effect-ai-ext#143). `ModerationOptions.inputs` (and `ProviderOptions.inputs`) take `ModerationInput`: a string, or an array of `effect/ai` user-message parts (`Prompt.UserMessagePartEncoded`, text and file) screened as one input; an empty part list fails with `AiError.InvalidUserInputError`. Breaking for provider implementations, which must now accept the wider input type; callers that pass strings are unaffected. `fromLanguageModel` sends a multimodal batch as a system message of instructions and a user message of parts, every caller text part JSON-quoted like a string input. `ModerationResult.flags?: Record<string, boolean>` carries the provider's own verdict per category, and `ModerationResponse.modelId?: string` names the model that served the call (for `fromLanguageModel`, the `LanguageModel`'s response metadata).
  - **`runRetrievalSuite` carries per-case context to the port and keeps each case's ranked page and latency** (effect-ai-ext#142). `RetrievalPort.retrieve(query, { limit, golden })` receives the case's golden beside its query, so per-case narrowing (a type filter, a locale) needs no lookup keyed on the query string; `RetrievalSuite`, `RetrievalPort`, `RetrievalSuiteResult` and `runRetrievalSuite` take a `Golden extends RetrievalGolden` parameter (default `RetrievalGolden`). Existing ports that read only `limit` keep compiling; code that calls a port's `retrieve` directly must now pass `golden`. `Result.CaseResult` gains `taskOutputs: ReadonlyArray<Result.TaskTrialOutput<Output>>` — per successful trial, the task's `output`, its `durationMillis` (retries included) and whether it was `cached` (a cached trial has a duration of `0`); `CaseResult` and `SuiteResult` take an `Output` type parameter (default `unknown`), and `runSuite` returns `SuiteResult<Golden, Output>`. For a retrieval suite the output is the ranked page, truncated to `k`. The `json` reporter writes the new field. Code that constructs a `CaseResult` by hand must add `taskOutputs`.

- [#20](https://github.com/thomasfosterau/effect-ext/pull/20) [`854263d`](https://github.com/thomasfosterau/effect-ext/commit/854263dff04b6e88c57afea0a688abd61b9cf577) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Initial release of `@thomasfosterau/effect-ext`: extensions to the Effect standard library, merging the unreleased `effect-ext` and `@thomasfosterau/effect-schema-ext` packages into one (14 modules). Peer: `effect` PEER_RANGE. Every module is its own entry point and a namespace on `.`.
  
  Binary data, Allocator-backed:
  
  - `Allocator` — an `Allocator` service (a `Context.Reference` defaulting to the heap) handing out `ArrayBuffer` blocks, with heap, arena and tracked allocators, layers and a typed `AllocationError`.
  - `Layout` — binary layouts (`u8` … `f64`, `bool`, structs, fixed arrays) with C-like alignment.
  - `BufferStruct` — structs whose fields live in an `ArrayBuffer`, exposed as ordinary properties.
  - `Vec` — a growable, `ArrayBuffer`-backed array, like Rust's `Vec<T>`.
  - `StructOfArrays` — a growable struct-of-arrays container with typed-array columns.
  - `String` — a growable, Allocator-backed UTF-8 string, like Rust's `String` (byte offsets and lengths).
  - `Str` — an immutable UTF-8 string slice with Rust's `str` API; usable as a `HashMap` key.
  
  Schema helpers, with no JSON:API, Drizzle or application vocabulary:
  
  - `TriState` — the update tri-state (absent = carry forward, `null` = clear, value = set) in both encodings: `clearable` (`optionalKey(OptionFromNullOr(X))`) and `clearableNullOr` (`optional(NullOr(X))`); the separating readers `read` / `readNullOr` / `match` / `toNullOr` / `toNullOrFields` for write paths; the folding readers `suppliedValue` / `suppliedNullOr` for side effects.
  - `Issues` — `pathToJsonPointer` (RFC 6901), `leaves` (a `SchemaIssue` tree flattened with its paths) and `pointers` (each leaf as a pointer, tag and formatted message, under a caller-chosen prefix).
  - `Bounded` — `NonNegative`, `pageLimit` / `PageOffset`, the `pagination` / `requiredPagination` fields (explicit `maxLimit`; defaulted, or both keys required), and `idList` / `IdList` (comma-separated or repeated-key UUIDs, bounded as sent, optionally de-duplicated). The exports shared with effect-jsonapi's `FlatQuery` keep its names, defaults and messages; their option objects take `Option`-valued members.
  - `Ids` — `Uuid`, branded ids (`make`, `refine` for stacked brands), and slugs (`SLUG_PATTERN`, `Slug`, `slug`: 1–200 characters by default, optional reserved segments, as effect-jsonapi's `FlatQuery`).
  - `LiteralExact` — `tuple` / `literals`: literal tuples checked at compile time to name every member of a union and nothing else.
  - `Ast` — field traits by decode probe through the JSON codec (`acceptsNull`, `isArray`, `isDate`) and by AST (`isOptionalKey`), and `fieldTraits` over a struct's fields.
  - `Url` — absolute URLs whose scheme, hostname (or domain), port, credentials and path are part of their type. `Url.schema(spec)` decodes, serialises and checks a string, and its type records what was checked, so `Url<{ scheme: "https"; hostname: "api.example.com" }>` is assignable where a `Url<{ scheme: "http" | "https" }>` or a URL in the `example.com` domain is expected, and not the other way round. Also `is`, `satisfies`, `parse`, `resolve` (keeps the base's authority, refuses a reference that leaves it), `toURL` and `components`.

- [#45](https://github.com/thomasfosterau/effect-ext/pull/45) [`5d6b485`](https://github.com/thomasfosterau/effect-ext/commit/5d6b485562ca9b301bc88ecc54070deae711a1ac) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The numeric modules of `effect-numeric` and the time-format modules of `@thomasfosterau/effect-time` join `@thomasfosterau/effect-ext` (merged in from thomasfosterau/effect-numeric and thomasfosterau/effect-time with their history; neither package was ever published). Each module is one subpath with the same exports:
  
  - **Numeric** — `I8`, `I16`, `I32`, `I64`, `I128`, `U8`, `U16`, `U32`, `U64` and `U128` (Rust's fixed-width integers, with strict, checked, wrapping, saturating and overflowing arithmetic), `FixedInt` (any width), the `Wrapping`, `Saturating`, `Checked` and `Overflowing` strategies, `Clamped`, `Float` and `F32`, `Ratio`, `Complex`, the `num-traits` style `Num`, `Integer` and `Range`, and `ArithmeticError`. The barrel re-exports them, the integer modules and `F32` as their one value (`import { U8 } from "@thomasfosterau/effect-ext"`).
  - **Time** — `Rfc3339`, `Rfc9557`, `IsoDuration`, `PosixTz`, `CronExpression`, `RRule`, `IanaTimeZone` and `Tzif`, each a parser, an effectful decoder, a printer and a `Schema` over Effect's own `DateTime`, duration amounts and `Cron`. They need the optional peer `@thomasfosterau/effect-parse` (`^0.4.1`), so they are subpaths only, like `Robots`.
  
  effect-time's re-exports of `effect/Clock` and `effect/DateTime` are not carried: import them from `effect`.

- [#32](https://github.com/thomasfosterau/effect-ext/pull/32) [`36b09d0`](https://github.com/thomasfosterau/effect-ext/commit/36b09d0dda98d5f4c747205f2c9b2a63f77fb96e) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The web-platform modules of `@thomasfosterau/effect-web` and its sibling packages join `@thomasfosterau/effect-ext` (merged in from thomasfosterau/effect-web with their history). Each former entry point is one subpath with the same exports, so moving is an import change:
  
  - `Web` (was `@thomasfosterau/effect-web`) — response-header policies, the cross-origin mutation guard, the trusted client address, the degraded-session report, `siteBase`, the JSON:API guard responses and the Fetch adapters.
  - `Net` (`effect-web/net`) — the SSRF host block list and the redirect-revalidating fetch.
  - `Observability` (`effect-web/observability`) — the structured JSON-line sink, the allow-listed span tracer, the `logEvent` trio, `describeError`, the auth-outcome signal and per-request metrics.
  - `Negotiate` (`effect-web/negotiate`) — the HTML / JSON:API / Markdown dispatch verdict.
  - `ServiceWorker` (`effect-web/service-worker`) — Cache Storage as effects, the caching strategies, the route table and lifecycle listeners.
  - `Browser` and `BrowserTesting` (`effect-web/browser`, `effect-web/testing`) — browser platform APIs as services, and an in-memory double for each.
  - `Robots` (`@thomasfosterau/effect-robots`), `Sitemap` (`effect-sitemap`), `RssFeed`, `AtomFeed` and `JsonFeed` (`effect-rss-feed`, `effect-atom-feed`, `effect-json-feed`).
  - `UriTemplate` (`effect-uri-template`), `Langtag` and `LangtagRegistry` (`effect-langtag`, `effect-langtag/registry`), `Css` (`effect-css`), `Mime` (`effect-mime`), and `Encoding` with `EncodingJapanese`, `EncodingGb18030`, `EncodingBig5` and `EncodingEucKr` (`effect-encoding` and its CJK entries).
  
  Three optional peers come with them, each needed only by the modules that import it: `@effect/platform-browser` `^4.0.0` (`Browser`, `BrowserTesting`), `@thomasfosterau/effect-jsonapi` `>=0.16.1` (`Negotiate`) and `@thomasfosterau/effect-parse` `^0.4.1` (`Robots`). Those four modules are subpaths only; the `.` barrel re-exports the other 18 as namespaces.
  
  Coming from effect-web, two things change besides the import path. The `effect` peer floor is `>=4.0.0` (effect-web's was `>=4.0.0-rc.118`). Each service's `Context` key moves too (`@thomasfosterau/effect-web/browser/Locks` becomes `@thomasfosterau/effect-ext/Browser/Locks`), so a layer from the old package does not provide the new service.

### Patch Changes

- [#52](https://github.com/thomasfosterau/effect-ext/pull/52) [`9540034`](https://github.com/thomasfosterau/effect-ext/commit/95400348770d569e29ca71fb7625e837c2f1c7d7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The `effect` peer range, and the `@effect/ai-anthropic`, `@effect/platform-node` and `@effect/platform-browser` peers, change form from `>=4.0.0` to `^4.0.0` per the peer-range policy. Only the form changes: the floor stays 4.0.0, tested there. Effect 5 is no longer admitted. `IdleDetection.watch` now fails its stream when the detector refuses to start on effect 4.0.0, where the stream used to wait forever.
