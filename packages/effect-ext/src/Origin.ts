/**
 * Web origins as a branded string: a scheme, host and port
 * (`https://example.com`, `http://localhost:5173`), serialised as `URL.origin`
 * and the `Origin` header write one. No trailing slash, the host in
 * lower-case ASCII, a default port left out, so two origins are the same
 * exactly when they are `===`.
 *
 * An opaque origin, which serialises as `null`, is not an `Origin`: no two
 * of them are the same, though their serialisations are equal. Which schemes
 * have an origin beyond `http`, `https`, `ws`, `wss` and `ftp` is the
 * runtime's choice (a browser extension's, for one).
 *
 * @since 0.18.0
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Canonical from "./internal/canonical-string.ts";
import { parseUrl } from "./internal/url.ts";
import * as Url from "./Url.ts";

const OPAQUE = "null";

const normalize = (input: string): Option.Option<string> =>
  parseUrl(input).pipe(
    // Anything past the authority, or credentials in it, makes `href` longer than this.
    Option.filter(
      ({ href, origin }) => origin !== OPAQUE && (href === origin || href === `${origin}/`),
    ),
    Option.map(({ origin }) => origin),
  );

const definition: Canonical.Definition = {
  title: "origin",
  description: "A web origin: a scheme, host and port, as URL.origin serialises them.",
  expected: "an origin (a scheme, host and port)",
  normalize,
};

/**
 * An origin in its canonical spelling. {@link OriginFromString} and
 * {@link parse} accept any spelling, and {@link of} reads a URL's.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { Origin } from "@thomasfosterau/effect-ext/Origin"
 *
 * console.log(Origin.make("https://example.com")) // "https://example.com"
 * console.log(Schema.is(Origin)("https://example.com/")) // false: a trailing slash
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const Origin = Canonical.canonical("Origin", definition);

/**
 * An origin in its canonical spelling.
 *
 * @since 0.18.0
 * @category models
 */
export type Origin = typeof Origin.Type;

/**
 * Decodes an origin written as a URL of nothing else: a trailing slash, an
 * upper-case host and a default port are normalised away; credentials, a
 * path, a query or a fragment are refused. Encodes an origin as itself.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { OriginFromString } from "@thomasfosterau/effect-ext/Origin"
 *
 * console.log(Schema.decodeUnknownSync(OriginFromString)("https://Example.com:443/")) // "https://example.com"
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const OriginFromString: Schema.Codec<Origin, string> = Canonical.fromString(
  Origin,
  definition,
);

/**
 * The decoded side of {@link OriginFromString}: an {@link Origin}.
 *
 * @since 0.18.0
 * @category models
 */
export type OriginFromString = typeof OriginFromString.Type;

/**
 * Parses an origin in any accepted spelling; `None` for anything else, a URL
 * with a path included. For the origin of any URL, use {@link of}.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as Origin from "@thomasfosterau/effect-ext/Origin"
 *
 * console.log(Option.getOrUndefined(Origin.parse("HTTP://localhost:5173/"))) // "http://localhost:5173"
 * console.log(Option.isNone(Origin.parse("https://example.com/blog"))) // true
 * console.log(Option.isNone(Origin.parse("null"))) // true
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const parse = (input: string): Option.Option<Origin> => decodeOption(input);

const decodeOption = Schema.decodeOption(OriginFromString);

/**
 * The origin of a URL, whatever its path. `None` when it is not an absolute
 * URL, or its origin is opaque (`data:`, `file:`, `mailto:`).
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as Origin from "@thomasfosterau/effect-ext/Origin"
 *
 * console.log(Option.getOrUndefined(Origin.of("https://user:pw@Example.com/a?b#c"))) // "https://example.com"
 * console.log(Option.isNone(Origin.of("data:,hello"))) // true
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const of = (url: string | URL): Option.Option<Origin> =>
  parseUrl(url).pipe(
    Option.filter(({ origin }) => origin !== OPAQUE),
    // `URL.origin` is the canonical serialisation.
    Option.map(({ origin }) => Origin.make(origin, { disableChecks: true })),
  );

/**
 * The URL of an origin's root (`https://example.com/`), to resolve paths on.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as Origin from "@thomasfosterau/effect-ext/Origin"
 * import * as Url from "@thomasfosterau/effect-ext/Url"
 *
 * const root = Origin.toUrl(Origin.Origin.make("https://example.com"))
 * console.log(root) // "https://example.com/"
 * console.log(Option.getOrUndefined(Url.resolve(root, "posts/1"))) // "https://example.com/posts/1"
 * ```
 *
 * @since 0.18.0
 * @category conversions
 */
export const toUrl = (self: Origin): Url.Url => decodeUrl(self);

const decodeUrl = Schema.decodeSync(Url.UrlFromString);
