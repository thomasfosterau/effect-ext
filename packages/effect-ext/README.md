# @thomasfosterau/effect-ext

Experimental extensions to the [Effect](https://effect.website) standard library and its AI module, in one package with one subpath per module: Allocator-backed binary data, pure Schema helpers, web-platform modules (headers, feeds, CSS, encodings, MIME), Rust-style numeric types, time-format parsers, the provider-neutral AI services `effect/ai` lacks, and an LLM evaluation toolkit with the `effect-evals` CLI.

> **Status:** experimental. APIs may change between minor versions until 1.0.

## Install

```sh
pnpm add @thomasfosterau/effect-ext effect
```

`effect` (`^4.2.0`) is a peer dependency: it must be a single copy across your app. Optional peers, each needed only by the subpaths that import it (those subpaths are not on the root barrel, so importing it never needs a peer you did not install):

- `@thomasfosterau/effect-parse` `^0.5.0 || ^0.6.2 || ^0.7.0 || ^0.8.0 || ^0.9.0 || ^0.10.0 || ^0.11.0`: `Robots`, `Crawl` and the eight time modules.
- `@thomasfosterau/effect-xml` `^0.6.0 || ^0.7.0 || ^0.8.0 || ^0.9.0`: `Feed` and `Opml`. 0.9 needs effect-parse 0.7 or later; 0.6 to 0.8 need 0.5 or 0.6.
- `@effect/platform-node` `^4.2.0`: the `effect-evals` CLI only.

Node.js 22 or later for the library; the CLI needs 22.18 or later. ESM only, `"sideEffects": false`.

## Example

```ts
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Layout from "@thomasfosterau/effect-ext/Layout";
import * as Vec from "@thomasfosterau/effect-ext/Vec";

const Vec2 = Layout.struct({ x: Layout.f32, y: Layout.f32 });

const program = Effect.gen(function* () {
  const points = yield* Vec.make(Vec2, { capacity: 1024 });
  yield* Vec.push(points, { x: 1, y: 2 });
  return Option.getOrThrow(Vec.at(points, 0)); // a BufferStruct view of element 0
});
```

Every module is also on the root barrel as a namespace (`import { Vec } from "@thomasfosterau/effect-ext"`), except the ones that need an optional peer and the evals toolkit.

## Entry points

Every subpath is `@thomasfosterau/effect-ext/<Module>`. Per-export detail is in each module's doc comments ([`src/`](https://github.com/thomasfosterau/effect-ext/tree/trunk/packages/effect-ext/src)); each family's guide carries the narrative and worked examples.

### Binary data

Guide: [binary-data](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/binary-data.md).

| Subpath | What it is |
| --- | --- |
| `Allocator` | An `Allocator` service handing out `ArrayBuffer` blocks: heap, arena and tracked. |
| `Layout` | Binary layouts (`u8` ... `f64`, `bool`, structs, fixed arrays) with C-like alignment, plus WGSL vectors and matrices and a check against WGSL's buffer rules. |
| `BufferStruct` | Structs whose fields live in an `ArrayBuffer`, exposed as ordinary properties. |
| `Vec` | A growable, `ArrayBuffer`-backed array, like Rust's `Vec<T>`. |
| `StructOfArrays` | A growable struct-of-arrays container with typed-array columns. |
| `StringBuf` | A growable, Allocator-backed UTF-8 string, like Rust's `String`. |
| `Str` | An immutable UTF-8 string slice, like Rust's `str`; usable as a `HashMap` key. |
| `Recyclable` | A trait for objects that reset themselves for reuse. |
| `ObjectPool` | Pools of reusable objects that a reset frees all at once (a frame, a parse), with `Scope` integration and stale-use checks. `Pool` is its deprecated old name, removed in 0.12.0. |
| `Panic` | The tagged errors the binary-data modules throw or die with on misuse (Rust's panics). |

### Schema

Guide: [schema](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/schema.md).

| Subpath | What it is |
| --- | --- |
| `TriState` | Partial-update fields that keep "absent" and "cleared" apart, and their readers. |
| `MergePatch` | JSON Merge Patch (RFC 7396): apply a patch shaped like the document it changes, find the patch between two documents, and `fromStruct`, the schema of a patch for a struct. |
| `Query` | LINQ-style queries as data: typed filters and sort keys, an in-memory runner, and codecs that accept them from a client. |
| `Dataflow` | Incremental queries in the style of Differential Dataflow: `map`, `where` and windowed `query` over `Query`s, `join`, `reduce`, `count`, `distinct` and `iterate`, each step returning only the changes to its outputs. |
| `QueryParams` | `Query`s from and to URL query strings in pluggable dialects: JSON:API-style brackets, OData, or your own. |
| `Issues` | `SchemaIssue` trees to RFC 6901 JSON Pointers. |
| `Bounded` | Bounded pagination and id-list codecs. |
| `Ids` | UUIDs, branded UUID ids and slugs. |
| `LiteralExact` | Literal tuples checked to cover a union exactly. |
| `Ast` | Schema field introspection by AST and decode probe. |
| `Url` | An absolute URL whose scheme, host, port, credentials and path are part of its type. |
| `UrlPath` | The part of a URL after its origin as a branded string, which cannot lead to another host. |
| `EmailAddress` | Email addresses as a branded string, in one spelling. |
| `Origin` | Web origins (`https://example.com`) as a branded string, compared with `===`. |
| `EncodedBytes` | Base64, base64url and hexadecimal text as branded strings that always decode. |
| `PhoneNumber` | International phone numbers as a branded E.164 string. |
| `Locale` | Locales as a branded string over `Intl.Locale`: parts, preferences, likely subtags, direction and week. |
| `Integrity` | Subresource Integrity hashes as a branded string: hash bytes, verify them, quote one for a CSP. |
| `HeaderName` | HTTP header names as a branded string, in lower case. |
| `EntityTag` | `ETag`s as Effect's `Etag` type: a schema, both comparisons, and `If-Match` / `If-None-Match`. |
| `OptionalKey` | Optional keys for object construction under `exactOptionalPropertyTypes`. |

### Web platform

Guide: [web](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/web.md).

| Subpath | What it is |
| --- | --- |
| `Web` | Response-header policies, the cross-origin mutation guard, the trusted client address, the canonical site base, the JSON:API guard responses and the Fetch adapters. |
| `Net` | The SSRF host block list, the URL safety check and the redirect-revalidating fetch. |
| `NetNode` | A `Net.HostResolver` over `node:dns`, for the resolved-address SSRF check on Node. Not on the barrel. |
| `Observability` | The structured JSON-line sink, the allow-listed span tracer, the `logEvent` trio, `describeError`, the auth-outcome signal and per-request metrics. |
| `StructuredField` | Structured Field Values for HTTP (RFC 9651): the Items, Lists and Dictionaries behind `Permissions-Policy`, `Priority`, `Cache-Status` and Client Hints, parsed and serialised. |
| `Negotiate` | The content-negotiation verdict over the representations you declare. |
| `Robots` | The Robots Exclusion Protocol (RFC 9309): the library, the crawler side and the serving side. Needs `@thomasfosterau/effect-parse`. |
| `Crawl` | Polite automated access: `PoliteClient` wraps any `HttpClient` so each request is identified, allowed by robots.txt, paced per origin (with `Crawl-delay`), paused on `429` / `503` and `Retry-After`, cached and revalidated (RFC 9111), bounded in time and size, and SSRF-checked on every redirect hop; plus `X-Robots-Tag` and `<meta name="robots">` directives. Pacing and cache stores are services, so several processes can share them. Needs `@thomasfosterau/effect-parse`. |
| `Wacz` | WACZ 1.1.1 files, as the Webrecorder tools exchange web archives: read with their hashes checked, any record reached by its index entry, and written from `Warc` records and a list of pages. |
| `Warc` | Web ARChive (WARC 1.0 / 1.1) files: a strict reader and a streaming decoder, a writer, `warcinfo` and record constructors, and a recorder that writes `HttpClient` and server exchanges as request and response records (secrets redacted). |
| `AsyncApi` | AsyncAPI 3 documents for an `RpcGroup` served over a socket and for `SocketApi` endpoints, as `OpenApi` is for `HttpApi`. |
| `SocketApi` | Typed message contracts for socket endpoints, and typed client and server connections over an Effect `Socket`. |
| `SshServer` | An SSH 2.0 server over any Effect `Socket`: your handler runs each shell or command, and your `Authenticator` decides who signs in. Not yet reviewed for public use. |
| `Har` | HTTP Archive (HAR 1.2) documents: the schema and reader, a recorder for `HttpClient` and server exchanges (secrets redacted), and a client that replays a document. |

### Sitemaps and feeds

Guide: [feeds](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/feeds.md).

| Subpath | What it is |
| --- | --- |
| `Sitemap` | `sitemap.xml` (whole or streamed), the sitemap index, the `feed.json` adapter and the `Cache-Tag` purge. |
| `RssFeed` | An RSS 2.0 feed, rendered and served. |
| `AtomFeed` | An Atom (RFC 4287) feed, rendered and served. |
| `JsonFeed` | A JSON Feed 1.1 document, rendered and served, and a lenient reader. |
| `Feed` | Reads RSS 0.9x / 2.0, RSS 1.0 (RDF), Atom and JSON Feed into one model: format detection, the common extensions (`content`, Dublin Core, iTunes, Media RSS), `xml:base` and relative URL resolution, lenient RFC 822 and W3C dates, and diagnostics for what it drops. Needs `@thomasfosterau/effect-xml`. |
| `Opml` | Reads OPML 1.0 / 2.0 outlines, and the feed subscriptions in them. Needs `@thomasfosterau/effect-xml`. |

### Text formats

Guide: [text-formats](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/text-formats.md).

| Subpath | What it is |
| --- | --- |
| `UriTemplate` | URI Templates (RFC 6570), `Link` headers (RFC 8288) and well-known URIs (RFC 8615). |
| `Langtag` | BCP 47 language tags, language-range matching, `Accept-Language` and `negotiateLanguage`. |
| `LangtagRegistry` | Validity and canonical form against the IANA Language Subtag Registry (~45 KB, so a separate subpath). |
| `Css` | CSS Syntax 3 parsing, `An+B`, CSS Color 4 / 5, lengths, the box shorthands, fonts, text values and serialisation. |
| `Encoding` | The WHATWG Encoding Standard: labels, BOM sniffing, fatal decoding and encoding. |
| `EncodingJapanese`, `EncodingGb18030`, `EncodingBig5`, `EncodingEucKr` | The opt-in CJK indexes for `Encoding`. |
| `Mime` | MIME types, parsed or as a branded string (`MediaType`), MIME sniffing and `data:` URLs. |
| `GeoJson` | GeoJSON (RFC 7946) schemas: every geometry, `Feature` and `FeatureCollection`. |
| `TextAnchor` | Web Annotation selectors, and describing and re-anchoring a passage of plain text with fuzzy quote matching. |

### Numeric

Guide: [numeric](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/numeric.md).

| Subpath | What it is |
| --- | --- |
| `I8`, `I16`, `I32`, `I64`, `I128`, `U8`, `U16`, `U32`, `U64`, `U128` | The standard fixed-width integers, like Rust's `i8` ... `u128`, with strict, checked, wrapping, saturating and overflowing arithmetic. |
| `FixedInt` | The `FixedInt` model and `make` / `makeBig` for integers of any width. |
| `Wrapping`, `Saturating`, `Checked`, `Overflowing` | The arithmetic strategies as type classes, with an instance per standard integer type. |
| `Clamped` | Numbers constrained to `[min, max]` at the type level. |
| `Float`, `F32` | The `Float` type class, `F64`, IEEE 754 total ordering, `NotNaN` / `Finite`; single precision floats. |
| `RationalExt` | What Effect's `Rational` lacks: rounding, bounded approximation, decimal parsing and formatting, and a `Num` field instance. |
| `Complex` | Complex numbers over doubles. |
| `Num` | `num-traits` style type classes, generic `sum` / `product` / `pow`, and instances. |
| `Integer` | `num-integer` algorithms: `gcd`, `lcm`, floored division, roots, `binomial`, `modPow`, `isPrime`. |
| `Range` | `num-iter` ranges: `range`, `rangeInclusive`, `rangeStep`, `linspace`. |
| `Random` | Seeded generators (Philox4x32-10, PCG32, mulberry32), keyed draws, named streams, bulk fill into typed arrays, and Effect's `Random` service backed by any of them. |
| `DType` | The element types of an `NdArray` (`f64`, `f32`, 8- to 32-bit integers, `bool`) and NumPy's type promotion over them. |
| `NdArray` | N-dimensional arrays over `Allocator` memory: shape, strides and offset, zero-copy slicing, transposes, reshapes and broadcasts, `take`, `where`, `argsort`. |
| `Ufunc` | Element-wise arithmetic, comparisons and float functions over `NdArray`s with NumPy broadcasting, and reductions (pairwise `sum`, `mean`, `min`, `argmax`, `cumsum`, …) over the whole array or one axis. |
| `Kernel` | Array kernels as data (maps, broadcast binary operations, reductions, scans, histograms, Philox fills), with their output signatures. |
| `ComputeBackend` | The device that runs `Kernel`s, with arrays kept resident between runs. Defaults to the CPU; a GPU backend can replace it. |
| `ComputeConformance` | The suite a `ComputeBackend` runs to check it agrees with the CPU, within an `f32` tolerance. |
| `Column` | Experimental. The columns of a `DataFrame`: numbers or booleans over a `DType`'s typed array, or dictionary-encoded categories, with Arrow validity bitmaps and a `Schema` per column. |
| `DataFrame` | Experimental. A columnar table: filter, sort, split-apply-combine `groupBy`, hash `join`, `crossing` (post-stratification cells) and `pivot`, with pandas' null handling. |
| `DataFrameWindow` | Experimental. Window functions over a `DataFrame`: rolling, expanding and exponentially weighted aggregations, ranks and shifts, optionally within groups, as pandas |
| `DataFrameStack` | Experimental. Wide to long and back: `melt`, `stack` and `unstack`, as pandas |
| `DataFrameCsv` | Experimental. Streaming CSV in and out of a `DataFrame`, every cell checked against its column's `Schema` and every bad row reported |
| `DataFrameArrow` | Experimental. Apache Arrow IPC (stream and file) in and out of a `DataFrame`, as pyarrow and Polars write it |
| `LazyFrame` | Experimental. Lazy `DataFrame` queries: expressions, filter and projection push-down, `explain` and `collect`, in Polars' style |
| `Parallel` | A worker pool that splits a range into chunks across workers sharing memory (`effect/workers`), with copies where memory cannot be shared and an in-thread fallback. |
| `ArithmeticError` | The tagged errors of fallible numeric operations. |

### Time

All eight need `@thomasfosterau/effect-parse`. Guide: [time](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/time.md).

| Subpath | What it is |
| --- | --- |
| `Rfc3339` | RFC 3339 date-times parsed to and printed from `DateTime`. |
| `Rfc9557` | RFC 9557 (IXDTF) date-times with time zone and annotation suffixes. |
| `IsoDuration` | ISO 8601 durations parsed to and printed from the amounts `DateTime.add` takes. |
| `PosixTz` | POSIX TZ strings (`EST5EDT,M3.2.0,M11.1.0`). |
| `CronExpression` | Cron expressions parsed to Effect's `Cron`, with errors that name the field and column. |
| `RRule` | iCalendar recurrence rules (RFC 5545 `recur`). |
| `IanaTimeZone` | IANA time zone names checked against the runtime's tz data. |
| `Tzif` | Compiled TZif zone files (RFC 8536). |

`Edtf` needs no peer and is on the `.` barrel:

| Subpath | What it is |
| --- | --- |
| `Edtf` | Extended Date/Time Format (ISO 8601-2, levels 0 to 2): uncertain, approximate and unspecified dates, intervals and sets, with their day bounds, a sort order, relations that hold certainly or possibly (`before`, `overlaps`, `contains`, …) and the conversion to and from a date with a precision (Wikibase's). |

### AI service abstractions

Guide: [ai](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/ai.md).

| Subpath | What it is |
| --- | --- |
| `RerankerModel`, `ClassifierModel`, `DocumentParseModel`, `SpeechModel`, `ImageModel`, `ModerationModel`, `MultimodalEmbeddingModel`, `VoiceConversionModel` | The provider-neutral AI service abstractions `effect/ai` lacks, each shaped like its `EmbeddingModel`. Speech-to-text is `effect/ai`'s own `TranscriptionModel`. |
| `AiProvider` | What the AI provider packages share: the `AiError` mapping for an HTTP client's failures, redacted headers, and request-payload helpers. |
| `Speaker`, `Dictation` | Speech said out loud on the device and live speech to text, whoever provides them (the browser's own engines through `@thomasfosterau/effect-platform-browser`'s `LiveSpeech`, or a `SpeechModel` with an audio sink). |

### Evals

Guide: [evals](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/evals.md).

| Subpath | What it is |
| --- | --- |
| `evals` and `evals/<Module>` | The LLM evaluation toolkit: `./evals` is its barrel, and each module is also `./evals/<Module>` (`./evals/Runner`, `./evals/metrics/Ranking`, `./evals/scorers/ExactMatch`, ...). Not on the root barrel. The `effect-evals` bin runs `*.eval.ts` suites. |

## Links

- Guides: [binary-data](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/binary-data.md), [schema](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/schema.md), [web](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/web.md), [feeds](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/feeds.md), [text-formats](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/text-formats.md), [numeric](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/numeric.md), [time](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/time.md), [ai](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/ai.md), [evals](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/evals.md)
- [Moving from effect-web](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/guides/web.md#moving-from-effect-web) (the old package names and their subpaths here)
- [Source and API doc comments](https://github.com/thomasfosterau/effect-ext/tree/trunk/packages/effect-ext/src)
- [Repository README](https://github.com/thomasfosterau/effect-ext/blob/trunk/README.md)
- [Contributing](https://github.com/thomasfosterau/effect-ext/blob/trunk/docs/CONTRIBUTING.md)
- [Security and invariant ids](https://github.com/thomasfosterau/effect-ext/blob/trunk/docs/SECURITY.md)
- [Changelog](https://github.com/thomasfosterau/effect-ext/blob/trunk/packages/effect-ext/CHANGELOG.md)

## License

MIT
