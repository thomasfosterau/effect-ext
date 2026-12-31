/**
 * Bytes written as text, as branded strings: {@link Base64String},
 * {@link Base64UrlString} and {@link HexString}. The brand says which
 * alphabet a string is in and that it decodes, so decoding one cannot fail
 * and a base64url value cannot go where base64 is expected.
 *
 * Each is in the one spelling its encoder writes (padding, letter case, zero
 * trailing bits), so two of them are `===` exactly when their bytes are
 * equal. Effect's `encoding` modules convert plain strings.
 *
 * @since 0.18.0
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Base64 from "effect/encoding/Base64";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Canonical from "./internal/canonical-string.ts";

const ASCII_WHITESPACE = /[\t\n\f\r ]+/g;
// One class per pattern, never a repeated group of four: V8 runs out of stack
// on a group over a few megabytes of input.
const BASE64_ALPHABET = /^[A-Za-z0-9+/]*$/;
const BASE64URL_ALPHABET = /^[A-Za-z0-9_-]*$/;
/** A last character whose bits past the final byte are zero, by how many characters end the text. */
const ONE_BYTE_TAIL = /[AQgw]$/;
const TWO_BYTE_TAIL = /[AEIMQUYcgkosw048]$/;

const endsCleanly = (body: string): boolean => {
  const tail = body.length % 4;
  return (
    tail === 0 ||
    (tail === 2 && ONE_BYTE_TAIL.test(body)) ||
    (tail === 3 && TWO_BYTE_TAIL.test(body))
  );
};

/** The text without whitespace and padding; `None` unless it is well-formed in `alphabet`. */
const unpadded = (input: string, alphabet: RegExp): Option.Option<string> => {
  const text = input.replace(ASCII_WHITESPACE, "");
  const body = text.replace(/={1,2}$/, "");
  const padding = body.length === text.length || text.length % 4 === 0;
  return Option.liftPredicate(body, () => padding && alphabet.test(body) && endsCleanly(body));
};

const base64: Canonical.Definition = {
  title: "base64",
  description: "Bytes as padded base64 (RFC 4648 §4).",
  expected: "base64",
  normalize: (input) =>
    Option.map(unpadded(input, BASE64_ALPHABET), (body) =>
      body.padEnd(Math.ceil(body.length / 4) * 4, "="),
    ),
};

const base64Url: Canonical.Definition = {
  title: "base64url",
  description: "Bytes as unpadded base64url (RFC 4648 §5).",
  expected: "base64url",
  normalize: (input) => unpadded(input, BASE64URL_ALPHABET),
};

const hex: Canonical.Definition = {
  title: "hexadecimal",
  description: "Bytes as lower-case hexadecimal, two digits each.",
  expected: "hexadecimal bytes",
  normalize: (input) =>
    Option.liftPredicate(
      input.toLowerCase(),
      (digits) => digits.length % 2 === 0 && /^[0-9a-f]*$/.test(digits),
    ),
};

/**
 * Bytes as padded base64 (RFC 4648 §4), without whitespace.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { Base64String } from "@thomasfosterau/effect-ext/EncodedBytes"
 *
 * console.log(Schema.is(Base64String)("+/8="), Schema.is(Base64String)("+/ 8")) // true false
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const Base64String = Canonical.canonical("Base64String", base64);

/**
 * Bytes as padded base64 (RFC 4648 §4), without whitespace.
 *
 * @since 0.18.0
 * @category models
 */
export type Base64String = typeof Base64String.Type;

/**
 * Decodes base64 with or without its padding, ignoring ASCII whitespace, to a {@link Base64String}. Encodes one as itself.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { Base64StringFromString } from "@thomasfosterau/effect-ext/EncodedBytes"
 *
 * console.log(Schema.decodeUnknownSync(Base64StringFromString)("+/ 8")) // "+/8="
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const Base64StringFromString: Schema.Codec<Base64String, string> = Canonical.fromString(
  Base64String,
  base64,
);

/**
 * The decoded side of {@link Base64StringFromString}: a {@link Base64String}.
 *
 * @since 0.18.0
 * @category models
 */
export type Base64StringFromString = typeof Base64StringFromString.Type;

/**
 * Writes bytes as a {@link Base64String}.
 *
 * @example
 * ```ts
 * import * as EncodedBytes from "@thomasfosterau/effect-ext/EncodedBytes"
 *
 * console.log(EncodedBytes.encodeBase64(Uint8Array.of(251, 255))) // "+/8="
 * ```
 *
 * @since 0.18.0
 * @category encoding
 */
export const encodeBase64 = (bytes: Uint8Array): Base64String =>
  Base64String.make(Base64.encode(bytes), { disableChecks: true });

/**
 * The bytes a {@link Base64String} stands for.
 *
 * @example
 * ```ts
 * import * as EncodedBytes from "@thomasfosterau/effect-ext/EncodedBytes"
 *
 * console.log(EncodedBytes.decodeBase64(EncodedBytes.Base64String.make("+/8="))) // Uint8Array [251, 255]
 * ```
 *
 * @since 0.18.0
 * @category decoding
 */
export const decodeBase64 = (self: Base64String): Uint8Array => bytesFromBase64(self);

const bytesFromBase64 = Schema.decodeSync(Schema.Uint8ArrayFromBase64);

/**
 * Bytes as unpadded base64url (RFC 4648 §5), as JOSE and WebAuthn write them.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { Base64UrlString } from "@thomasfosterau/effect-ext/EncodedBytes"
 *
 * console.log(Schema.is(Base64UrlString)("-_8"), Schema.is(Base64UrlString)("-_8=")) // true false
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const Base64UrlString = Canonical.canonical("Base64UrlString", base64Url);

/**
 * Bytes as unpadded base64url (RFC 4648 §5), as JOSE and WebAuthn write them.
 *
 * @since 0.18.0
 * @category models
 */
export type Base64UrlString = typeof Base64UrlString.Type;

/**
 * Decodes base64url with or without its padding, ignoring ASCII whitespace, to a {@link Base64UrlString}. Encodes one as itself.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { Base64UrlStringFromString } from "@thomasfosterau/effect-ext/EncodedBytes"
 *
 * console.log(Schema.decodeUnknownSync(Base64UrlStringFromString)("-_8=")) // "-_8"
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const Base64UrlStringFromString: Schema.Codec<Base64UrlString, string> =
  Canonical.fromString(Base64UrlString, base64Url);

/**
 * The decoded side of {@link Base64UrlStringFromString}: a {@link Base64UrlString}.
 *
 * @since 0.18.0
 * @category models
 */
export type Base64UrlStringFromString = typeof Base64UrlStringFromString.Type;

/**
 * Writes bytes as a {@link Base64UrlString}.
 *
 * @example
 * ```ts
 * import * as EncodedBytes from "@thomasfosterau/effect-ext/EncodedBytes"
 *
 * console.log(EncodedBytes.encodeBase64Url(Uint8Array.of(251, 255))) // "-_8"
 * ```
 *
 * @since 0.18.0
 * @category encoding
 */
export const encodeBase64Url = (bytes: Uint8Array): Base64UrlString =>
  Base64UrlString.make(Base64Url.encode(bytes), { disableChecks: true });

/**
 * The bytes a {@link Base64UrlString} stands for.
 *
 * @example
 * ```ts
 * import * as EncodedBytes from "@thomasfosterau/effect-ext/EncodedBytes"
 *
 * console.log(EncodedBytes.decodeBase64Url(EncodedBytes.Base64UrlString.make("-_8"))) // Uint8Array [251, 255]
 * ```
 *
 * @since 0.18.0
 * @category decoding
 */
export const decodeBase64Url = (self: Base64UrlString): Uint8Array => bytesFromBase64Url(self);

const bytesFromBase64Url = Schema.decodeSync(Schema.Uint8ArrayFromBase64Url);

/**
 * Bytes as lower-case hexadecimal, two digits each.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { HexString } from "@thomasfosterau/effect-ext/EncodedBytes"
 *
 * console.log(Schema.is(HexString)("fbff"), Schema.is(HexString)("FBFF")) // true false
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const HexString = Canonical.canonical("HexString", hex);

/**
 * Bytes as lower-case hexadecimal, two digits each.
 *
 * @since 0.18.0
 * @category models
 */
export type HexString = typeof HexString.Type;

/**
 * Decodes hexadecimal in either case, to a {@link HexString}. Encodes one as itself.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { HexStringFromString } from "@thomasfosterau/effect-ext/EncodedBytes"
 *
 * console.log(Schema.decodeUnknownSync(HexStringFromString)("FBFF")) // "fbff"
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const HexStringFromString: Schema.Codec<HexString, string> = Canonical.fromString(
  HexString,
  hex,
);

/**
 * The decoded side of {@link HexStringFromString}: a {@link HexString}.
 *
 * @since 0.18.0
 * @category models
 */
export type HexStringFromString = typeof HexStringFromString.Type;

/**
 * Writes bytes as a {@link HexString}.
 *
 * @example
 * ```ts
 * import * as EncodedBytes from "@thomasfosterau/effect-ext/EncodedBytes"
 *
 * console.log(EncodedBytes.encodeHex(Uint8Array.of(251, 255))) // "fbff"
 * ```
 *
 * @since 0.18.0
 * @category encoding
 */
export const encodeHex = (bytes: Uint8Array): HexString =>
  HexString.make(Hex.encode(bytes), { disableChecks: true });

/**
 * The bytes a {@link HexString} stands for.
 *
 * @example
 * ```ts
 * import * as EncodedBytes from "@thomasfosterau/effect-ext/EncodedBytes"
 *
 * console.log(EncodedBytes.decodeHex(EncodedBytes.HexString.make("fbff"))) // Uint8Array [251, 255]
 * ```
 *
 * @since 0.18.0
 * @category decoding
 */
export const decodeHex = (self: HexString): Uint8Array => bytesFromHex(self);

const bytesFromHex = Schema.decodeSync(Schema.Uint8ArrayFromHex);
