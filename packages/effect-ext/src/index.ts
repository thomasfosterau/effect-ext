/**
 * `@thomasfosterau/effect-ext` — extensions to the Effect standard
 * library: Allocator-backed binary data (layouts, buffer structs, vectors,
 * struct-of-arrays, Rust-style UTF-8 strings), Schema helpers (the update
 * tri-state, issue → JSON Pointer, bounded codecs, ids, exact literal tuples,
 * introspection, typed URLs) and web-platform building blocks (request /
 * response policies, fetch safety, negotiation, service workers, browser
 * services, robots.txt, sitemaps and feeds, URI Templates, language tags,
 * CSS, encodings, MIME types), Rust-style numeric types (fixed-width
 * integers with checked / wrapping / saturating / overflowing arithmetic,
 * clamped ranges, floats, rationals, complex numbers, `num-traits` type
 * classes) and parsers for time's string and binary formats (RFC 3339,
 * RFC 9557, ISO 8601 durations, POSIX TZ, cron, RFC 5545 `RRULE`, IANA
 * zone names, TZif), and the provider-neutral AI service abstractions
 * `effect/ai` lacks (`RerankerModel`, `ClassifierModel`, `SpeechModel`,
 * `DocumentParseModel`, `ImageModel`, `ModerationModel`, `MultimodalEmbeddingModel`,
 * `VoiceConversionModel`, `Speaker`, `Dictation`). The LLM evaluation toolkit is its own barrel,
 * `@thomasfosterau/effect-ext/evals`, and not re-exported here. Each module
 * is also its own entry point
 * (`@thomasfosterau/effect-ext/Vec`, …); this barrel re-exports them as
 * namespaces (the fixed-width integer and `F32` modules as their one
 * value: `I8`, …, `U128`, `F32`), except the modules that import an
 * optional peer — `Robots` and the time parsers
 * `Rfc3339`, `Rfc9557`, `IsoDuration`, `PosixTz`, `CronExpression`,
 * `RRule`, `IanaTimeZone` and `Tzif` (`@thomasfosterau/effect-parse`) —
 * which are subpaths only, so importing the barrel never needs a peer the
 * consumer did not install.
 *
 * @copyright Thomas Foster
 * @since 0.1.0
 */

/**
 * Shared building blocks for `effect/ai` provider packages: the `AiError` mapping and payload helpers.
 *
 * @since 0.11.0
 */
export * as AiProvider from "./AiProvider.ts";

/**
 * The `Allocator` service hands out blocks of `ArrayBuffer` memory.
 *
 * @since 0.1.0
 */
export * as Allocator from "./Allocator.ts";

/**
 * Typed errors produced by fallible numeric operations.
 *
 * @since 0.1.0
 */
export * as ArithmeticError from "./ArithmeticError.ts";

/**
 * Schema introspection by AST and behavioural decode probe.
 *
 * @since 0.1.0
 */
export * as Ast from "./Ast.ts";

/**
 * AsyncAPI 3 documents for Effect RPC groups served over sockets and for
 * `SocketApi` endpoints.
 *
 * @since 0.5.0
 */
export * as AsyncApi from "./AsyncApi.ts";

/**
 * An Atom (RFC 4287) feed, rendered and served.
 *
 * @since 0.1.0
 */
export * as AtomFeed from "./AtomFeed.ts";

/**
 * Bounded pagination and id-list schemas for list inputs.
 *
 * @since 0.1.0
 */
export * as Bounded from "./Bounded.ts";

/**
 * Structs backed by `ArrayBuffer` memory.
 *
 * @since 0.1.0
 */
export * as BufferStruct from "./BufferStruct.ts";

/**
 * Checked arithmetic (`Option`-returning) type class and instances.
 *
 * @since 0.1.0
 */
export * as Checked from "./Checked.ts";

/**
 * Clamped (range-bounded) numbers.
 *
 * @since 0.1.0
 */
export * as Clamped from "./Clamped.ts";

/**
 * The provider-neutral classifier service: labelled classes with confidences, and `fromLanguageModel` to back it with any `LanguageModel`.
 *
 * @since 0.1.0
 */
export * as ClassifierModel from "./ClassifierModel.ts";

/**
 * Complex numbers over doubles.
 *
 * @since 0.1.0
 */
export * as Complex from "./Complex.ts";

/**
 * CSS Syntax 3 parsing, CSS Color 4/5 colours, lengths, fonts, text and serialisation.
 *
 * @since 0.1.0
 */
export * as Css from "./Css.ts";

/**
 * The provider-neutral live speech-to-text service: what the user says, as it is heard.
 *
 * @since 0.5.0
 */
export * as Dictation from "./Dictation.ts";

/**
 * The provider-neutral service for turning a document into Markdown.
 *
 * @since 0.15.0
 */
export * as DocumentParseModel from "./DocumentParseModel.ts";

/**
 * Email addresses as a branded string in one spelling.
 *
 * @since 0.18.0
 */
export * as EmailAddress from "./EmailAddress.ts";

/**
 * Base64, base64url and hexadecimal text as branded strings that always decode.
 *
 * @since 0.18.0
 */
export * as EncodedBytes from "./EncodedBytes.ts";

/**
 * The WHATWG Encoding Standard: labels, BOM sniffing, fatal decoding and encoding.
 *
 * @since 0.1.0
 */
export * as Encoding from "./Encoding.ts";

/**
 * The opt-in Big5 index for `Encoding`.
 *
 * @since 0.1.0
 */
export * as EncodingBig5 from "./EncodingBig5.ts";

/**
 * The opt-in EUC-KR index for `Encoding`.
 *
 * @since 0.1.0
 */
export * as EncodingEucKr from "./EncodingEucKr.ts";

/**
 * The opt-in gb18030 indexes for `Encoding`.
 *
 * @since 0.1.0
 */
export * as EncodingGb18030 from "./EncodingGb18030.ts";

/**
 * The opt-in Japanese indexes for `Encoding`.
 *
 * @since 0.1.0
 */
export * as EncodingJapanese from "./EncodingJapanese.ts";

/**
 * HTTP entity tags: reading and comparing them, and the conditions a server answers.
 *
 * @since 0.18.0
 */
export * as EntityTag from "./EntityTag.ts";

/**
 * Single precision floats, like Rust's `f32`.
 *
 * @since 0.1.0
 */
export { F32 } from "./F32.ts";

/**
 * Fixed-width integer factory and model.
 *
 * @since 0.1.0
 */
export * as FixedInt from "./FixedInt.ts";

/**
 * The `Float` type class, `F64`, total ordering, `NotNaN` and `Finite`.
 *
 * @since 0.1.0
 */
export * as Float from "./Float.ts";

/**
 * GeoJSON (RFC 7946) schemas: geometries, features and feature collections.
 *
 * @since 0.16.0
 */
export * as GeoJson from "./GeoJson.ts";

/**
 * HTTP Archive (HAR 1.2) documents: read, recorded from `HttpClient` and `HttpServer` exchanges, and replayed.
 *
 * @since 0.5.0
 */
export * as Har from "./Har.ts";

/**
 * HTTP header names as a branded string, in lower case.
 *
 * @since 0.18.0
 */
export * as HeaderName from "./HeaderName.ts";

/**
 * Signed 8-bit integers, like Rust's `i8`.
 *
 * @since 0.1.0
 */
export { I8 } from "./I8.ts";

/**
 * Signed 16-bit integers, like Rust's `i16`.
 *
 * @since 0.1.0
 */
export { I16 } from "./I16.ts";

/**
 * Signed 32-bit integers, like Rust's `i32`.
 *
 * @since 0.1.0
 */
export { I32 } from "./I32.ts";

/**
 * Signed 64-bit integers, like Rust's `i64`.
 *
 * @since 0.1.0
 */
export { I64 } from "./I64.ts";

/**
 * Signed 128-bit integers, like Rust's `i128`.
 *
 * @since 0.1.0
 */
export { I128 } from "./I128.ts";

/**
 * UUID, branded-UUID ids and slugs.
 *
 * @since 0.1.0
 */
export * as Ids from "./Ids.ts";

/**
 * The provider-neutral image-generation service.
 *
 * @since 0.1.0
 */
export * as ImageModel from "./ImageModel.ts";

/**
 * Integer algorithms (`num-integer`).
 *
 * @since 0.1.0
 */
export * as Integer from "./Integer.ts";

/**
 * Subresource Integrity hashes as a branded string.
 *
 * @since 0.18.0
 */
export * as Integrity from "./Integrity.ts";

/**
 * Schema issue trees → RFC 6901 JSON Pointers.
 *
 * @since 0.1.0
 */
export * as Issues from "./Issues.ts";

/**
 * Extended Date/Time Format (ISO 8601-2) values, their bounds and ordering.
 *
 * @since 0.11.0
 */
export * as Edtf from "./Edtf.ts";

/**
 * A JSON Feed 1.1 document, rendered, served and parsed.
 *
 * @since 0.1.0
 */
export * as JsonFeed from "./JsonFeed.ts";

/**
 * BCP 47 language tags and language-range matching.
 *
 * @since 0.1.0
 */
export * as Langtag from "./Langtag.ts";

/**
 * BCP 47 validity and canonicalisation against the IANA subtag registry.
 *
 * @since 0.1.0
 */
export * as LangtagRegistry from "./LangtagRegistry.ts";

/**
 * Binary layouts: how values are laid out in memory.
 *
 * @since 0.1.0
 */
export * as Layout from "./Layout.ts";

/**
 * Literal tuples checked to cover a union exactly.
 *
 * @since 0.1.0
 */
export * as LiteralExact from "./LiteralExact.ts";

/**
 * Locales, as `Intl.Locale` understands them, as a branded string.
 *
 * @since 0.18.0
 */
export * as Locale from "./Locale.ts";

/**
 * JSON Merge Patch (RFC 7396): apply a patch shaped like the document it changes, and find the patch between two documents.
 *
 * @since 0.14.0
 */
export * as MergePatch from "./MergePatch.ts";

/**
 * MIME types, MIME sniffing and `data:` URLs.
 *
 * @since 0.1.0
 */
export * as Mime from "./Mime.ts";

/**
 * The provider-neutral moderation service: content scored against policy categories, and `fromLanguageModel` to back it with any `LanguageModel`.
 *
 * @since 0.1.0
 */
export * as ModerationModel from "./ModerationModel.ts";

/**
 * The provider-neutral service for embedding text, images and video together.
 *
 * @since 0.15.0
 */
export * as MultimodalEmbeddingModel from "./MultimodalEmbeddingModel.ts";

/**
 * Content negotiation: the verdict over the representations a server can produce.
 *
 * @since 0.1.0
 */
export * as Negotiate from "./Negotiate.ts";

/**
 * The SSRF host block list and a redirect-revalidating fetch.
 *
 * @since 0.1.0
 */
export * as Net from "./Net.ts";

/**
 * Numeric type classes (`num-traits`).
 *
 * @since 0.1.0
 */
export * as Num from "./Num.ts";

/**
 * Pools of reusable objects that a reset frees all at once, for hot loops.
 *
 * @since 0.11.0
 */
export * as ObjectPool from "./ObjectPool.ts";

/**
 * Structured logging, span logging and request metrics on Effect's `Logger` and `Tracer`.
 *
 * @since 0.1.0
 */
export * as Observability from "./Observability.ts";

/**
 * Optional keys for object construction under `exactOptionalPropertyTypes`.
 *
 * @since 0.3.0
 */
export * as OptionalKey from "./OptionalKey.ts";

/**
 * Web origins as a branded string, compared with `===`.
 *
 * @since 0.18.0
 */
export * as Origin from "./Origin.ts";

/**
 * Overflowing arithmetic type class and instances.
 *
 * @since 0.1.0
 */
export * as Overflowing from "./Overflowing.ts";

/**
 * The tagged panics of the binary-data modules.
 *
 * @since 0.5.0
 */
export * as Panic from "./Panic.ts";

/**
 * A worker pool that splits a range across workers sharing memory, with an
 * in-thread fallback.
 *
 * @since 0.6.0
 */
export * as Parallel from "./Parallel.ts";

/**
 * International phone numbers as a branded E.164 string.
 *
 * @since 0.18.0
 */
export * as PhoneNumber from "./PhoneNumber.ts";

/**
 * The old name of `ObjectPool`, kept for one minor release.
 *
 * @deprecated Use `ObjectPool`; removed in 0.12.0.
 * @since 0.8.0
 */
export * as Pool from "./Pool.ts";

/**
 * LINQ-style queries as data: typed filters, sort keys, an in-memory runner
 * and wire codecs.
 *
 * @since 0.5.0
 */
export * as Query from "./Query.ts";

/**
 * `Query`s from and to URL query strings, in pluggable dialects (JSON:API-style
 * brackets, OData, your own).
 *
 * @since 0.5.0
 */
export * as QueryParams from "./QueryParams.ts";

/**
 * Incremental queries in the style of Differential Dataflow: collections of
 * `[record, diff]` updates whose operators, `Query` filters and windows
 * included, propagate only what changed.
 *
 * @since 0.5.0
 */
export * as Dataflow from "./Dataflow.ts";

/**
 * Numeric ranges (`num-iter`).
 *
 * @since 0.1.0
 */
export * as Range from "./Range.ts";

/**
 * Seeded random number generators: Philox4x32-10, PCG32, keyed draws and
 * Effect's `Random` service backed by any of them.
 *
 * @since 0.5.0
 */
export * as Random from "./Random.ts";

/**
 * The element types of an `NdArray` and NumPy's promotion rules over them.
 *
 * @since 0.6.0
 */
export * as DType from "./DType.ts";

/**
 * N-dimensional arrays over `Allocator` memory: shapes, strides, zero-copy
 * views, broadcasting, `take`, `where` and `argsort`.
 *
 * @since 0.6.0
 */
export * as NdArray from "./NdArray.ts";

/**
 * Element-wise functions and reductions over `NdArray`s, with NumPy's
 * broadcasting and pairwise summation.
 *
 * @since 0.6.0
 */
export * as Ufunc from "./Ufunc.ts";

/**
 * Array kernels (element-wise maps, reductions, scans, histograms, Philox
 * fills) described as data, so any `ComputeBackend` can run them.
 *
 * @since 0.6.0
 */
export * as Kernel from "./Kernel.ts";

/**
 * The device that runs `Kernel`s, with arrays resident on it between runs.
 * Defaults to the CPU.
 *
 * @since 0.6.0
 */
export * as ComputeBackend from "./ComputeBackend.ts";

/**
 * The conformance suite every `ComputeBackend` runs against the CPU.
 *
 * @since 0.6.0
 */
export * as ComputeConformance from "./ComputeConformance.ts";

/**
 * The columns of a `DataFrame`: typed arrays or dictionary-encoded
 * categories, with Arrow validity bitmaps. Experimental.
 *
 * @since 0.6.0
 */
export * as Column from "./Column.ts";

/**
 * A columnar table with filter, sort, group-by, hash joins, crossing and
 * pivot. Experimental.
 *
 * @since 0.6.0
 */
export * as DataFrame from "./DataFrame.ts";

/**
 * Rolling, expanding and exponentially weighted windows, ranks and shifts
 * over a `DataFrame`'s rows. Experimental.
 *
 * @since 0.6.0
 */
export * as DataFrameWindow from "./DataFrameWindow.ts";

/**
 * Wide to long and back: `melt`, `stack` and `unstack`. Experimental.
 *
 * @since 0.6.0
 */
export * as DataFrameStack from "./DataFrameStack.ts";

/**
 * Streaming CSV in and out of a `DataFrame`, checked against a `Schema` per column. Experimental.
 *
 * @since 0.6.0
 */
export * as DataFrameCsv from "./DataFrameCsv.ts";

/**
 * Apache Arrow IPC in and out of a `DataFrame`. Experimental.
 *
 * @since 0.6.0
 */
export * as DataFrameArrow from "./DataFrameArrow.ts";

/**
 * Lazy `DataFrame` queries with filter and projection push-down. Experimental.
 *
 * @since 0.6.0
 */
export * as LazyFrame from "./LazyFrame.ts";

/**
 * What Effect's `Rational` lacks: rounding, bounded approximation, decimal
 * parsing and formatting, and a `Num` field instance.
 *
 * @since 0.5.0
 */
export * as RationalExt from "./RationalExt.ts";

/**
 * The `Recyclable` trait: objects that reset themselves for reuse.
 *
 * @since 0.8.0
 */
export * as Recyclable from "./Recyclable.ts";

/**
 * The provider-neutral reranker service: documents reordered by relevance to a query.
 *
 * @since 0.1.0
 */
export * as RerankerModel from "./RerankerModel.ts";

/**
 * An RSS 2.0 feed, rendered and served.
 *
 * @since 0.1.0
 */
export * as RssFeed from "./RssFeed.ts";

/**
 * Saturating arithmetic type class and instances.
 *
 * @since 0.1.0
 */
export * as Saturating from "./Saturating.ts";

/**
 * Sitemaps and sitemap indexes, the JSON Feed adapter and cache-tag purging.
 *
 * @since 0.1.0
 */
export * as Sitemap from "./Sitemap.ts";

/**
 * The provider-neutral on-device speech service: text said out loud.
 *
 * @since 0.5.0
 */
export * as Speaker from "./Speaker.ts";

/**
 * Typed message contracts for socket endpoints, and typed connections over
 * an Effect `Socket`.
 *
 * @since 0.5.0
 */
export * as SocketApi from "./SocketApi.ts";

/**
 * The provider-neutral text-to-speech service (one-shot and streaming).
 *
 * @since 0.1.0
 */
export * as SpeechModel from "./SpeechModel.ts";

/**
 * An SSH 2.0 server over any Effect `Socket`.
 *
 * @since 0.20.0
 */
export * as SshServer from "./SshServer.ts";

/**
 * An immutable UTF-8 string slice, like Rust's `str`.
 *
 * @since 0.1.0
 */
export * as Str from "./Str.ts";

/**
 * A growable, mutable UTF-8 string, like Rust's `String`.
 *
 * @since 0.1.0
 */
export * as StringBuf from "./StringBuf.ts";

/**
 * A growable struct-of-arrays container backed by `ArrayBuffer` memory.
 *
 * @since 0.1.0
 */
export * as StructOfArrays from "./StructOfArrays.ts";

/**
 * Structured Field Values for HTTP (RFC 9651): Items, Lists and Dictionaries,
 * parsed and serialised.
 *
 * @since 0.15.0
 */
export * as StructuredField from "./StructuredField.ts";

/**
 * The update tri-state: field schemas and readers.
 *
 * @since 0.1.0
 */
export * as TriState from "./TriState.ts";

/**
 * Unsigned 8-bit integers, like Rust's `u8`.
 *
 * @since 0.1.0
 */
export { U8 } from "./U8.ts";

/**
 * Unsigned 16-bit integers, like Rust's `u16`.
 *
 * @since 0.1.0
 */
export { U16 } from "./U16.ts";

/**
 * Unsigned 32-bit integers, like Rust's `u32`.
 *
 * @since 0.1.0
 */
export { U32 } from "./U32.ts";

/**
 * Unsigned 64-bit integers, like Rust's `u64`.
 *
 * @since 0.1.0
 */
export { U64 } from "./U64.ts";

/**
 * Unsigned 128-bit integers, like Rust's `u128`.
 *
 * @since 0.1.0
 */
export { U128 } from "./U128.ts";

/**
 * Web Annotation selectors, and describing and re-anchoring a passage of
 * plain text with them.
 *
 * @since 0.11.0
 */
export * as TextAnchor from "./TextAnchor.ts";

/**
 * URI Templates (RFC 6570), the `Link` header and `/.well-known/` URIs.
 *
 * @since 0.1.0
 */
export * as UriTemplate from "./UriTemplate.ts";

/**
 * Absolute URLs whose scheme, host, port, credentials and path are part of
 * their type.
 *
 * @since 0.1.0
 */
export * as Url from "./Url.ts";

/**
 * The part of a URL after its origin, as a branded string that cannot name another host.
 *
 * @since 0.18.0
 */
export * as UrlPath from "./UrlPath.ts";

/**
 * A growable array backed by `ArrayBuffer` memory, like Rust's `Vec<T>`.
 *
 * @since 0.1.0
 */
export * as Vec from "./Vec.ts";

/**
 * The provider-neutral voice-conversion service: audio re-voiced into a target voice.
 *
 * @since 0.1.0
 */
export * as VoiceConversionModel from "./VoiceConversionModel.ts";

/**
 * WACZ files: a ZIP of WARC data with an index, a page list and a manifest of hashes, read and written.
 *
 * @since 0.15.0
 */
export * as Wacz from "./Wacz.ts";

/**
 * Web ARChive (WARC 1.0 / 1.1) files: read, streamed, written, and recorded from `HttpClient` and `HttpServer` exchanges.
 *
 * @since 0.5.0
 */
export * as Warc from "./Warc.ts";

/**
 * Framework-neutral request / response policies: headers, cache control, cross-origin, client IP, sessions.
 *
 * @since 0.1.0
 */
export * as Web from "./Web.ts";

/**
 * Wrapping arithmetic type class and instances.
 *
 * @since 0.1.0
 */
export * as Wrapping from "./Wrapping.ts";
