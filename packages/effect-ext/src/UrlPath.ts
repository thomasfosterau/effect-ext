/**
 * The part of a URL after its origin (`/posts/1?draft#top`), as a branded
 * string. A {@link UrlPath} starts with exactly one `/`, so it stays on
 * whatever origin it is resolved on: `//evil.test` and `/\evil.test` name
 * another host and are refused, which makes it a type for a redirect target
 * that came from a request.
 *
 * It is spelled as the WHATWG URL parser writes it: percent-encoded, with
 * `.` and `..` resolved.
 *
 * @since 0.18.0
 */
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Canonical from "./internal/canonical-string.ts";
import type * as Origin from "./Origin.ts";
import * as Url from "./Url.ts";

/** Any `http` origin serves: only what follows it is read. */
const SOMEWHERE = "http://path.invalid";

const parseUrl = Option.liftThrowable((input: string | URL) => new URL(input));

const serialise = ({ pathname, search, hash }: URL): Option.Option<string> =>
  Option.liftPredicate(
    `${pathname}${search}${hash}`,
    // `/.//host` parses to the path `//host`.
    (path) => path.startsWith("/") && !path.startsWith("//"),
  );

const definition: Canonical.Definition = {
  title: "URL path",
  description: "A URL's path, query and fragment, starting with a single slash.",
  expected: "a URL path",
  normalize: (input) =>
    Option.liftPredicate(input, (path) => path.startsWith("/")).pipe(
      // Joined, not resolved: `//host` stays a path here, and `serialise` refuses it.
      Option.flatMap((path) => parseUrl(`${SOMEWHERE}${path}`)),
      Option.flatMap(serialise),
    ),
};

/**
 * A URL path in its canonical spelling. {@link UrlPathFromString} and
 * {@link parse} accept any spelling.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { UrlPath } from "@thomasfosterau/effect-ext/UrlPath"
 *
 * console.log(Schema.is(UrlPath)("/posts/1")) // true
 * console.log(Schema.is(UrlPath)("//evil.test/posts/1")) // false
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const UrlPath = Canonical.canonical("UrlPath", definition);

/**
 * A URL path in its canonical spelling.
 *
 * @since 0.18.0
 * @category models
 */
export type UrlPath = typeof UrlPath.Type;

/**
 * Decodes a path that starts with one `/`, percent-encoding what needs it. A
 * relative path, an absolute URL and a path to another host are refused.
 * Encodes a path as itself.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { UrlPathFromString } from "@thomasfosterau/effect-ext/UrlPath"
 *
 * console.log(Schema.decodeUnknownSync(UrlPathFromString)("/a/../fish & chips")) // "/fish%20&%20chips"
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const UrlPathFromString: Schema.Codec<UrlPath, string> = Canonical.fromString(
  UrlPath,
  definition,
);

/**
 * The decoded side of {@link UrlPathFromString}: a {@link UrlPath}.
 *
 * @since 0.18.0
 * @category models
 */
export type UrlPathFromString = typeof UrlPathFromString.Type;

/**
 * Parses a path in any accepted spelling; `None` for anything else.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as UrlPath from "@thomasfosterau/effect-ext/UrlPath"
 *
 * console.log(Option.getOrUndefined(UrlPath.parse("/café"))) // "/caf%C3%A9"
 * console.log(Option.isNone(UrlPath.parse("https://example.com/"))) // true
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const parse = (input: string): Option.Option<UrlPath> => decodeOption(input);

const decodeOption = Schema.decodeOption(UrlPathFromString);

/**
 * The path, query and fragment of a URL. `None` when it is not an absolute
 * URL, or what follows its origin is not a {@link UrlPath}
 * (`mailto:ada@example.com`, `https://example.com//double`).
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as UrlPath from "@thomasfosterau/effect-ext/UrlPath"
 *
 * console.log(Option.getOrUndefined(UrlPath.of("https://example.com/a?b#c"))) // "/a?b#c"
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const of = (url: string | URL): Option.Option<UrlPath> =>
  parseUrl(url).pipe(Option.flatMap(serialise), Option.flatMap(parse));

/**
 * A path made of segments, each percent-encoded, so a `/`, `?` or `#` within
 * one stays within it. `None` when a segment is `.` or `..`, which a URL
 * cannot hold, or the first of several is empty.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as UrlPath from "@thomasfosterau/effect-ext/UrlPath"
 *
 * console.log(Option.getOrUndefined(UrlPath.fromSegments("tags", "c/c++"))) // "/tags/c%2Fc%2B%2B"
 * console.log(Option.isNone(UrlPath.fromSegments("tags", ".."))) // true
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const fromSegments = (...segments: ReadonlyArray<string>): Option.Option<UrlPath> => {
  const path = `/${segments.map((segment) => encodeURIComponent(segment.toWellFormed())).join("/")}`;
  return Option.filter(parse(path), (parsed) => parsed === path);
};

/**
 * The path on an origin.
 *
 * @example
 * ```ts
 * import { Origin } from "@thomasfosterau/effect-ext/Origin"
 * import * as UrlPath from "@thomasfosterau/effect-ext/UrlPath"
 *
 * const path = UrlPath.UrlPath.make("/posts/1")
 * console.log(UrlPath.on(path, Origin.make("https://example.com"))) // "https://example.com/posts/1"
 * ```
 *
 * @since 0.18.0
 * @category conversions
 */
export const on: {
  (origin: Origin.Origin): (self: UrlPath) => Url.Url;
  (self: UrlPath, origin: Origin.Origin): Url.Url;
} = dual(2, (self: UrlPath, origin: Origin.Origin): Url.Url => decodeUrl(`${origin}${self}`));

const decodeUrl = Schema.decodeSync(Url.UrlFromString);
