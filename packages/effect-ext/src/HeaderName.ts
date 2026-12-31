/**
 * HTTP field names as a branded string, in lower case. Field names compare
 * without regard to case (RFC 9110 §5.1), and HTTP/2, HTTP/3 and Effect's
 * `Headers` all write them in lower case, so with one spelling `===` is that
 * comparison. A name that would break out of the header it is written in (a
 * space, a comma, a line break) is refused.
 *
 * @since 0.18.0
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Canonical from "./internal/canonical-string.ts";

/** RFC 9110 §5.6.2 `token`. */
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

const definition: Canonical.Definition = {
  title: "header name",
  description: "An HTTP field name (RFC 9110 §5.1) in lower case.",
  expected: "an HTTP header name",
  normalize: (input) =>
    Option.map(
      Option.liftPredicate(input, (name) => TOKEN.test(name)),
      (name) => name.toLowerCase(),
    ),
};

/**
 * An HTTP field name in lower case. {@link HeaderNameFromString} and
 * {@link parse} accept any case.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { HeaderName } from "@thomasfosterau/effect-ext/HeaderName"
 *
 * console.log(Schema.is(HeaderName)("content-type")) // true
 * console.log(Schema.is(HeaderName)("content type")) // false
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const HeaderName = Canonical.canonical("HeaderName", definition);

/**
 * An HTTP field name in lower case.
 *
 * @since 0.18.0
 * @category models
 */
export type HeaderName = typeof HeaderName.Type;

/**
 * Decodes a field name in any case. Encodes a name as itself.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { HeaderNameFromString } from "@thomasfosterau/effect-ext/HeaderName"
 *
 * console.log(Schema.decodeUnknownSync(HeaderNameFromString)("Content-Type")) // "content-type"
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const HeaderNameFromString: Schema.Codec<HeaderName, string> = Canonical.fromString(
  HeaderName,
  definition,
);

/**
 * The decoded side of {@link HeaderNameFromString}: a {@link HeaderName}.
 *
 * @since 0.18.0
 * @category models
 */
export type HeaderNameFromString = typeof HeaderNameFromString.Type;

/**
 * Parses a field name in any case; `None` for anything else.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as HeaderName from "@thomasfosterau/effect-ext/HeaderName"
 *
 * console.log(Option.getOrUndefined(HeaderName.parse("ETag"))) // "etag"
 * console.log(Option.isNone(HeaderName.parse("etag, vary"))) // true
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const parse = (input: string): Option.Option<HeaderName> => decodeOption(input);

const decodeOption = Schema.decodeOption(HeaderNameFromString);
