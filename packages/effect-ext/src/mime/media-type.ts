/**
 * A MIME type kept as a string: `image/png`, `text/html;charset=utf-8`. The
 * brand says it parses and is serialised as `MimeType.serialize` writes it,
 * so it can be compared, stored and sent as it is. For its parts, go through
 * {@link toMimeType}.
 *
 * @since 0.18.0
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Canonical from "../internal/canonical-string.ts";
import * as MimeType from "./mime-type.ts";

const definition: Canonical.Definition = {
  title: "media type",
  description: "A MIME type as the WHATWG MIME Sniffing Standard serialises it.",
  expected: "a media type",
  normalize: (input) => Option.map(MimeType.parse(input), MimeType.serialize),
};

/**
 * A media type in its canonical spelling. {@link MediaTypeFromString} and
 * {@link parse} accept any spelling.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { MediaType } from "@thomasfosterau/effect-ext/Mime"
 *
 * console.log(Schema.is(MediaType.MediaType)("image/png")) // true
 * console.log(Schema.is(MediaType.MediaType)("image")) // false
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const MediaType = Canonical.canonical("MediaType", definition);

/**
 * A media type in its canonical spelling.
 *
 * @since 0.18.0
 * @category models
 */
export type MediaType = typeof MediaType.Type;

/**
 * Decodes a media type as a `Content-Type` header writes it: type, subtype
 * and parameter names in lower case, a malformed parameter dropped. Encodes
 * a media type as itself.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { MediaType } from "@thomasfosterau/effect-ext/Mime"
 *
 * console.log(Schema.decodeUnknownSync(MediaType.MediaTypeFromString)("Text/HTML; Charset=utf-8"))
 * // "text/html;charset=utf-8"
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const MediaTypeFromString: Schema.Codec<MediaType, string> = Canonical.fromString(
  MediaType,
  definition,
);

/**
 * The decoded side of {@link MediaTypeFromString}: a {@link MediaType}.
 *
 * @since 0.18.0
 * @category models
 */
export type MediaTypeFromString = typeof MediaTypeFromString.Type;

/**
 * Parses a media type in any accepted spelling; `None` for anything else.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import { MediaType } from "@thomasfosterau/effect-ext/Mime"
 *
 * console.log(Option.getOrUndefined(MediaType.parse("IMAGE/PNG"))) // "image/png"
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const parse = (input: string): Option.Option<MediaType> => decodeOption(input);

const decodeOption = Schema.decodeOption(MediaTypeFromString);

/**
 * The parsed record: type, subtype and parameters.
 *
 * @example
 * ```ts
 * import { MediaType } from "@thomasfosterau/effect-ext/Mime"
 *
 * console.log(MediaType.toMimeType(MediaType.MediaType.make("image/svg+xml")).subtype) // "svg+xml"
 * ```
 *
 * @since 0.18.0
 * @category conversions
 */
export const toMimeType = (self: MediaType): MimeType.MimeType => decodeMimeType(self);

const decodeMimeType = Schema.decodeSync(MimeType.MimeTypeFromString);

/**
 * The media type without its parameters.
 *
 * @example
 * ```ts
 * import { MediaType } from "@thomasfosterau/effect-ext/Mime"
 *
 * console.log(MediaType.essence(MediaType.MediaType.make("text/html;charset=utf-8"))) // "text/html"
 * ```
 *
 * @since 0.18.0
 * @category getters
 */
export const essence = (self: MediaType): MediaType =>
  MediaType.make(MimeType.essence(toMimeType(self)));

/**
 * A parsed MIME type as a media type.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import { MediaType, MimeType } from "@thomasfosterau/effect-ext/Mime"
 *
 * console.log(Option.getOrUndefined(Option.map(MimeType.parse("IMAGE/PNG"), MediaType.fromMimeType)))
 * // "image/png"
 * ```
 *
 * @since 0.18.0
 * @category conversions
 */
export const fromMimeType = (mimeType: MimeType.MimeType): MediaType =>
  MediaType.make(MimeType.serialize(mimeType));
