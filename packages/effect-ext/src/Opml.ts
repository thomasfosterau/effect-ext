/**
 * `@thomasfosterau/effect-ext/Opml` — reads OPML 1.0 and 2.0 outlines, the
 * format feed readers import and export subscription lists in.
 *
 * Peers: `effect`, and `@thomasfosterau/effect-xml`.
 *
 * @since 0.11.0
 */
import * as Array from "effect/Array";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Xml from "@thomasfosterau/effect-xml/Xml";
import { parseFeedDate } from "./internal/feed/date.ts";

/**
 * One `<outline>`: its `text`, `type`, every attribute as written, and its
 * children. A subscription (`type="rss"`) also has `xmlUrl` and, usually,
 * `htmlUrl`, both resolved against the document's URL.
 *
 * @since 0.11.0
 * @category models
 */
export interface Outline {
  readonly text: Option.Option<string>;
  readonly title: Option.Option<string>;
  readonly type: Option.Option<string>;
  readonly xmlUrl: Option.Option<string>;
  readonly htmlUrl: Option.Option<string>;
  readonly categories: ReadonlyArray<string>;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: ReadonlyArray<Outline>;
}

/**
 * An OPML document: its `<head>` and its top-level outlines.
 *
 * @since 0.11.0
 * @category models
 */
export interface Opml {
  readonly version: Option.Option<string>;
  readonly title: Option.Option<string>;
  readonly dateCreated: Option.Option<DateTime.Utc>;
  readonly dateModified: Option.Option<DateTime.Utc>;
  readonly ownerName: Option.Option<string>;
  readonly ownerEmail: Option.Option<string>;
  readonly ownerId: Option.Option<string>;
  readonly outlines: ReadonlyArray<Outline>;
}

/**
 * Input that is not OPML: XML that does not parse (`InvalidXml`) or a
 * document whose root is not `<opml>` (`NotOpml`).
 *
 * @since 0.11.0
 * @category errors
 */
export class OpmlError extends Schema.TaggedError<OpmlError, { readonly brand: unique symbol }>()(
  "OpmlError",
  {
    reason: Schema.Literals(["InvalidXml", "NotOpml"]),
    message: Schema.String,
  },
) {}

/**
 * What {@link parse} needs besides the body.
 *
 * @since 0.11.0
 * @category models
 */
export interface ParseOptions {
  /** The document's URL: relative `xmlUrl` / `htmlUrl` / `url` attributes resolve against it. */
  readonly base?: string;
}

const none = Option.none<string>();

const nonEmpty = (value: Option.Option<string>): Option.Option<string> =>
  Option.filter(Option.map(value, String.trim), String.isNonEmpty);

const resolve = (base: Option.Option<string>, href: Option.Option<string>) =>
  Option.flatMap(nonEmpty(href), (target) =>
    Result.getSuccess(Result.try(() => new URL(target, Option.getOrUndefined(base)).toString())),
  );

const outline =
  (base: Option.Option<string>) =>
  (element: Xml.XmlElement): Outline => ({
    text: nonEmpty(element.attribute("text")),
    title: nonEmpty(element.attribute("title")),
    type: Option.map(nonEmpty(element.attribute("type")), String.toLowerCase),
    xmlUrl: resolve(base, element.attribute("xmlUrl")),
    htmlUrl: Option.orElse(resolve(base, element.attribute("htmlUrl")), () =>
      resolve(base, element.attribute("url")),
    ),
    categories: Option.match(element.attribute("category"), {
      onNone: () => [],
      onSome: (list) => Array.filter(Array.map(list.split(","), String.trim), String.isNonEmpty),
    }),
    attributes: Record.fromEntries(
      Array.map(element.attributes, (attribute) => [attribute.name.qualified, attribute.value]),
    ),
    children: Array.map(element.childElements(none, "outline"), outline(base)),
  });

/**
 * Reads an OPML document. Dates are RFC 822, as OPML writes them, read as
 * leniently as `Feed.parseDate` reads them.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { parse, subscriptions } from "@thomasfosterau/effect-ext/Opml"
 *
 * const opml = await Effect.runPromise(
 *   parse(`<opml version="2.0"><head><title>Feeds</title></head><body>
 *     <outline text="Tech"><outline type="rss" text="Example" xmlUrl="https://example.com/feed.xml"/></outline>
 *   </body></opml>`),
 * )
 * console.log(Option.getOrNull(opml.title)) // "Feeds"
 * console.log(subscriptions(opml).map((s) => Option.getOrNull(s.xmlUrl))) // ["https://example.com/feed.xml"]
 * ```
 *
 * @since 0.11.0
 * @category parsing
 */
export const parse = (content: string, options?: ParseOptions): Effect.Effect<Opml, OpmlError> =>
  Xml.parse(content).pipe(
    Effect.mapError((error) => new OpmlError({ reason: "InvalidXml", message: error.message })),
    Effect.flatMap((document) => {
      const root = document.root;
      if (root.name.local !== "opml") {
        return Effect.fail(
          new OpmlError({ reason: "NotOpml", message: `<${root.name.local}> is not <opml>` }),
        );
      }
      const base = Option.fromNullishOr(options?.base);
      const head = root.child(none, "head");
      const text = (name: string) =>
        nonEmpty(Option.flatMap(head, (element) => element.text(none, name)));
      return Effect.succeed({
        version: nonEmpty(root.attribute("version")),
        title: text("title"),
        dateCreated: Option.flatMap(text("dateCreated"), parseFeedDate),
        dateModified: Option.flatMap(text("dateModified"), parseFeedDate),
        ownerName: text("ownerName"),
        ownerEmail: text("ownerEmail"),
        ownerId: text("ownerId"),
        outlines: Array.flatMap(root.childElements(none, "body"), (body) =>
          Array.map(body.childElements(none, "outline"), outline(base)),
        ),
      });
    }),
  );

/**
 * Every outline with an `xmlUrl`, depth first, whatever folders hold it:
 * the feeds a subscription list names, deduplicated by URL.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { parse, subscriptions } from "@thomasfosterau/effect-ext/Opml"
 *
 * const opml = await Effect.runPromise(
 *   parse('<opml version="1.0"><body><outline xmlUrl="https://a.test/rss"/><outline xmlUrl="https://a.test/rss"/></body></opml>'),
 * )
 * console.log(subscriptions(opml).length) // 1
 * ```
 *
 * @since 0.11.0
 * @category reading
 */
export const subscriptions = (opml: Opml): ReadonlyArray<Outline> => {
  const walk = (outlines: ReadonlyArray<Outline>): ReadonlyArray<Outline> =>
    Array.flatMap(outlines, (item) => [
      ...(Option.isSome(item.xmlUrl) ? [item] : []),
      ...walk(item.children),
    ]);
  return Array.dedupeWith(
    walk(opml.outlines),
    (left, right) => Option.getOrNull(left.xmlUrl) === Option.getOrNull(right.xmlUrl),
  );
};
