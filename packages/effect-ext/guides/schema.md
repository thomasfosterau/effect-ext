# Schema

URLs whose scheme, host, port, credentials and path are part of their type, the update tri-state reader, Schema issue to RFC 6901 JSON Pointer walk, bounded pagination and id-list codecs, branded UUID ids and slugs, exact literal-union tuples, branded strings (email addresses, origins, base64, phone numbers), and AST / decode-probe introspection. No JSON:API, Drizzle or application vocabulary: the prefixes, caps and reserved words an application needs are parameters, never defaults. `OptionalKey` (optional keys under `exactOptionalPropertyTypes`) is here too.

## TriState

A partial-update field says one of three things: **absent** (carry the stored value forward), **`null`** (clear it), **a value** (set it). Folding the first two together — `col: input.col ?? null` — is silent data loss.

| Field schema | Decoded: absent | `null` | value |
| --- | --- | --- | --- |
| `TriState.clearable(X)` = `optionalKey(OptionFromNullOr(X))` | key absent | `Option.none()` | `Option.some(v)` |
| `TriState.clearableNullOr(X)` = `optional(NullOr(X))` | key absent | `null` | `v` |

Never use `Schema.OptionFromOptionalNullOr` for an update field: it decodes absent and `null` alike, so every omitted field becomes a clear.

**Separating readers** — for write paths:

- `TriState.read(field)` / `TriState.readNullOr(field)` → a `TriState<A>`: `CarryForward` | `Clear` | `Assign<A>`; fold it with `TriState.match({ onCarryForward, onClear, onAssign })`.
- `TriState.toNullOr(field)` converts the `Option` encoding to the nullable one (`undefined` / `null` / value); `TriState.toNullOrFields(input)` does it for every `Option`-valued field of a decoded update input at once, keeping absent keys absent — so an `Option`-encoded input feeds a SQL `SET` map built from its own keys in one call: `updateSetMap(TriState.toNullOrFields(input), writable)` (effect-drizzle-ext's `./update`).

```ts
import { Option, Schema } from "effect";
import { TriState } from "@thomasfosterau/effect-ext";

const UpdateNote = Schema.Struct({ id: Schema.String, summary: TriState.clearable(Schema.String) });
const input = Schema.decodeUnknownSync(UpdateNote)({ id: "n1", summary: null });

TriState.read(input.summary); // { _tag: "Clear" }
TriState.toNullOr(input.summary); // null  — a clear, not a carry-forward
```

**Folding readers** — for side effects only (insert a document only when one is _set_, re-check a slug only when it changes):

- `TriState.suppliedValue(field?: Option<A>): Option<A>` — the `Option` encoding.
- `TriState.suppliedNullOr(field: A | null | undefined): Option<A>` — the nullable encoding.

Both map "absent" and "clear" to `Option.none()`. Never use them to compute a column value.

`readNullOr` and `suppliedNullOr` refuse an `Option` at compile time: an `Option`-encoded field read as a nullable one would turn a clear into an assignment.

## MergePatch

JSON Merge Patch ([RFC 7396](https://www.rfc-editor.org/rfc/rfc7396)): a patch shaped like the document it changes — an absent member is left alone, `null` removes a member, anything else replaces it.

- `MergePatch.apply(document, patch)` — the patched document.
- `MergePatch.diff(from, to)` — the patch that turns `from` into `to`, or `Option.none()` when there is none (a patch can't set a member to `null`, since `null` means "remove").
- `MergePatch.fromStruct(schema, { rejectNull? })` — the schema of a patch for the documents a struct describes. An absent member stays absent, `null` decodes to `Option.none()` and a value to `Option.some(value)`, which `TriState.read` reads. A member that is itself a struct (or an optional or nullable one) takes a patch in turn; anything else is replaced whole. RFC 7396 lets a patch remove any member; `rejectNull: true` refuses it for one the document requires.

```ts
import { Option, Schema } from "effect";
import { MergePatch } from "@thomasfosterau/effect-ext";

MergePatch.apply({ title: "Hello", draft: true }, { draft: null }); // { title: "Hello" }
MergePatch.diff({ title: "Hello", draft: true }, { title: "Hi" }); // Option.some({ title: "Hi", draft: null })
MergePatch.diff({ a: 1 }, { a: null }); // Option.none() — no patch can set a member to null

const Note = Schema.Struct({ title: Schema.String, summary: Schema.optionalKey(Schema.String) });
const NotePatch = MergePatch.fromStruct(Note);
Schema.decodeUnknownSync(NotePatch)({ summary: null }); // { summary: Option.none() }
MergePatch.apply(
  { title: "Hello", summary: "Hi" },
  Schema.encodeSync(NotePatch)({ summary: Option.none() }),
); // { title: "Hello" }
```

A patched document can still break a rule about the whole of it, so decode it with the document's own schema before you store it.

When to use which: `TriState` for hand-picked clearable fields on a typed update input, `MergePatch.fromStruct` for a patch with the shape of a whole schema, `MergePatch.apply` and `diff` for any JSON document — a REST API's PATCH body, a stored JSON column, a config file.

## Issues

- `Issues.pathToJsonPointer(path)` — an RFC 6901 pointer (`~` → `~0`, `/` → `~1`; `[]` → `""`).
- `Issues.leaves(issue)` — a `SchemaIssue` tree flattened to `{ path, issue }` leaves: `Pointer` extends the path, `Composite` and a non-empty `AnyOf` fan out, `Filter` / `Encoding` unwrap, anything else (and an empty `AnyOf`) is a leaf. Each leaf also carries `describedBy`: for a message-less `InvalidValue`, the nearest enclosing `Filter` when it wraps the leaf directly (a built-in check) or states a `message` of its own (a struct-level check that points its failure at a field, `{ path: ["b"], issue }`); `Option.none()` otherwise.
- `Issues.message(leaf)` — the leaf's message from Effect's default formatter, formatted from `describedBy` when present, so the check's expectation or `message` survives.
- `Issues.pointers(issue, { prefix })` — each leaf as `{ pointer, tag, message, issue }`, with `message` from `Issues.message`: a built-in check's failure (`isMinLength(3)`) keeps its expectation ("Expected a value with a length of at least 3"), and a struct-level check pointed at a field keeps its `message`.

```ts
import { Effect, Option, Schema } from "effect";
import { Issues } from "@thomasfosterau/effect-ext";

const failure = Schema.decodeUnknownEffect(Schema.Struct({ name: Schema.String }))({}).pipe(
  Effect.flip,
  Effect.runSync,
);
Issues.pointers(failure.issue, { prefix: Option.some(["data", "attributes"]) });
// [{ pointer: "/data/attributes/name", tag: "MissingKey", message: "Missing key", issue }]
```

The envelope is yours: a JSON:API error object is `{ status, code: tag, detail: message, source: { pointer } }` (omit `source` when `pointer` is `""`).

## Bounded

The cap is always yours: there is no default page cap. Optional option members take an `Option` (`maxLength: Option.some(3)`); omit the key for the default. The exports shared with effect-jsonapi's `FlatQuery` (`PageOffset`, `pageLimit`, `pagination`, `DefaultedPagination`, `RequiredPagination`, `idList`, `IdList`, `DEFAULT_MAX_ID_LIST`) keep its names, defaults and messages. Its option objects differ: optional members are `Option`-valued here, and the required window is `requiredPagination` rather than `defaultLimit: false`.

- `Bounded.NonNegative` — a finite number `>= 0`.
- `Bounded.pageLimit(maxLimit)` — a positive integer `<= maxLimit`; `Bounded.PageOffset` — a non-negative integer.
- `Bounded.pagination({ maxLimit, defaultLimit? })` — the `{ offset, limit }` fields, both optional on the wire and decoded to `0` / `defaultLimit` (`DEFAULT_PAGE_LIMIT`, 50, when omitted). `Bounded.requiredPagination({ maxLimit })` — the same window with both keys required. website and gardeneria: `requiredPagination({ maxLimit: 1000 })` (their `ListInput`) or `pagination({ maxLimit: 1000 })` (their `PaginationInput`); preferenceflow: `pagination({ maxLimit: 100 })`.
- `Bounded.idList({ maxLength?, dedupe? })`, `Bounded.IdList` — a comma-separated list of UUIDs (or the repeated-key array `UrlParams.toRecord` produces), non-empty, at most `DEFAULT_MAX_ID_LIST` (100) as sent. Repeats are kept unless `dedupe: Option.some(true)`.

```ts
import { Schema } from "effect";
import { Bounded } from "@thomasfosterau/effect-ext";

const ListPeople = Schema.Struct({
  ...Bounded.pagination({ maxLimit: 100 }),
  ids: Schema.optional(Bounded.IdList),
});
Schema.decodeUnknownSync(ListPeople)({}); // { offset: 0, limit: 50 }
```

## Ids

- `Ids.Uuid` — a string that parses as a UUID.
- `Ids.make(brand)` — `Uuid.pipe(Schema.brand(brand))`; `Ids.refine(parent, brand)` stacks a child brand (a `PersonId` is an `EntityId`, not the other way round). Brands are `Type`-side only; the wire stays `string`.
- `Ids.SLUG_PATTERN` — lowercase kebab-case. `Ids.slug({ maxLength?, reserved? })` — 1 to `maxLength` (default 200) characters of it, not a reserved path segment; `Ids.Slug` is `slug()`. `Uuid`, `SLUG_PATTERN`, `slug` and `Slug` match effect-jsonapi's `FlatQuery`, messages included; `slug`'s options are `Option`-valued here. website / gardeneria's node slug is `Ids.slug({ reserved: Option.some(["create", "edit", "search", "new", "delete"]) })`.

## LiteralExact

- `LiteralExact.tuple<U>()(values)` — compiles only when `values` names every member of `U` and nothing else; returns `values` typed as the literal tuple.
- `LiteralExact.literals<U>()(values)` — the same check, returning `Schema.Literals(values)`.
- `LiteralExact.Missing<U, T>` — the members of `U` a tuple `T` omits.

```ts
import { LiteralExact } from "@thomasfosterau/effect-ext";

type Status = "draft" | "published" | "archived";
export const STATUSES = LiteralExact.tuple<Status>()(["draft", "published", "archived"]);
// LiteralExact.tuple<Status>()(["draft"]) — compile error naming "published" | "archived"
```

Use it wherever one vocabulary lives in two places that must agree — a TypeScript union and a database enum's values, a `Schema.Literals` and a lookup map's keys.

## Ast

Field traits by behavioural decode probe (through each schema's JSON codec) and, for optionality, the struct key's AST:

- `Ast.isOptionalKey(schema)`, `Ast.acceptsNull(schema)`, `Ast.isArray(schema)`, `Ast.isDate(schema)`.
- `Ast.fieldTraits(struct.fields)` → `{ key, optional, nullable, array, date }[]` in declaration order.

Build the result once at start-up; each probe builds a decoder.

## Url

A `Url` is a string in WHATWG serialisation, branded with what it was checked against. A spec restricts the scheme, hostname (exactly, or within a `domain` at a label boundary), port, path (exactly, or by `{ prefix }`) and credentials, and the same literals become the type. The brand is a covariant record of the constrained components, so a narrower URL is assignable wherever a wider one is expected, and a plain `string` never is:

```ts
import { Schema } from "effect";
import { Url } from "@thomasfosterau/effect-ext";

const ApiUrl = Url.schema({ scheme: "https", domain: "example.com", credentials: false });
// Url<{ scheme: "https"; hostname: "example.com" | `${string}.example.com`; username: ""; password: "" }>

const url = Schema.decodeSync(ApiUrl)("HTTPS://API.Example.com/v1"); // "https://api.example.com/v1"
Schema.is(ApiUrl)("https://example.com.evil.test/"); // false

const fetchSecure = (target: Url.Url<{ scheme: "https" }>) => fetch(target);
fetchSecure(url); // ok
fetchSecure("https://example.com/"); // type error

Url.resolve(url, "/v2"); // Option.some("https://api.example.com/v2"), keeping the authority's types
Url.resolve(url, "//evil.test/"); // Option.none()
```

## Branded strings

`EmailAddress`, `Origin`, `UrlPath`, `EncodedBytes`, `PhoneNumber`, `Locale`, `Integrity`, `HeaderName` and `Mime`'s `MediaType` stand in for a `string` that has to be one of those things. Each is a string with a brand: assignable wherever a `string` is, serialised as it is, and never made by assigning a plain one.

Every type has one canonical spelling, and the brand says a value is in it, so two values are the same exactly when they are `===`. Each comes as a pair of schemas and a parser:

- `X` checks that a string is already canonical. `X.make("…")` brands a literal, and throws if it is not.
- `XFromString` decodes any accepted spelling to the canonical one. Use it for a form field, a config value or a payload.
- `parse(string)` is the same decoder as an `Option`. `EncodedBytes`, which holds three types, has no `parse`.

| Type | Canonical | Also decodes |
| --- | --- | --- |
| `EmailAddress.EmailAddress` | `Ada.L@example.com` | an upper-case or internationalised domain, surrounding whitespace |
| `Origin.Origin` | `https://example.com` | a trailing slash, an upper-case host, a default port |
| `UrlPath.UrlPath` | `/caf%C3%A9?q=1` | `.` and `..`, characters that need percent-encoding |
| `EncodedBytes.Base64String` | `+/8=` | missing padding, whitespace |
| `EncodedBytes.Base64UrlString` | `-_8` | padding, whitespace |
| `EncodedBytes.HexString` | `fbff` | upper case |
| `PhoneNumber.PhoneNumber` | `+61491570006` | spaces, dashes, dots, parentheses |
| `Locale.Locale` | `en-AU`, `ar-EG-u-nu-latn` | any case, retired codes (`iw`) |
| `Integrity.Integrity` | `sha256-47DEQp…uFU=` | base64url, missing padding, an upper-case algorithm |
| `HeaderName.HeaderName` | `content-type` | upper case |
| `Mime.MediaType.MediaType` | `text/html;charset=utf-8` | what a `Content-Type` header may hold |

```ts
import { Schema } from "effect";
import { EmailAddress, EncodedBytes, Origin } from "@thomasfosterau/effect-ext";

const SignUp = Schema.Struct({
  email: EmailAddress.EmailAddressFromString,
  returnTo: Origin.OriginFromString,
});
Schema.decodeUnknownSync(SignUp)({ email: "Ada@Example.com", returnTo: "https://example.com/" });
// { email: "Ada@example.com", returnTo: "https://example.com" }

EncodedBytes.decodeBase64Url(EncodedBytes.encodeBase64Url(Uint8Array.of(1, 2))); // Uint8Array [1, 2]
```

- **`EmailAddress`** takes the addresses mail servers do: no quoted local part, address literal, single-label host or non-ASCII local part. `localPart` and `domain` take one apart; `foldCase` is the key to look an account up by, since the local part keeps its case. Only a message shows that an address exists.
- **`Origin`** refuses a URL with a path, and the opaque origin `null`. `Origin.of(url)` is the origin of any URL, and `Origin.toUrl` the root `Url` to resolve paths on. `Web`'s cross-origin guard and `siteBase`, `Robots` and `Crawl` take and return it.
- **`UrlPath`** is a path with its query and fragment. It starts with exactly one `/`: `//evil.test` and `/\evil.test` name another host and are refused, so it suits a redirect target from a request. `UrlPath.of(url)` reads one from a URL, `fromSegments("tags", "c/c++")` encodes text into one, and `UrlPath.on(path, origin)` gives the `Url`. `Sitemap` and the feed builders take it.
- **`EncodedBytes`** decodes without a failure channel, because the check has been made. A last character with stray bits (`AB==`) is refused, so no two strings hold the same bytes. Large strings are fine.
- **`PhoneNumber`** checks the form, not the numbering plan. It refuses a national number, and a `(0)`, which is not dialled from abroad.
- **`Locale`** is `Intl.Locale` as a string: `language`, `script`, `region` and `preferences` read it, `withPreferences`, `maximize` and `minimize` change it, `direction` and `weekInfo` look it up, and `Locale.current` is the runtime's own. A `Locale` is a `Langtag` `LanguageTag` too, so it goes wherever one is taken; a private-use or grandfathered tag is a `LanguageTag` only.
- **`Integrity`** covers SHA-256, SHA-384 and SHA-512, and checks the digest's length. `of` and `verify` need Effect's `Digest`; `verify` compares only the strongest algorithm listed, as browsers do. `parseMetadata` reads an `integrity` attribute and `toCspSource` writes a `script-src` source.
- **`HeaderName`** is a header's name in lower case, as `effect/http`'s `Headers` keys them. An HTTP/2 pseudo-header (`:path`) is refused.

`Url.HttpUrl` is the `Url` of either HTTP scheme, for a link or an endpoint with no other constraint. An `EntityTag` is not a string but Effect's own `Etag`, `{ _tag: "Strong" | "Weak", value }`: `EntityTagFromString` and `parse` read an `ETag` header, `parseCondition` an `If-Match` or `If-None-Match` one, and `ifMatch` and `ifNoneMatch` say whether the condition holds.

Effect has more: `DomainName`, IP addresses and networks (`effect/net`), `SemVer`, and `DateTime`'s zones. For a language range or a tag `Intl` refuses use `Langtag`, for a time zone `IanaTimeZone`, for a UUID or slug `Ids`, for a whole URL `Url`. A lenient reader (`Feed`, `Opml`, `Har`) keeps plain strings, since it reports what a document says, valid or not; parse the field you need.

## OptionalKey

Under `exactOptionalPropertyTypes` an absent optional key must be omitted, not set to `undefined`. Spread `optionalKey(key, value)` instead of `...(value !== undefined ? { key: value } : {})`:

```ts
import * as Option from "effect/Option";
import { fields, fromOption, optionalKey } from "@thomasfosterau/effect-ext/OptionalKey";

const options = { limit: 10, ...optionalKey("cursor", cursor), ...fromOption("filter", filter) };
const forwarded = { collection, ...fields({ limit, cursor }) };
```

- `optionalKey(key, value?)` — `{ [key]: value }` unless `value` is `undefined`. `null`, `""`, `0` and `false` keep their key; pass `x ?? undefined` to drop a `null`.
- `fromOption(key, option)` — the same over an `Option`: the key for `Some`, none for `None`.
- `fields(input)` — the whole-object form: copies the members of `input` that are not `undefined`. Its type, `Defined<T>`, makes each member that admits `undefined` optional and keeps the rest required.
- `presentFields(input)` — like `fields`, but drops `null` too, for the row-to-resource boundary (a nullable column becomes an optional key). Its type, `Present<T>`, makes each member that admits `null` or `undefined` optional without them. Keep `fields` for a tri-state update input, where `null` means "clear".
- An absent key from `optionalKey` or `fromOption` allocates nothing: every such result is one shared, frozen empty object.
