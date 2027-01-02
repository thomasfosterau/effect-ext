# @thomasfosterau/effect-ext

The published package: one subpath per module plus the `.` barrel. Peer: `effect` — two copies break `Context` / `Layer` / `Schema` identity, so the consumer owns the singleton — plus three optional peers, each needed only by the modules that import it: `@thomasfosterau/effect-parse` (`Robots`, `Crawl`, which imports it, and the eight time modules), `@thomasfosterau/effect-xml` (`Feed` and `Opml`) and `@effect/platform-node` (`src/evals/cli/main.ts` alone, the `effect-evals` bin's entry). Those modules are subpaths only: the `.` barrel does not re-export them, so importing it never needs a peer the consumer did not install. The evals toolkit is not on the `.` barrel either: it has its own, `./evals`, and one subpath per module under `./evals/` (see [Evals](#evals)).

Seven families share the package: binary data, Schema, web platform, numeric, time, the AI abstractions and the evals toolkit; the module list is the [README](README.md). The web modules keep `SAFETY:`-commented assertions; lint allowances are scoped by file in the root `vite.config.ts`. An invariant id (`CACHE-AUTH-003`) names a rule defined in [docs/SECURITY.md](../../docs/SECURITY.md#invariant-ids).

Shared internals live in `src/internal/`: `bytes.ts` (a growable byte buffer), `iterator.ts` (the `indexed` iterator), `record.ts` (the per-field read and write behind struct `Layout`s, `Vec` and `StructOfArrays`, plain loops because it runs once per record on their hot paths), `utf8.ts` (the byte-level UTF-8 algorithms behind `StringBuf` and `Str`), `byteKernels.ts` (their hot loops: byte equality, byte order and short-ASCII decoding, measured by `bench/str.ts`) and `xml.ts` (the escaping behind `RssFeed` and `AtomFeed`), plus one directory per web module family (`internal/css/`, `internal/encoding/`, …), `internal/numeric/` (the scalar kernels, the brand helpers and the `Value` base class), `internal/random/` (the generators' word-level kernels), `internal/ndarray/` (the generated array kernels, the row iterator, the sort and the `NdArray` representation) and `internal/time/` (`calendar.ts`, shared by `Rfc3339` and `RRule`; `edtf-calendar.ts`, `Edtf`'s day arithmetic). They are not entry points, and docgen skips them. A web module with several submodules keeps them in a public directory beside its subpath file (`src/Css.ts` re-exports `src/css/*.ts`); docgen documents those files and skips the pure re-export barrels (`docgen.json`). Their tests live in `tests/<family>/` (`tests/css/`, `tests/web/`, …), with each suite's vendored fixtures beside it; the numeric and time suites live in `tests/numeric/` and `tests/time/`.

## Boundary

Imports nothing from this workspace (`.fallowrc.json` zone `effect-ext`, no outbound rule). Modules may import each other (`Bounded` → `Ids`, `Vec` → `Layout` → `Allocator`); `index.ts` only re-exports. The seven families do not import each other, except that `Query` and `QueryParams` import `Edtf` for the `Relate` node, `DocumentParseModel` and `MultimodalEmbeddingModel` import `Mime`, and `Web`, `Robots` and `Crawl` import `Origin` (and `Crawl` `EmailAddress`). Within the web family: `Har` and `Warc` import only `effect` (`Wacz` imports `Warc`), and share `internal/http-exchange.ts` (one exchange as a recorder captures it, and its redaction); `Negotiate` imports `Mime` (it compares media types as `MimeType`s) and `isUnsafeMethod` from `Web`'s `web/method.ts`; `Sitemap` imports `Observability` (`logErrorEvent` / `describeError` for the purge outcome) and `JsonFeed` (its JSON Feed builder is an adapter over that one); `NetNode` imports `Net` (its `HostResolver`) and `node:dns`, so it is a subpath only, never on the barrel; `Crawl` imports `Robots` (the checker) and `Net` (`checkUrl`, `checkUrlResolved` and `HostResolver`, and `withSafeRedirects`, the one redirect policy), with its shared helpers in `internal/crawl.ts`. An optional peer is imported only by the modules named in the first paragraph, which keeps every other subpath, and the barrel, free of it (`vp run check:dist` proves it over the built chunks: `optionalPeerSubpaths` in `scripts/check-dist.mjs` is the same list, and `/Encoding` and `/Mime` must load with no optional peer installed, which effect-document relies on); `Robots` and the time modules import effect-parse's subpaths (`/Parser`, `/Token`, `/ParserSchema`, `/Ascii`, `/Binary`, `/ParseError`), never its root barrel. Within the time family `Rfc9557` imports `Rfc3339`, `Tzif` imports `PosixTz`, and `Rfc3339` and `RRule` share `internal/time/calendar.ts`. Within the numeric family every integer module is a `FixedInt.make` / `makeBig` instance, and the strategy modules import the integer modules for their per-type instances.

## Binary-data invariants

- **`Allocator.Allocator` is a `Context.Reference`** defaulting to the heap: nothing ever has to provide it. Every allocating constructor reads it; every data structure has a `makeScoped` variant that returns its memory when the scope closes.
- **Synchronous forms beside the `Effect` ones.** `Vec` and `StructOfArrays` keep `push` / `reserve` as `Effect`s and offer `pushResult` / `reserveResult` (allocation failure as a `Result`) and the `*Unsafe` forms (`pushUnsafe`, `setLenUnsafe`, which throw a `Panic.CapacityError` on misuse, a Rust panic) for loops that cannot run an `Effect` per element. Struct records are read and written by `src/internal/record.ts`, the one loop outside `internal/numeric/`, because building a record through `Record.map` measured a quarter slower on those hot paths.
- **`StringBuf` and `Str` mirror Rust's `String` and `str`.** Rust's method names in camelCase (`splitOnce`, `trimStartMatches`, `charIndices`, …) and Rust's semantics: byte offsets and lengths, and Rust's pattern behaviour (an empty pattern matches at every character boundary). Functions on a `StringBuf` that would return `&str` in Rust return a `Str` copy. Test against, and base examples on, Rust's documentation where possible.
- **Misuse is a tagged panic from `Panic`**: `IndexOutOfBoundsError`, `CapacityError`, `CharBoundaryError` or `InvalidArgumentError`, thrown by the `*Unsafe` and plain forms and died with by the `Effect` forms, never a bare `RangeError` / `TypeError`, so a defect can be matched by `_tag` and read by field. `Panic` imports only `effect`; the binary-data modules share it.
- **`Str.Order` is byte-wise**, which is Unicode code-point order (not JavaScript's UTF-16 order).

## SSH server invariants

`SshServer` is the protocol and no cryptography: that is `effect/crypto`'s. Its internals in `internal/ssh/` are layers, each importing only those before it: `wire.ts` (codecs), `messages.ts`, `protection.ts` (sealing and opening packets), `negotiation.ts`, `transport.ts` (versions, packets, key exchange), then `authentication.ts` and `connection.ts` side by side. It imports only `effect`, and nothing of Node's.

- **One fiber reads, any may write.** The reading fiber answers with `Transport.reply`, which never waits for a key exchange, since only that fiber can finish one. Every other fiber uses `Transport.send`, which does wait.
- **A packet once sealed is written.** Sealing takes a sequence number and a nonce, so a send cannot be interrupted from there on; `Transport.close` is what frees a write that is stuck.
- **What a client can make the server hold is bounded**: unread input by the channel window, replies held back during a key exchange, channels, and the environment. A new message that stores something needs a bound too.
- **Nothing the client sends is a defect.** Malformed input is a `ProtocolError` or, for a channel request, a refusal. A new message goes in `tests/fuzz.test.ts`.
- **A check in `Authenticator` sees a key as signing in only after its signature has been verified.** `none` is offered only by an `Authenticator` that has it.

## Numeric invariants

Rust's documented semantics are the spec, and `tests/numeric/examples.test.ts` pins the numeric guide's examples.

- **Overflow semantics follow Rust exactly.** `wrapping*` is modulo 2^bits, `saturating*` clamps to `MIN` / `MAX`, `checked*` returns `None`, `overflowing*` returns `[wrapped, overflowed]`, and the unprefixed form returns `Result<A, ArithmeticError>`. `MIN / -1` and `MIN % -1` are the only overflowing division cases. When in doubt, check the Rust std docs for the same method and add a property test.
- **Representation is fixed by width.** Types of up to 32 bits are `number`, wider ones `bigint` (`FixedInt.make` vs `FixedInt.makeBig`). Number arithmetic normalises `-0` to `0` (the `+ 0` in `numberPrim`); keep it.
- **Every module-level value built by a call is `/* @__PURE__ */`** (`FixedInt.make(...)`, `buildFloat(...)`, `refined(...)`, the `Wrapping.*` / `Saturating.*` / `Checked.*` / `Overflowing.*` instances): `"sideEffects": false` depends on it, and a new one must be annotated too.
- **Fallible operations return `Result` / `Option`**, synchronously; there is no service or layer. **Type-class instances are total**: where an operation is undefined (integer division by zero) they throw a `DivisionByZeroError`, mirroring a Rust panic, and the concrete modules offer the `Result` / `Option` form. An argument no operation accepts (a zero step, a fractional exponent, an invalid width) throws a `DomainError`, never a bare `RangeError`.
- **Binary operations are dual**, built with `Num.operator` (`Function.dual(2, f)`); a new one is an `Operator<Self, That, Out>`.
- **Values are branded** (`number & Brand.Brand<"U8">`). Brand casts go only through `src/internal/numeric/brand.ts` (its lint allowances are scoped to that file). Value objects (`Complex`) extend `internal/numeric/value.ts`'s `Value` and implement `Equal` / `Hash`. Exact rationals are Effect's `Rational`; `RationalExt` only adds functions and the `Field` instance over it, never a second rational type.
- **Loops live only in `src/internal/numeric/`** (and the binary-data record kernel): the scalar kernels (Euclid, Newton, square-and-multiply, Miller–Rabin, continued fractions, the lazy range generators), where `effect/imperative-loops` is off. Collection code elsewhere uses `Array` combinators.
- **Arithmetic laws are fast-check properties** against a `bigint` reference.

## Array invariants

`DType`, `NdArray` and `Ufunc` are NumPy's core: an `NdArray` is an element type, a shape, and element strides and an offset over one typed array.

- **Kernels are generated, one copy per typed array class.** `src/internal/ndarray/kernels.ts` comes from `scripts/generate-ndarray-kernels.mjs` (run it, then `vp fmt` the output); never edit it by hand. V8 keeps one feedback vector per source function, so a shared loop that meets more than four typed array classes goes megamorphic and runs about thirty times slower, and closures from a factory share their feedback too. A new operation is a new table in the generator.
- **Kernels are one-dimensional and strided**, with no callback. `internal/ndarray/iterate.ts`'s `forEachRow` merges the axes every operand walks contiguously and calls the kernel once per remaining row, so contiguous operands (and broadcast numbers) run as one flat loop. Offsets and strides reach the kernels as `Int32Array` elements (small integers): from a `Float64Array` they arrive as doubles and the kernels' index arithmetic slows by half.
- **Views share memory, copies come from the `Allocator`.** `slice`, `transpose`, `broadcastTo`, `expandDims`, `squeeze` and `reshape` (when the strides allow) are synchronous views; anything that writes new elements is an `Effect` reading `Allocator.Allocator`. Only an array made by an allocating constructor owns memory, so `free` on a view or a wrapped typed array does nothing.
- **Types follow NumPy where it has no 64-bit integers to reach for**: `DType.promote`'s table, with `f64` where NumPy would pick `int64`. A plain number is weak (it takes the array's type unless it needs a float); comparisons widen to `f64` when the number would not fit. `bool` computes as `u8`.
- **`sum` is pairwise, as NumPy's**: under 8 elements a plain loop, up to 128 eight accumulators, then halves at a multiple of 8. Integer sums and means are reported in `f64`, `f32` stays `f32`.
- **Misuse is a panic**: shapes that do not broadcast, bad axes, bad selectors and indices are `InvalidArgumentError` / `IndexOutOfBoundsError` thrown (or died with, inside an `Effect`).

## Compute invariants

`Kernel`, `ComputeBackend` and `ComputeConformance` let numeric code run on any device without importing it.

- **A kernel is data**, decoded and encoded by `Kernel.Kernel`: no callbacks, so a GPU backend can compile it and cache the pipeline by its value. A new operation is a new tag or op name here, a CPU implementation in `internal/compute/cpu.ts`, and conformance cases; GPU backends (effect-codegen's `effect-compute-webgpu`) must then follow.
- **`Kernel.output` is the one source of output signatures**, by `Ufunc`'s promotion rules. Backends call `ComputeBackend.checkSignature` before running.
- **The CPU backend is the reference.** `ComputeConformance` compares a backend with it; its inputs stay in `f32` and `i32`, which WGSL storage holds, and integer outputs must match exactly.
- **Philox fills are `Random.keyedPhilox` at keys `(i, keys[0], keys[1])`**, element `i` row-major; `f32` takes the top 24 bits so a draw never rounds to 1. Changing this changes every seeded result on every backend.

## DataFrame invariants

`Column` and `DataFrame` are an experimental prototype (say so in every new doc comment), built beside `NdArray` on `DType`.

- **pandas is the spec, Polars for joins.** `tests/dataframe/fixtures/generate.py` writes `fixtures.json` from both (run it with `python3`, versions recorded in the file); a group-by, sort, pivot, crossing or join that disagrees with them is a bug here, or a documented departure.
- **Nulls are validity bitmaps in Arrow's layout**, `None` when every element is valid (constructors normalise to that). Aggregations skip nulls; group-by drops null keys unless `nullKeys: "keep"`, and sorts them last; a null join key matches nothing.
- **Operations return new frames sharing the columns they leave unchanged**, and are synchronous: misuse is an `InvalidArgumentError` thrown.
- **Loops live in `src/internal/dataframe/`** (gathers, factorising, group statistics, join pairing), whose lint allowances are scoped to it; `bench/dataframe.ts` measures a 1e6-row group-by against a plain loop.
- **The modules around it each own one format or one kind of operation**: `DataFrameWindow` (pandas' rolling, expanding and EWM recurrences, ranks, shifts), `DataFrameStack` (melt, stack, unstack), `LazyFrame` (expressions, plan, push-down; an optimised plan must yield exactly the frame the plain one does, which `tests/dataframe/LazyFrame.test.ts` checks for every plan it explains), `DataFrameCsv` (on `effect/encoding`'s `Csv`) and `DataFrameArrow` (Arrow IPC through the minimal FlatBuffers in `internal/dataframe/flatbuffer.ts`). `tests/dataframe/fixtures/frames.py` writes their fixtures from pandas, Polars and pyarrow.

## Numeric terms

- **Strategy** — what an operation does on overflow: strict (`Result`), checked (`Option`), wrapping, saturating or overflowing (`[value, overflowed]`); one prefix each.
- **Prim** — `FixedInt`'s primitive table for one representation (`numberPrim`, `bigintPrim`): the raw operations every width is built from.
- **Instance** — a type-class value (`Wrapping.U8`, `Num.bigint`, `RationalExt.Field`) that generic code (`Num.sum`, `Integer.gcd`) takes as its first argument.

## Time invariants

- **Effect's values in, Effect's values out.** Every module produces and consumes `DateTime`, the amounts `DateTime.add` takes, or `Cron`; nothing here wraps or copies them.
- **Time is never read here.** The parsers are pure (a consumer reads the time through `Clock`, never `Date.now()`); a test that needs a fixed time uses `TestClock`. `effect/Date` does not exist; `Date` interop is `DateTime.make(date)` / `DateTime.toDateUtc`.
- **Each module is a parser to compose, an effectful decoder, a printer and a `Schema`**, and a parse failure is effect-parse's `ParseError`, positioned at the offending field (a byte offset for `Tzif`).
- **Nothing is bundled.** `IanaTimeZone` asks the runtime's ICU build (`Intl`), so its answer depends on that runtime's tz data; `Tzif` reads bytes the caller supplies.
- **Each grammar is its specification's, and its departures are documented** in the module and `guides/time.md` (a leap second rejected by `Rfc3339`, fractions truncated to milliseconds, Quartz's `?` / `L` / `W` / `#` not read by `CronExpression`, `RSCALE` / `SKIP` not read by `RRule`).
- **`Edtf` is the exception to the parser rule**: it is a value type, like `Langtag`, imports only `effect` (so it is on the barrel, and effect-domain's kernel can use it with no effect-parse peer), and fails with its own `EdtfError` (input, character offset, reason). Its parser is one regular expression per date plus the checks the grammar cannot make (a real calendar date, an interval's start not after its end, years within ±10¹⁵ so day counts fit 64 bits).
- **`Edtf` relations are defined on readings**: a period starts on some day of its start and ends on some day of its end, a date is a period from itself to itself, an open end is infinite and an unknown one any day the other end allows. `certainly` is every reading of both values, `possibly` at least one. `tests/time/edtf-readings.ts` lists the readings, and `relates` and `Query.run` are both checked against it.
- **EDTF marks are kept as written.** A mark before a component qualifies that component; a mark after it qualifies it and everything to its left (`2004-06~` is an approximate year and month). `bounds` widens a qualified date by one of its coarsest qualified unit each side; `Order` sorts by lower bound, then upper, then the printed string, so it agrees with `Equivalence` (equal strings).
- **Precision conversion follows Wikibase**: `fromDated` / `toDated` take precisions 0 to 11 (billion years to day) and refuse 12 to 14, write decade, century and millennium as unspecified digits (`19XX` is a digit-grouped century, 1900 to 1999, where Wikibase's is 1901 to 2000), and convert the Julian calendar only at day precision.

## Schema invariants

- **No JSON:API, Drizzle or application vocabulary.** The `data/attributes` pointer prefix, a JSON:API error object, a `dbColumn` annotation, a reserved-route list or a page cap are the caller's; they are parameters here, never defaults. An app-shaped special case is a constructor parameter with the app's value in the README.
- **A separating reader never folds.** `read(undefined)` is `CarryForward`, never `Clear`; `toNullOr(undefined)` is `undefined`, never `null`. The tests pin both directions. A new reader states whether it separates or folds.
- **The wire is unchanged by the field schemas.** Encoding a decoded tri-state payload reproduces the JSON it came from: an absent key stays absent, `null` stays `null`.
- **FlatQuery parity.** `PageOffset`, `pageLimit`, `pagination` (+ `DefaultedPagination`, `RequiredPagination`), `idList` / `IdList` / `DEFAULT_MAX_ID_LIST`, `Uuid`, `SLUG_PATTERN`, `slug` / `Slug`, `suppliedValue` and `Issues.pathToJsonPointer` keep effect-jsonapi's names, defaults and messages (`FlatQuery.*`, plus `ServerErrors.pathToJsonPointer`, both backed today by its `src/FlatQuery.ts` and `src/internal/schemaExt.ts`): moving to this package is an import change plus one accepted break: the option objects (`PaginationOptions`, `IdListOptions`, `SlugOptions`) take `Option`-valued optional members, and `defaultLimit: false` is `requiredPagination`, so those call sites are rewritten. Additions are fine (`idList`'s `dedupe` option, off by default; `requiredPagination`); a changed default or message is a break for that move. The `FlatQuery parity` test blocks pin it.
- **Bounds apply to input as sent.** `IdList` counts ids before de-duplication, so repeats cannot pad a request past the bound; the decoded side keeps the bound too.
- **Probes decode through `Schema.toCodecJson`**, the wire reading (`Schema.Date`'s own decoder accepts only a `Date` instance on effect rc.115 and later).
- **Every export has a one-line summary, `@since` and `@category`; every exported function and schema also has a runnable `@example`** (docgen executes it). Types and plain constants need no example.

- **A branded string has one spelling.** `EmailAddress`, `Origin`, `UrlPath`, `EncodedBytes`, `PhoneNumber`, `Locale`, `Integrity`, `HeaderName` and `Mime`'s `MediaType` are each one `normalize` function given to `internal/canonical-string.ts`: the brand's check is that normalising changes nothing, so `===` is equality. A new one does the same, is never something Effect already has (`DomainName`, IP addresses, `SemVer`), and refuses rather than guesses. Check long input with a single character class: V8 overflows its stack on a repeated group over megabytes. An API takes the brand where a malformed string would silently do the wrong thing (an origin that is compared or used as a key), and returns it wherever it has checked one; lenient readers keep `string`.

## Schema terms

- **Tri-state** — the three things a partial-update field can say: absent (carry the stored value forward), `null` (clear), a value (set). Two encodings: the **`Option` encoding** (`TriState.clearable`, `optionalKey(OptionFromNullOr(X))`: absent / `none` / `some`) that website and gardeneria use, and the **nullable encoding** (`TriState.clearableNullOr`, `optional(NullOr(X))`: absent / `null` / value) that preferenceflow and a SQL `SET` map use.
- **Reader** — a function over one tri-state field. A **separating** reader (`read`, `readNullOr`, `toNullOr`, and `toNullOrFields` over a whole input) keeps the three states apart and is for write paths; a **folding** reader (`suppliedValue`, `suppliedNullOr`) merges "absent" and "clear" into `Option.none()` and is for side effects only. The nullable-encoding readers refuse an `Option` at compile time.
- **Leaf** — a terminal `SchemaIssue` with the path that reaches it; **pointed issue** — a leaf rendered as an RFC 6901 pointer (under a caller-chosen prefix), its tag and its formatted message.
- **Probe** — a decode of a fixed input (`null`, `[]`, an ISO timestamp) through a schema's JSON codec, used to read a field's traits without unpicking its AST.

## Query invariants

- **The `Expr` tree is the contract.** `Query` is a portable, dialect-neutral data tree that backends (SQL, an index, the in-memory `run`) walk; a new URL convention is a `QueryParams.Dialect`, never a new node shape. A new node needs an evaluator case, a `FilterFor` member, a `mapTree` case and a printer in every dialect (or a documented refusal).
- **`Option` fields are nullable columns.** Leaf values are the field's inner value (`valueSchema`); `None` or a missing field matches no comparison, membership or text test, not even `ne`; `Present` tests for `Some`.
- **`Relate` is `Edtf.relates` as data.** Its value is an `Edtf.DateOrPeriod` whichever of the two the field holds, so its codec is that schema, not the field's. A backend compares stored `Edtf.extent`s and must agree with `run`. The dialects name an operator by certainty and relation (`certainlyContains`; `internal/query/relate.ts`), which keeps it apart from the text `contains`.
- **Paths reach nested structs; relationships are `Exists`.** A dotted field path descends through structs (and `Option`s of them), never arrays; `run` reads it as SQL reads a nullable column. A related record is reached only through `Exists`, which `run` resolves with `resolve` (`embedded` by default). In `QueryParams.decode`, a path whose first segment names a declared relationship becomes an `Exists`, which is how the brackets dialect spells one; it prints an `Exists` only over a single test.
- **A dialect only reads and writes strings.** `QueryParams.decode` does what every dialect shares: aliases, unknown-field refusal, decoding each value through its field's `toCodecStringTree`, and the caller's `maxLimit` (no default cap). `decode(encode(query))` is the identity for every query a dialect can spell; the tests pin it.

## Dataflow invariants

`Dataflow` maintains `Query`s (and joins, aggregates and loops) incrementally, in the style of Differential Dataflow and DBSP; it imports `Query` and nothing else from the package. Its Z-sets and the sorted-window kernel are `src/internal/dataflow/zset.ts`.

- **The law is the spec.** For every operator, the changes a dataflow returns, summed over every step, equal the operator run from scratch over the inputs as they then stand (`Query.run` for `where` / `query`); `tests/Dataflow.test.ts` checks it as a property over random batches. A new operator gets a reference and a place in that law.
- **Only changes leave a step**, consolidated: a record at most once, never with a zero `diff`. A batch is simultaneous, so an insert and a retraction of one record cancel.
- **Records and keys compare with `Equal`** (structurally for plain objects), so they are immutable once inserted. Graph nodes compare by identity.
- **The graph is a description; state belongs to a run.** Building collections runs nothing; each `make` instantiates fresh operator state, so one graph can back many dataflows (and `stream` makes one per stream run).
- **`iterate` recomputes its fixed point per step, semi-naively, only when one of its inputs changed**, and emits the difference from the last one. That is DBSP's nested-loop evaluation, not Differential Dataflow's partially ordered timestamps (which would also reuse work across steps); moving to those is an implementation change, not an API one.
- **A window keeps ties in arrival order**, as `Query.run` keeps input order; the window's output is a multiset, so a record moving inside it emits nothing.

## Web-platform modules

### Web, Net, Observability, Negotiate

**Invariants.**

- **No SvelteKit, Alchemy or Cloudflare dependency**, at the type level included. Anything that needs a Worker binding lives in the consuming application; anything that needs `$app/*` lives in `effect-svelte`.
- **Allow-lists and predicates are parameters**: no viewer or session shape beyond "a viewer was resolved", no route names, no span names. `spanTracer` takes its allow-list; it is never a constant.
- **The stage is the caller's**: nothing here reads an environment (`stageNoindex` takes `indexable`). The one configuration read is `siteBase`, through the caller's ambient `ConfigProvider`, under the key and with the fallback origin the caller names; it is total (a missing, unreadable or invalid value yields the fallback), and the package ships no default host.
- **`logStructured` keeps the flat line shape** (`{"event":…}`), never Effect's logger envelope: the line shape is a stable output contract that log dashboards and queries key on.
- **The `Accept` `q` split and the weight are local.** Each `Accept` entry, trimmed and with empty `;` parts dropped, ends its media type at the first `q` parameter (RFC 9110 §12.4.2); what follows is an accept-extension. That prefix is parsed as a `MimeType` and handed to a `Representation`'s `acceptsParameters`; the weight is the first `q`, and an unparsable one reads as `1` (a malformed weight is a client bug, not a refusal). `Negotiate` carries no media type's rules (JSON:API's `ext` / `profile` rule is effect-jsonapi's, built on this module as a `Representation`), so it has no dependency on it.
- **The plain-`Promise` / plain-`Error` forms** (`assertAllowedUrl`, `fetchFollowingRedirects`) keep fixed message wording (the `UnsafeUrl` and `RedirectRejected` messages), stable because callers' tests pin it; the tests here pin it too. The tagged `cause` they carry is readable in the same realm only.
- **One request-metric accumulator per request, never per process.** `withRequestMetrics` builds a fresh `Metric.Counter` and `MetricRegistry` per call (a `Metric` caches its registry hooks on the instance, so a shared counter pins every request to the first one's registry); the `AsyncLocalStorage` that scopes it is created on first use, never at import. `countingProxy` invokes a counted method with the real client as `this`; it reads `methodNames` (any iterable) once into a `HashSet` and costs one `HashSet.has` per call, plus one `updateUnsafe` inside a scope.

**Terms.**

- **Header policy** — a pure `(headers: Headers.Headers) => Headers.Headers`. Composed, then applied once: `updateHeaders` (an `HttpServerResponse`), `updateWebHeaders` (a Fetch `Response`, cloned only on change) or `applyToWebHeaders` (in place).
- **Fetch adapter** — the boundary to the Fetch types a SvelteKit hook deals in: Effect's own `HttpServerRequest.fromWeb` / `HttpServerResponse.toWeb`, this package's header adapters, and the `*Web` pre-applied forms.
- **Route class** — `"locale-invariant" | "format-negotiated" | "negotiated"`: what decides a response's `Vary`. Classification is injected; the locale-invariant set ships as the default.
- **Verdict** — a `Negotiation` (`Data.TaggedEnum`): `Selected` (a `Representation`), `Fallback`, `NotAcceptable` (read) or `UnsupportedMediaType` (write), the last two carrying the refused `Representation`. Decided from the request line and headers alone.
- **Representation** — a caller-supplied `{ mediaType, servesPath?, acceptsParameters? }`: one thing the server can produce. `NegotiationOptions` lists them in priority order, `accept` for reads and `contentType` for writes.
- **Ranking** — whether a representation's `Accept` instance outranks (≥) every other media type the client offered (`q`; ties win, `q=0` refuses).

### Robots

**Invariants.**

- **`parse` never throws because the line grammar is total** (every string parses: a line that is not `field: value` becomes `None`, never a parse failure), **and `encode(parse(x))` is canonical**: unknown lines dropped, orphan rules dropped, `#` comments, CRLF. `productionBody` renders through `encode` so a served document always round-trips.
- **`isAllowed` strips the query string; `evaluateRobots` matches it.** `isAllowed` keeps the library's documented behaviour, which the acceptance suite pins; the crawler decision matches the query as RFC 9309 §2.2.2 does, so a site can disallow a `?tab=` path. Both strip the fragment.
- **Every non-production stage serves `NON_PRODUCTION_BODY`** whatever the policy says (ROBOTS-005); `robotsBody` takes `production: boolean`, never reads an environment.
- **The 500 KiB cap (RFC 9309 §2.5), the 24 h / 1 h TTLs (a directive change honoured within a day; an unavailable origin not probed on every check) and the 30 s crawl-delay cap (a hostile value cannot stall a batch) are this package's defaults**, exported as constants so a consumer's tests can pin them.
- **The checker takes the request header, the token and the cache** as parameters: no crawl-job shape, KV binding or stage name lives here.
- **Paths and patterns are compared percent-encoded alike** (RFC 9309 §2.2.2): non-ASCII as UTF-8 `%XX`, escaped unreserved characters decoded, hex upper-cased; an escaped `%2A` stays a literal, never a wildcard. An empty `Disallow:` is a rule line that matches nothing, so it ends a group.
- **One robots.txt load per origin at a time.** Concurrent checks share an in-flight load (run detached, so interrupting the first caller strands no one); parsed bodies are kept in an LRU (`parsedCacheSize`). A URL that does not parse is an `allowed: false` decision, never a defect.
- **Absent values are `Option`.** `RobotGroup.crawlDelay` is `Option<number>` and `getCrawlDelay` returns one; option members (`timeout`, `maxBytes`, `isRefusal`, `cache`, the TTLs, `matchQuery`, `comments`) are plain `?: T`.

**Terms.**

- **Product token** — the `User-agent:` name a group binds (`ExampleBot`), distinct from the **request header** (`ExampleBot/1.0 (+https://…)`). `makeRobotsChecker` takes both: `userAgentToken` selects the group, `userAgent` is sent.
- **Group selection** — RFC 9309 §2.2.1: every group whose token equals the crawler's (case-insensitive, the whole token: `Google` does not bind `googlebot`), else every `*` group, combined into one (rules concatenated, the first crawl delay); none means allowed. Both sides are reduced to their product token first (the leading `[A-Za-z_-]` run), so a version or comment on either side (`ExampleBot/1.0`) does not stop the match; a line with no token matches nothing. Never a substring match (`userAgent.includes(token)`): that would let `User-agent: bot` bind `Googlebot`. The README says so.
- **Failure posture** — RFC 9309 §2.3.1: 4xx / no file → no restrictions (`""`); 5xx, timeout, transport fault → unavailable (`ROBOTS_UNAVAILABLE_SENTINEL`, treated as disallow). `fetchRobots` never fails; it returns one of the three.
- **Cache seam** — `RobotsCache<R>`: per-origin `get` / `put` with a TTL, generic over its requirements. Persistent adapters (a Workers KV one, say) live in the consuming application, never here.

### Crawl

**Invariants.**

- **Every default leans towards the site.** robots.txt is always enforced (an unreadable one disallows, RFC 9309 §2.3.1); one request per origin at a time, at least a second apart end to start, longer for a `Crawl-delay` (capped at 30 s); a `429` / `503` pauses the whole origin for its `Retry-After` (capped) or 30 s. There is no switch that turns robots.txt off.
- **An identity must be contactable.** `Identity.make` refuses a `User-Agent` that does not start with the product token, or that names no URL or mailbox when no `From` is given.
- **Order of the layers is fixed** (`PoliteClient.make`): redirects outermost, followed by `Net.withSafeRedirects` (never `HttpClient.followRedirects`, whose policy is laxer), so every hop is SSRF-checked, scoped and robots-checked; then the cache (fresh hits are not paced); then retries; then pacing (each retry is paced and sees the pause); then identity, timeout and body cap. robots.txt is fetched identified, bounded and SSRF-checked per hop, but not paced.
- **Stores are ports.** `PacingStore` (`reserve` / `defer`, atomic per origin) and `HttpCacheStore` (`get` / `set` / `remove` by URL) ship in-memory only; a Durable Object, KV or Redis store lives in the consuming application. `CachedResponse` is plain data so any store can serialise it.
- **The cache is private (RFC 9111):** `s-maxage` is ignored, `no-store` on either side is never stored, `Vary: *` is never stored, `no-cache` always revalidates, a `304` refreshes the stored headers except the framing ones. A `206` or a `Range` request never touches the cache, and a response is stored only when it can be reused (fresh, or carrying a validator); a validator alone does not make a status storable. The memory store is an LRU bounded by entries and body bytes.
- **A global slot is held only while a request is in flight.** Per-origin pacing and pauses happen before it is taken, so one slow origin never starves the others; per-origin semaphores are ref-counted and dropped when idle.
- **Directives govern use, not fetching.** `X-Robots-Tag` and `<meta name="robots">` are parsed for the caller to honour; the client never refuses a fetch over them.
- **Bodies are read into memory under the cap**, so responses the client returns are already buffered; framing headers are rewritten to describe the bytes held.

### Sitemap

**Invariants.**

- **The rendered bytes are a stable contract.** `renderSitemap` joins with `""` after the XML declaration; `jsonFeedResponse` pretty-prints with two spaces; an absent `title` / `summary` is an omitted key, never `null`. The cached copies at the edge are those bytes, so a change here is a visible change in every consumer.
- **The JSON Feed is `JsonFeed`'s.** `buildJsonFeed` / `jsonFeedResponse` are an adapter: they map a `FeedEntry` (the SQL wire shape) to `JsonFeed`'s entry and build and serve with its functions, never a second serialiser. Every item carries `content_text` (the `summary`, else the `title`, else `""`), as JSON Feed 1.1 requires.
- **Escape XML at serialization**: resolve each `<loc>` as a URL first, then escape it and the optional `<lastmod>` as XML text. This preserves URL percent encoding and lets query separators round-trip through an XML parser.
- **A site path never leaves the canonical origin**: `Sitemap`, `RssFeed`, `AtomFeed` and `JsonFeed` take every entry, home and feed path as a `UrlPath`, which refuses `//host`, and put it on `base` with `UrlPath.on`. Image and attachment URLs, which may be absolute and off-site, keep plain `new URL`.
- **`lastmodOf` is a parse, never a clock read**; `None` means leave `lastmod` off the `SitemapUrl`, and `renderUrl` omits the element.
- **`purgeCacheTags` never fails**: a rejection or a `success: false` is one error-level event (`cache-purge.failed` / `cache-purge.rejected`), and the mutation that triggered it completes.
- **The stream form never materialises the enumeration**: `sitemapStream` renders each chunk of the source stream into one string (one `ReadableStream` chunk per `<url>` made Node's response assembly superlinear); the caller runs any database enumeration before the response is built, never inside the body stream.

**Terms.**

- **Entry** — a `SitemapUrl` / `FeedEntry`: a site-root-relative `path` plus what the document needs of the row. The map from a resource type to its route segment is the application's; nothing here knows a `posts` from a `people`.
- **Canonical origin** — the `base` every URL is resolved on: `PUBLIC_SITE_URL`, never the request origin (CANON-001 / DISC-011).
- **Low-churn document** — one the edge caches an hour (`LOW_CHURN_CACHE_CONTROL`, PERF-CACHE-002) and a mutation purges by `Cache-Tag`, rather than one regenerated per request.
- **Eligible type** — a resource type the documents enumerate; a write to one purges both tags whatever the row's visibility (a wasted purge over a missed one).

### RssFeed

**Invariants.**

- **Every piece of authored text and every URL is escaped** (`src/internal/xml.ts`), and characters XML 1.0 forbids (C0 controls other than tab/LF/CR, U+FFFE/U+FFFF, lone surrogates) are dropped: one stray control character must not make the document unparseable. `src/internal/xml.ts` is shared by `RssFeed` and `AtomFeed`.
- **The rendered bytes are a stable contract.** Elements are joined with `""` after the XML declaration, in a fixed order; an absent optional is an omitted element. Cached edge copies are those bytes.
- **Dates are values the caller passes (`DateTime.DateTime`), never a clock read.**
- **An item has a `title` or a `description`** (RSS 2.0 §item); `RssItem` is a union so an item with neither does not compile (`tests/rss-feed/index.types.ts`).
- **The `atom` and `content` namespaces are always declared**, so the opening bytes never depend on the items.

**Terms.**

- **Entry** — a site-root-relative `path` plus what the document shows of the row. The map from a resource type to its route segment is the application's.
- **Canonical origin** — the `base` every URL is resolved on: the configured production origin, never the request origin (CANON-001).
- **Low-churn document** — one the edge caches an hour (`LOW_CHURN_CACHE_CONTROL`, PERF-CACHE-002) and a mutation purges by `Cache-Tag` (the purge itself is `Sitemap`'s `purgeCacheTags`).

### AtomFeed

**Invariants.**

- **Every piece of authored text and every URL is escaped** (`src/internal/xml.ts`), and characters XML 1.0 forbids (C0 controls other than tab/LF/CR, U+FFFE/U+FFFF, lone surrogates) are dropped: one stray control character must not make the document unparseable. `src/internal/xml.ts` is shared by `RssFeed` and `AtomFeed`.
- **The rendered bytes are a stable contract.** Elements are joined with `""` after the XML declaration, in a fixed order; an absent optional is an omitted element. Cached edge copies are those bytes.
- **Dates are values the caller passes (`DateTime.DateTime`), never a clock read.**
- **Timestamps are RFC 3339 in UTC** (`DateTime.formatIso`), whatever zone the `DateTime` carries.
- **The feed's `updated` is required input**, never derived from the entries or a clock. An entry's `<id>` defaults to its absolute URL, so it is only as permanent as the path.

**Terms.**

- **Entry** — a site-root-relative `path` plus what the document shows of the row. The map from a resource type to its route segment is the application's.
- **Canonical origin** — the `base` every URL is resolved on: the configured production origin, never the request origin (CANON-001).
- **Low-churn document** — one the edge caches an hour (`LOW_CHURN_CACHE_CONTROL`, PERF-CACHE-002) and a mutation purges by `Cache-Tag` (the purge itself is `Sitemap`'s `purgeCacheTags`).

### JsonFeed

**Invariants.**

- **An absent member is an omitted key**, never `null` or `undefined`-valued: `compact` drops the `None` ones (the builders and the reader work in `Option`; `JsonFeed` itself stays the wire document, with native optional members), and its mapped parameter type makes the builder name every member of the output type once.
- **An item has `content_html` or `content_text`**, an author at least one of `name` / `url` / `avatar` (JSON Feed 1.1); the input types are unions so the invalid shapes do not compile (`tests/json-feed/index.types.ts`).
- **The reader is lenient and says so.** Only input that is not a JSON Feed at all (`InvalidJson`, `NotAnObject`, `NotAJsonFeed`) fails; everything it drops or repairs is a `JsonFeedDiagnostic`. A decoded item may lack both contents (reported, kept), so the content invariant above holds for built feeds, not parsed ones. A built feed decodes back to itself with no diagnostics (`tests/json-feed/parse.test.ts`).
- **The served bytes are 2-space pretty-printed**; changing the indent changes every cached copy.
- **Dates are values the caller passes (`DateTime.DateTime`), never a clock read**, emitted RFC 3339 in UTC.

**Terms.**

- **Entry** — a site-root-relative `path` plus what the document shows of the row. The map from a resource type to its route segment is the application's.
- **Canonical origin** — the `base` every URL is resolved on: the configured production origin, never the request origin (CANON-001).
- **Low-churn document** — one the edge caches an hour (`LOW_CHURN_CACHE_CONTROL`, PERF-CACHE-002) and a mutation purges by `Cache-Tag` (the purge itself is `Sitemap`'s `purgeCacheTags`).

### Feed, Opml

**Invariants.**

- **Readers, never writers.** `Feed` and `Opml` parse; rendering stays in `RssFeed`, `AtomFeed` and `JsonFeed`. They import `effect-xml` (an optional peer, so subpaths only) and `Feed` imports `JsonFeed`'s reader for JSON Feed, never a second one.
- **Lenient about content, strict about the document.** Only input that is not a feed (`InvalidXml`, `InvalidJson`, `UnknownFormat`; for OPML `InvalidXml`, `NotOpml`) fails; a missing or malformed member is `None` and, where something was dropped (an unreadable date, an item with no title, link or content), a `FeedDiagnostic` with its path.
- **Elements are matched by namespace**, never by prefix: Atom, RSS 1.0 / 0.90, `content`, Dublin Core, iTunes and Media RSS each by their namespace URI.
- **URLs are resolved**, against `xml:base` (nested, per RFC 3986) and then the caller's `base`; one that does not resolve is `None`.
- **Dates are parsed, never read from a clock**: W3CDTF first, then RFC 822 with its named zones (military letters read as UTC, as RFC 1123 advises).

### UriTemplate

**Invariants.**

- **The uritemplate-test suite is the acceptance test** (`tests/uri-template/fixtures/uritemplate-test`, Apache-2.0, vendored at a recorded commit; its `README.md` records the provenance). A failing case is a bug here. The one deliberate departure from the RFC 6570 ABNF, a `'` allowed in literals, is the suite's.
- **Parsing and expansion are total and synchronous**: `parse` and `expand` return `Result`s, never throw, never run an effect. `PrefixOnComposite` is the only expansion failure.
- **Expansion follows RFC 6570 Appendix A literally**: the operator table (`first`, `sep`, `named`, `ifemp`, `allow`), `null` / `undefined` / `[]` / `{}` as undefined, and prefixes counted in code points before encoding. An associative array expands in insertion order (JavaScript's, so integer-like keys come first).
- **Matching refuses at compile time, never guesses at match time.** `matcher` fails `Unmatchable` (with the expression's position) for every template outside the subset its doc comment lists; `match` only ever misses. The contract is the round trip: for a URL the template expanded, `expand(template, match(url))` reproduces it, checked over every uritemplate-test case inside the subset (`tests/uri-template/uri-template-match.test.ts`). `src/internal/uri-template/match.ts` holds the compiler.
- **`LinkHeader.parse` never fails** (RFC 8288 Appendix B): a malformed link-value is skipped; `rel`, `anchor`, `type`, `media`, `title` and `title*` keep their first occurrence; `hreflang` keeps every one. A target and an anchor are resolved only when a base is passed.
- **Registered relation types compare case-insensitively, extension types (URIs) exactly**: `rel` stores registered types lowercased.
- **No module-scope work**: the package is `"sideEffects": false`, so regular expressions are literals and the `TextEncoder` is made per call.

**Terms.**

- **Expression** — a `{…}` in a template: an operator and one or more variable specs.
- **Variable spec** — a variable name as written (pct-encoded octets included) and its modifier: prefix (`:n`) or explode (`*`).
- **Link-value** — one `<target>; params` element of a `Link` header.
- **Well-known suffix** — the path segment after `/.well-known/`, an RFC 3986 `segment-nz`.

### Langtag, LangtagRegistry

**Invariants.**

- **The root entry is well-formed, not valid; validity lives in `LangtagRegistry`.** `parse` checks the RFC 5646 §2.1 ABNF only: no registry lookup, no `Preferred-Value` mapping (`iw` stays `iw`), no duplicate-variant or duplicate-singleton check. `LangtagRegistry`'s `isValid` (§2.2.9) and `canonicalize` (§4.5) are the only places that consult the IANA Language Subtag Registry, so a consumer that never imports `LangtagRegistry` never bundles its ~45 KB snapshot.
- **The registry snapshot is generated, never hand-edited.** `src/internal/langtag/registry-data.ts` comes from `scripts/generate-language-subtag-registry.mjs` (from IANA, or a copy with its provenance passed as `--source`); its header records the source and `File-Date`, which `registryDate` exports. The data is space-delimited string literals, pure declarations under `"sideEffects": false`, looked up by substring (no `Set` built at import).
- **A `LanguageTag` is canonical-case by construction**, so tag equality is `===`. The `LanguageTag` schema rejects a well-formed tag in the wrong case; only `LanguageTagFromString` (and `parse`) canonicalise.
- **Grandfathered tags are matched before the `langtag` production** (§2.1): `zh-min-nan` is grandfathered even though it also parses as language + extlangs, and has no parts.
- **Matching works on the caller's strings and returns the caller's values**, case-insensitively, without parsing them: a branded or literal-typed tag comes back as the same type.
- **Lookup truncates the range, never the tag** (RFC 4647 §3.4): `de` does not reach an available `de-DE`. A fallback chain such as CSL's `de-AT` → `de-DE` is the consumer's policy, built on `lookup`.
- **A malformed `q` reads as `1`** in `AcceptLanguage.parse`, as in `Web`'s `Negotiate`: a malformed weight is a client bug, not a refusal. A `q=0` range refuses every tag it basic-matches in `negotiateLanguage`.

**Terms.**

- **Language tag** — a BCP 47 tag (`en-GB`, `zh-Hant-TW`, `x-private`, `i-klingon`).
- **Language range** — a pattern in a user's priority list: basic (`de-CH`, `*`) or extended (`de-*-DE`, RFC 4647 §2.2).
- **Priority list** — ranges in preference order; for `Accept-Language`, ordered by `q`, ties in header order.
- **Canonical case** — RFC 5646 §2.1.1: lowercase, region uppercase, script title-case, everything after a singleton lowercase.

### Css

**Invariants.**

- **The css-parsing-tests suite is the behavioural spec.** `tests/css/fixtures/css-parsing-tests/` vendors it (CC0, commit pinned in its README); every syntax and colour vector must pass through the converters in `tests/css/syntax.test.ts` and `tests/css/color.test.ts`. It pins the edition the parser follows: the 2021 Syntax 3 candidate recommendation, plus the 2014 `unicode-range`, attribute-matcher and `||` tokens.
- **The tokenizer and parser are transcriptions.** `src/internal/css/tokenizer.ts` and `src/css/syntax.ts` follow the specification's consume-* algorithms step for step over a cursor; the imperative loops are the algorithm as written (file-level lint disables say so). Restructure them only with the suite green.
- **Errors are recovered from and reported in place**: a list parse yields `SyntaxError` items (`empty`, `invalid`, `extra-input`) with the code-point offset in the preprocessed input; an unterminated string or URL token is flagged `unterminated`. Nothing throws.
- **WPT `color-mix()` vectors** (`tests/css/fixtures/wpt-color-mix.json`, recorded from `css/css-color/parsing`: valid, invalid and computed) run in `tests/css/color-mix.test.ts`; only the `calc()` / `var()` ones are set aside, and the counts left are pinned. `Color.resolve` computes a mix through `src/internal/css/mix.ts` (interpolation) and `src/internal/css/spaces.ts` (every interpolation space to and from XYZ D65; inverse matrices as literals).
- **Colour serialisation is today's CSS Color 4 / 5**: named colours print their name; hex, `rgb()`, `hsl()` and `hwb()` print `rgb(r, g, b)` / `rgba(…)` with integer channels, except that a `none` channel keeps `color(srgb …)` (from `rgb()`) or `hsl()` / `hwb()`; `lab()`-family lightness is clamped at parse time; Lab-family and `color()` keep their space; numbers print with at most six decimals. The WPT vectors pin it (`tests/css/color-valid.test.ts`, `tests/css/color-mix.test.ts`), with each file's pass count pinned; only `calc()` / `var()` vectors are set aside. The css-parsing-tests colour vectors pin the 2021 edition, so `tests/css/color.test.ts` checks them for parsing only: each input must parse to the same colour as its expected serialisation. `toSrgb` does not gamut-map.
- **Serialisation round-trips**: parsing `Serialize.componentValues` output gives back the component values it was given, less comments and whitespace runs; `tests/css/serialize.test.ts` checks it over every suite input.
- **Nothing runs at import** (`"sideEffects": false`): tables and matrices are literals.

**Terms.**

- **Component value** — a preserved token, a function or a simple block (§5).
- **Preprocessed input** — the input after §3.3 (CR, FF and CRLF to LF; NUL and lone surrogates to U+FFFD); `SyntaxError` offsets count its code points.

### Encoding and its CJK indexes

**Invariants.**

- **The label table and the bundled index are generated data, never edited by hand.** `src/internal/encoding/labels.ts` is the Encoding Standard's `encodings.json`; `src/internal/encoding/single-byte.ts` its `index-<name>.txt` files (each entry names its file and identifier). The label test checks every entry against the runtime's own `TextDecoder`; `tests/encoding/encode.test.ts` checks the tables against the web-platform-tests single-byte vectors, on this runtime and on one whose `TextDecoder` knows only UTF-8.
- **A single-byte encoding always decodes from its bundled index, never the runtime's `TextDecoder`**: Node's ICU disagrees with the standard on five of them (`IBM866`, `KOI8-U`, `windows-874`, `windows-1253`, `windows-1255`).
- **Decoding is fatal by default.** Malformed input fails with `DecodeError`, never U+FFFD, unless the caller passes `fatal: false`.
- **A `DecodeError`'s offset is exact for every encoding.** A fatal decoder runs a shadow backend in lockstep, fed only accepted input; on a failure the shadow is fed the failing chunk a byte at a time. Only fatal decoding pays for the shadow, and only the failing chunk is fed byte-wise. Offsets count from the start of the input, a BOM included; a sequence cut short by the end of input reports the input's length.
- **`"sniff"` is the standard's "decode"**: a BOM overrides the requested encoding and is removed by the decoder here (the backend is built with `ignoreBOM: true`), so a second BOM survives as U+FEFF. `"strip"` leaves the requested encoding's own BOM to `TextDecoder`.
- **Encoding is fatal by default** (`EncodeError { encoding, offset, codePoint }`, the offset in UTF-16 code units); `errorMode: "html"` writes `&#N;`. A lone surrogate encodes as U+FFFD; a stream keeps a trailing high surrogate for the next chunk. `replacement` and UTF-16 have no encoder (the standard's `getOutputEncoding` maps them to UTF-8).
- **Each stream run gets its own decoder or encoder** (`Stream.unwrap`), so a `decodeStream` or `encodeStream` can be run twice.
- **The CJK tables never reach the main entry.** `src/Encoding<Name>.ts` holds each opt-in index as generated literal data (`index-<name>.txt`, identifier in a comment); the main entry imports only their type. A provided table set wins over the runtime's `TextDecoder`, as the single-byte tables do. An encoder builds its reverse index (an `Int32Array` over the Basic Multilingual Plane) once per `encode` call or stream run.
- **Nothing runs at import** (`"sideEffects": false`): the bundled tables are string literals, and backends are built on first use.

**Terms.**

- **Label** — any of the 228 strings that name an encoding (`latin1`, `utf8`, `sjis`).
- **Encoding name** — one of the 40 canonical names (`windows-1252`, `UTF-8`, `Shift_JIS`).
- **Backend** — one encoding's chunk decoder: a bundled single-byte table, the runtime's `TextDecoder`, or `replacement`.
- **Error mode** — what an encoder does with an unmappable code point: `fatal` or `html` (§4.1).

### Mime

**Invariants.**

- **The specifications' algorithms are transcribed, and the web-platform-tests vectors pin them.** `tests/mime/fixtures/` vendors `mimesniff/mime-types/resources/*.json`, `fetch/data-urls/resources/*.json` and the `mimesniff/media/` and `mimesniff/sniffing/` resources (BSD-3-Clause, provenance in its README); every vector must pass. Where the specification's text is self-evidently wrong (§6.2.3's MP3 frame-size tables keyed on `version & 1`, its `s - length`), the code follows what the algorithm describes, says so beside it, and a vector pins it. Refresh them by fetching, never by editing.
- **A parsed `MimeType` is normalised**: type, subtype and parameter names lower-case, parameters in first-appearance order and unique (first value wins). Values keep their case; `serialize` quotes a value that is empty or not a token.
- **The sniffing tables are literals**, so nothing is built at import (`"sideEffects": false`). Each row's `name` is its row in the specification.
- **Custom signatures never override a specific standard pattern**: `sniff` tries them only where the standard found nothing specific — over a generic container match (`GENERIC_CONTAINERS`: `application/zip`) and before the text-or-binary fallback — so a format library refines `application/zip` or `text/plain` without shadowing what the standard already identifies.
- **The extension table is curated, not mime-db.** Add an entry only for a format a consumer here needs; `extend` is the hook for the rest. The first extension listed for a type is the one `extensionFor` returns.

**Terms.**

- **Essence** — `type/subtype`, without parameters.
- **Supplied type** — the type a resource arrived with (a `Content-Type`); **computed type** — what `sniff` decides.
- **Signature** — `(bytes) => Option<string>`: a custom detector for an unknown resource.
- **Scriptable** — HTML, XML and PDF, which `sniff` detects in an unknown resource only while `scriptable` is not `false` (the specification's sniff-scriptable flag).

### TextAnchor

**Invariants.**

- **The selector schemas are the Web Annotation Data Model's JSON-LD**, member for member: a decoded selector encodes back to the JSON it came from (the specification's §4.2 examples pin it). They are interfaces of the schemas' names because `refinedBy` makes them recursive.
- **Offsets are Unicode code points**, never UTF-16 code units (JavaScript indices) or UTF-8 bytes (`Str`): `src/internal/text-anchor/offsets.ts` converts, and approximate matches are moved off the middle of a surrogate pair.
- **Anchoring order is fixed**: a position whose slice equals the quote, then the best-scoring exact quote (always accepted), then the best approximate match within `maxErrorRate` edits scoring at least `minScore`. Scores follow Hypothesis's weights (quote 50, prefix 20, suffix 20, position 2). A miss is an `AnchorError`, never a guess below the threshold.
- **Plain text only.** Selectors that need a DOM or a document (`CssSelector`, `XPathSelector`, `FragmentSelector`, `SvgSelector`, `DataPositionSelector`) are ignored here; the adapters (effect-platform-browser's `TextSelection`, effect-richtext) follow them and hand the text inside to `anchor`. The adapters must build the same plain text for one passage, so a selector anchors in both.
- **The kernels are plain loops** (`src/internal/text-anchor/`, lint allowance scoped to it): Sellers' edit distance with Ukkonen's cut-off, each cell carrying the start of its alignment. A property test checks them against a brute force.

### Har

**Invariants.**

- **The schema is HAR 1.2's**, members optional where the specification says so (`Schema.optionalKey`), and the reader is lenient only about what HAR allows: unknown members (the `_` custom fields) are dropped, nothing else is repaired. A decoded document encodes back to itself.
- **A recording never holds a secret by default.** Headers and query parameters are redacted through Effect's own `Headers.CurrentRedactedNames` and `UrlParams.CurrentRedactedNames` (from effect 4.0.5, hence the peer floor), written as `"<redacted>"`; cookies are not parsed out of their headers (`cookies` is empty).
- **Recording never changes the exchange.** `recordClient` returns the response it received (its body buffered, then served again); `recordServer` never reads the request body, which the handler owns.
- **Replay matches method and URL exactly**, query included, first entry wins; a miss is a `TransportError`, never a made-up response.

### Warc

**Invariants.**

- **The reader is strict about framing and lenient about content.** A record is `WARC/1.0` or `WARC/1.1`, `name: value` fields (continuation lines folded), a decimal `Content-Length` and a block followed by CRLF CRLF; anything else fails `WarcError` with the byte offset of the record, or of the missing terminator. The other mandatory fields (`WARC-Record-ID`, `WARC-Date`, `WARC-Type`) are the writer's job, not checked on read. A header block is looked for in the first MiB.
- **`decodeStream` holds at most one record's bytes** (plus the chunk that finished it), never the file, and emits each record as it completes; it reads only once a record's length is known to have arrived. Its offsets count from the start of the stream.
- **`encode` writes `Content-Length` from the block**, whatever the fields say, so a record it writes always reads back.
- **No compression, no digests.** A `.warc.gz` is one gzip member per record, the caller's to add or strip; `WARC-Block-Digest` / `WARC-Payload-Digest` are the caller's to compute.
- **A recorded exchange is a `response` record and then a `request` record** joined by `WARC-Concurrent-To`, with `Har`'s redaction. The HTTP block holds the body as recorded (decoded by `fetch`), so the framing headers (`Content-Encoding`, `Transfer-Encoding`, `Content-Length`) are rewritten to match it; a body not recorded is marked `WARC-Truncated: unspecified`.

### Wacz

**Invariants.**

- **The specification is 1.1.1; the reader also takes what the Webrecorder tools write.** `py-wacz` leaves out an empty `pages/pages.jsonl`, spells `mainPageURL` and writes index numbers as strings; Browsertrix streams stored files whose sizes are only in the ZIP's central directory. So `internal/wacz/zip.ts` reads by the directory, which `effect/encoding/Zip`'s decoder does not; the writer is Effect's encoder.
- **Everything the manifest lists is checked on open**, against its size and hash, and the manifest against its digest file when there is one. Two files at one path are refused, so no two readers can disagree on a file. `signedData` is not checked.
- **Nothing uncompresses past a bound**: a file to the size the archive claims, itself within `maxFileBytes`, and an index block or record to `maxFileBytes`.
- **`write` gives each record its own gzip member** in a stored file, so a record is readable by its range alone, and writes a plain `index.cdx`, which `wabac.js` loads (it ignores a `.cdx.gz` with no `.idx`). Keys follow the CDXJ specification: `www.` stays and the query is not sorted.

## AI service abstractions

They follow the AI provider conventions (extensionless relative imports, the scoped lint relaxations in the root `vite.config.ts`), but their option members follow the package rule: options-object settings are `x?: T`, and `ProviderResponse` fields and response-model fields a provider may not report are `T | undefined`, as in `effect/ai`'s own `EmbeddingModel` (a required key in `ProviderResponse`, `Schema.optional` in the `Schema.Class` models), so they combine with upstream models without conversion; their exports carry `@since` the effect-ext release they first ship in (0.1.0; 0.5.0 for `Speaker` and `Dictation`). Their tests are `tests/ai/`.

The provider-neutral half of the AI family: the AI service abstractions `effect/ai` lacks (`RerankerModel`, `ClassifierModel`, `DocumentParseModel`, `SpeechModel`, `ImageModel`, `ModerationModel`, `MultimodalEmbeddingModel`, `VoiceConversionModel`, and the on-device `Speaker` and `Dictation`; speech-to-text is `effect/ai`'s own `TranscriptionModel`), each written as if it could merge into `effect/ai`, and `AiProvider`, the failure mapping and payload helpers the provider packages share (one copy, so a fix lands once). No provider code.

### Boundary

The eleven `src/<Module>.ts` files (`aiModules` in `vite.config.ts`, `aiModuleFiles` in the root one). They import `effect` only, never another effect-ext module, except that `DocumentParseModel` and `MultimodalEmbeddingModel` import `Mime` (media types and `data:` URLs); the provider packages (`effect-ai-cohere`, `-voyage`, `-elevenlabs`) and `effect-ai-cloudflare` import them by subpath. Each is a subpath export and a namespace on the `.` barrel. A new module adds its `exports` entry, its name to `aiModules` (and the root `aiModuleFiles`, the coverage glob and `.fallowrc.json`'s `ignoreExports` list), its barrel line and a section in the README table.

### Invariants

- **Every module mirrors `effect/ai`'s `EmbeddingModel`**: a `Context.Service` tag keyed `@thomasfosterau/effect-ext/<Module>`, a `Service` interface, caller `*Options` vs normalised `ProviderOptions` / `ProviderResponse`, `Schema.Class` response and usage models, and a `make(...)` that validates the provider's result and runs each operation in a `<Module>.<operation>` span carrying `gen_ai.operation.name`, a `TypeId` brand with an `isX` guard, an accessor per operation, and `metadata` (`Response.ProviderMetadata`) on every response. `RerankerModel.ts` is the reference.
- **`DocumentParseModel` refuses before it asks**: `make` takes what a provider `accepts` (media types, bytes, URLs, page selection, images), so a call outside it is an `InvalidUserInputError` and no request is sent. Pages count from 0.
- **`MultimodalEmbeddingModel` refuses before it asks**: `make` takes what a provider `accepts` (media types, bytes, pixels, URLs), so a part outside it is an `InvalidUserInputError` and no request is sent. A provider adds only the checks `Accepts` cannot state. `internal/image-size.ts` reads an image's size from its header, never decoding it, and gives `None` for anything it cannot read.
- **Operations fail only with `AiError`.** A provider result that breaks the contract (an out-of-range or duplicate rerank index, a missing classification, a label outside the caller's set, a moderation score outside `[0, 1]`, empty audio, a dictation reading with a negative or fractional `index`) fails with an `AiError` whose reason is `InvalidOutputError`, never a defect.
- **Empty input never reaches the provider**: `rerank` with no documents, `classify` / `moderate` with no inputs return an empty response without calling it, and `Speaker.say` with blank text succeeds without calling it.
- **`Speaker` and `Dictation` are the on-device pair.** They play and hear live audio, so their results are effects and streams rather than `Schema.Class` responses (`Dictation` streams `effect/ai` `TranscriptionModel.SegmentUpdate`s, one segment per phrase); the browser adapters live in `effect-platform-browser`'s `LiveSpeech`, which depends on this package.
- **`fromLanguageModel` adapters reuse `make`.** `ClassifierModel.fromLanguageModel` and `ModerationModel.fromLanguageModel` prompt through `LanguageModel.generateObject` and feed the decoded value through the same `make` validation as a native provider.
- **No upstream re-export.** The barrel does not re-export `effect/ai`, and `tests/ai/barrel.test.ts` pins that no abstraction's name exists upstream. One that ever does is the signal to adopt upstream and drop the local module.

## Evals

It follows the AI provider conventions, as the AI abstractions do, except the option members: `x?: T` in options objects, `Option.Option<T>` in results (`Result.MetricAggregate.summary`, `ExtractThenClassify.Verdict.reason`). Types that mirror a wire schema's decoded type (`GEvalCase`, `RagCase`) are `Pick`s of it rather than hand-written `| undefined` members; its exports carry `@since 0.1.0`. Its tests are `tests/evals/`.

The Effect-native LLM evaluation toolkit: goldens, eval cases, scorers, thresholds and metrics; a runner with trials, bounded concurrency, retry and a content-hashed cache; reporters; ranking, G-Eval and RAG metrics; and the `effect-evals` CLI that discovers and runs `*.eval.ts` files.

### Boundary

Everything under `src/evals/` (one subpath per module under `./evals/`, listed in `evalsModules` in `vite.config.ts`, plus the `./evals` barrel `src/evals/index.ts`) and the bin `bin/effect-evals.js`. Imports `effect` only, and nothing from the rest of effect-ext but `src/internal/xml.ts` (for JUnit); `@effect/platform-node` is imported by `src/evals/cli/main.ts` alone. Builds `dist/evals/cli/main.js` beside the subpaths (not exported). `src/evals/cli/` and `src/evals/index.ts` are excluded from docgen.

### Invariants

- **Node type-strips a consumer's `*.eval.ts` files**, and the toolkit's relative imports carry `.ts`, as the rest of effect-ext's do (`erasableSyntaxOnly` is on workspace-wide).
- **The bin is a flagless launcher with exactly one hop**: `bin/effect-evals.js` re-execs `node --disable-warning=ExperimentalWarning --import <loader.mjs> dist/evals/cli/main.js …argv`, flags as literal argv, never `NODE_OPTIONS` or tsx. The CLI runs as built JavaScript because Node refuses to type-strip under `node_modules`; only the consumer's own `*.eval.ts` files are type-stripped. Never `--no-warnings` (it hides every warning, #81). `bin/**` and `src/evals/cli/loader.mjs` (shipped in `files`) run before any Effect runtime exists, hence their lint override.
- **Credential gating**: an eval file whose `layer` fails with a `Config.ConfigError` is reported as skipped, never failed (`Runner.isConfigError`). The CLI sets `process.exitCode = 1` only when an executed suite misses its threshold, a file fails to run, or `--fail-on-regression` finds a regression.
- **Retry only a retryable `AiError`** (`isRetryable`); any other failure is a typed trial error. A metric that fails is `Errored`, distinct from a `Scored` miss; `ignoreErrors` decides whether it drops out of the aggregate or fails the case.
- **The cache key is data, never code**: a SHA-256 (`crypto.subtle`) of the canonicalised golden, task `id`, metric name, `judgeModelId` and trial. Canonicalising yields `Schema.Json` with sorted keys and writes what `JSON.stringify` would (a value JSON cannot spell is an omitted key, or `null` in an array), plus explicit `__date` / `__map` / `__set` / `__bigint` forms; the pinned-digest test guards existing keys. Changing a task's or metric's behaviour means bumping its `id` / name.
- **A reporter never fails the run**: `terminal` and `json` catch their own errors and log a warning.
- **Usage is read from responses, not providers**: `Usage.collect` provides `effect/ai`'s `CurrentSpanTransformer`, calling the one it shadows, around each task and metric trial, outside the retries. A price is always the caller's (`Usage.Pricing`).
- **A baseline is a JSON report**: `Baseline`'s schemas decode a subset of what `Reporter.json` and the CLI write, so changing `suite`, `golden`, `passed`, `metric` or `summary.mean` there breaks stored baselines.
- **A failed retrieval query is not a zero**: it lands in `taskFailures` and is excluded from every mean; `runRetrievalSuite` is sequential by default and truncates an over-returning port to `k`.

### Terms

- **Golden** — the static, hand-authored case: input, optional expected output, context. **Eval case** — a golden plus the actuals a run produced (`output`, `retrievedContext`, `toolCalls`, `usage`); scorers read eval cases, never bare goldens.
- **Metric** — `{ name, scorer, threshold }`, the unit the runner executes; a **trial** is one end-to-end run of the task and every metric for a case.
- **Eval file** — a `*.eval.ts` default-exporting `{ suites, layer, options? }` (`EvalFile.EvalFile`).
- **Retrieval port** — the consumer-supplied `{ id, retrieve(query, { limit, golden }) }` a retrieval suite measures; its `id` is part of the cache key, and `golden` is the case (a `RetrievalGolden` or a richer golden extending it) for per-case narrowing.

## AsyncAPI

`AsyncApi` describes Effect contracts as AsyncAPI 3 documents, as `effect/http`'s `OpenApi` does for `HttpApi`; `SocketApi` is the contract for a plain socket endpoint, and its typed connections over an Effect `Socket`. `@thomasfosterau/effect-asyncapi-generator` reads the documents back into source. Their tests are `tests/asyncapi/`.

### Invariants

- **The document describes the wire.** Every payload is the JSON Schema of `Schema.toCodecJson` of its schema, which is also what `SocketApi`'s connections send; a class's encoded side takes the class's name (`User`, not `UserEncoded`) unless the key is taken. Shared schemas are compiled together into one `components.schemas`, and structurally equal definitions are merged.
- **`fromRpcGroup` describes Effect RPC's JSON protocol**, not an abstraction of it: per RPC a `Request`, an `Exit` and (streams) a `Chunk` message, correlated by request id, and the control messages (`Ack` only when something streams, `Interrupt`, `Eof`, `Ping`/`Pong`, `Defect`). `x-effect-rpc` on each operation carries the tag, stream flag and payload / success / error schemas, which is what the generator rebuilds an `RpcGroup` from.
- **A clean close (code 1000) ends a `SocketApi` connection's stream**; any other close or undecodable message fails it.
- **Every reference in a generated document resolves within it** (`tests/asyncapi/AsyncApi.test.ts` checks them all).
