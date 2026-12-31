/**
 * `@thomasfosterau/effect-ext/Feed` — reads RSS (2.0, 0.9x and 1.0), Atom
 * (RFC 4287) and JSON Feed into one normalised model.
 *
 * The reader is lenient, as feeds in the wild need: only input that is not a
 * feed at all fails ({@link FeedError}); what it drops or reads generously is
 * a {@link FeedDiagnostic}. URLs are resolved against the feed's URL and, in
 * Atom, `xml:base`; dates are RFC 3339 / W3CDTF or RFC 822 with its obsolete
 * zones ({@link parseDate}).
 *
 * Peers: `effect`, and `@thomasfosterau/effect-xml` for the XML formats.
 *
 * @since 0.11.0
 */
import * as Array from "effect/Array";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Xml from "@thomasfosterau/effect-xml/Xml";
import { parseFeedDate } from "./internal/feed/date.ts";
import type { JsonFeedAuthor, JsonFeedItem } from "./JsonFeed.ts";
import { decodeJsonFeed, type ParsedJsonFeed } from "./json-feed/parse.ts";

// ── Model ──────────────────────────────────────────────────────────────

/**
 * The syntax a feed was written in: RSS 2.0 or 0.9x (`rss`), RSS 1.0 or 0.90
 * (`rdf`), Atom 1.0 (`atom`) or JSON Feed (`json`).
 *
 * @since 0.11.0
 * @category models
 */
export type FeedFormat = "rss" | "rdf" | "atom" | "json";

/**
 * A piece of text with its kind: plain `text`, escaped `html`, inline
 * `xhtml` (Atom; serialised markup) or, for Atom's other content, a media
 * type. Content given by reference (Atom's `src`) has an empty `value`.
 *
 * @since 0.11.0
 * @category models
 */
export interface FeedText {
  readonly type: string;
  readonly value: string;
  /** Where out-of-line content lives (Atom `content/@src`), resolved. */
  readonly src: Option.Option<string>;
}

/**
 * A link, resolved: `rel` defaults to `alternate`, as in Atom.
 *
 * @since 0.11.0
 * @category models
 */
export interface FeedLink {
  readonly href: string;
  readonly rel: string;
  readonly type: Option.Option<string>;
  readonly title: Option.Option<string>;
  readonly length: Option.Option<number>;
}

/**
 * A person: an Atom person construct, a JSON Feed author, or an RSS
 * `author` / `managingEditor` (`email (Name)`) or `dc:creator`.
 *
 * @since 0.11.0
 * @category models
 */
export interface FeedPerson {
  readonly name: Option.Option<string>;
  readonly email: Option.Option<string>;
  readonly url: Option.Option<string>;
}

/**
 * A media file: an RSS `enclosure` or `media:content`, an Atom
 * `link rel="enclosure"` or a JSON Feed attachment.
 *
 * @since 0.11.0
 * @category models
 */
export interface FeedEnclosure {
  readonly url: string;
  readonly type: Option.Option<string>;
  readonly length: Option.Option<number>;
}

/**
 * One item (RSS) or entry (Atom, JSON Feed).
 *
 * @since 0.11.0
 * @category models
 */
export interface FeedEntry {
  /** `guid` (RSS), `id` (Atom, JSON Feed) or, in RSS 1.0, `rdf:about`. */
  readonly id: Option.Option<string>;
  readonly title: Option.Option<string>;
  /** The entry's page: its first `alternate` link. */
  readonly url: Option.Option<string>;
  readonly links: ReadonlyArray<FeedLink>;
  readonly authors: ReadonlyArray<FeedPerson>;
  readonly published: Option.Option<DateTime.Utc>;
  readonly updated: Option.Option<DateTime.Utc>;
  /** `description` (RSS), `summary` (Atom, JSON Feed). */
  readonly summary: Option.Option<FeedText>;
  /** `content:encoded` (RSS), `content` (Atom), `content_html` / `content_text` (JSON Feed). */
  readonly content: Option.Option<FeedText>;
  readonly enclosures: ReadonlyArray<FeedEnclosure>;
  readonly categories: ReadonlyArray<string>;
  /** `itunes:image`, `media:thumbnail` or JSON Feed's `image`, resolved. */
  readonly image: Option.Option<string>;
  /** `itunes:duration`, in seconds. */
  readonly duration: Option.Option<number>;
}

/**
 * Something the reader dropped or read generously: where (`/rss/channel/item[2]/pubDate`,
 * or a JSON path such as `$.items[2].id`) and what.
 *
 * @since 0.11.0
 * @category models
 */
export interface FeedDiagnostic {
  readonly path: string;
  readonly message: string;
}

/**
 * A feed, normalised.
 *
 * @since 0.11.0
 * @category models
 */
export interface Feed {
  readonly format: FeedFormat;
  /** The version the document declared (`2.0`, `1.0`, `https://jsonfeed.org/version/1.1`), if any. */
  readonly version: Option.Option<string>;
  readonly title: Option.Option<string>;
  readonly description: Option.Option<FeedText>;
  /** The site's page: the feed's first `alternate` link. */
  readonly url: Option.Option<string>;
  /** The feed's own URL: its `self` link. */
  readonly feedUrl: Option.Option<string>;
  readonly links: ReadonlyArray<FeedLink>;
  readonly authors: ReadonlyArray<FeedPerson>;
  readonly language: Option.Option<string>;
  readonly updated: Option.Option<DateTime.Utc>;
  readonly image: Option.Option<string>;
  readonly categories: ReadonlyArray<string>;
  readonly entries: ReadonlyArray<FeedEntry>;
  readonly diagnostics: ReadonlyArray<FeedDiagnostic>;
}

/**
 * Input that is not a feed: XML that does not parse (`InvalidXml`), a JSON
 * body that is not a JSON Feed (`InvalidJson`), or a document of another
 * kind (`UnknownFormat`).
 *
 * @since 0.11.0
 * @category errors
 */
export class FeedError extends Schema.TaggedError<FeedError, { readonly brand: unique symbol }>()(
  "FeedError",
  {
    reason: Schema.Literals(["InvalidXml", "InvalidJson", "UnknownFormat"]),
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
  /** The feed's URL: relative links resolve against it. */
  readonly base?: string;
  /** The response's media type, used by {@link detect} when the body does not decide. */
  readonly mimeType?: string;
}

// ── Dates ──────────────────────────────────────────────────────────────

/**
 * Reads a feed date: RFC 3339 and W3CDTF (Atom, JSON Feed, Dublin Core),
 * else RFC 822 as RSS writes it, with the obsolete zones (`EST`, `PDT`, a
 * military letter, read as UTC) and two-digit years. A time with no zone is
 * read as UTC; an impossible date is `None`.
 *
 * @example
 * ```ts
 * import * as DateTime from "effect/DateTime"
 * import * as Option from "effect/Option"
 * import { parseDate } from "@thomasfosterau/effect-ext/Feed"
 *
 * const date = parseDate("Sat, 07 Sep 02 00:00:01 EDT")
 * console.log(Option.map(date, DateTime.formatIso)) // Some("2002-09-07T04:00:01.000Z")
 * ```
 *
 * @since 0.11.0
 * @category dates
 */
export const parseDate: (text: string) => Option.Option<DateTime.Utc> = parseFeedDate;

// ── Detection ──────────────────────────────────────────────────────────

const ATOM_NS = "http://www.w3.org/2005/Atom";
const RSS_1_NS = "http://purl.org/rss/1.0/";
const RSS_090_NS = "http://my.netscape.com/rdf/simple/0.9/";
const RDF_NS = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const DC_NS = "http://purl.org/dc/elements/1.1/";
const CONTENT_NS = "http://purl.org/rss/1.0/modules/content/";
const ITUNES_NS = "http://www.itunes.com/dtds/podcast-1.0.dtd";
const MEDIA_NS = "http://search.yahoo.com/mrss/";
const XHTML_NS = "http://www.w3.org/1999/xhtml";

const MIME_FORMATS: ReadonlyArray<readonly [string, FeedFormat]> = [
  ["application/rss+xml", "rss"],
  ["application/rdf+xml", "rdf"],
  ["application/atom+xml", "atom"],
  ["application/feed+json", "json"],
];

// Each construct ends at its first terminator and starts on a character no
// other one starts on, so the expression has one way to read any prefix and
// matching is linear in the body's length.
const PI = /<\?[^?]*(?:\?(?!>)[^?]*)*\?>/.source;
const COMMENT = /<!--[^-]*(?:-(?!->)[^-]*)*-->/.source;
const MISC = `(?:\\s|${PI}|${COMMENT})*`;
/** An internal subset: literals, comments and instructions may hold a `]`. */
const SUBSET = `[^\\]"'<]*(?:(?:"[^"]*"|'[^']*'|${COMMENT}|${PI}|<(?!\\?|!--))[^\\]"'<]*)*`;
const DOCTYPE = `<!DOCTYPE[^>[]*(?:\\[${SUBSET}\\]\\s*)?>`;

/** The first element's qualified name, past the prolog, comments and DOCTYPE. */
const ROOT = /* @__PURE__ */ new RegExp(`^${MISC}(?:${DOCTYPE}${MISC})?<([A-Za-z_][\\w.:-]*)`);

/**
 * The format a body is in, from its first element (or a JSON object), or,
 * when the body does not decide, the media type. It reads no further than
 * the root, so a match is a claim {@link parse} can still refuse.
 *
 * @example
 * ```ts
 * import { detect } from "@thomasfosterau/effect-ext/Feed"
 *
 * console.log(detect('<?xml version="1.0"?><rss version="2.0"><channel/></rss>')) // Some("rss")
 * console.log(detect("", "application/atom+xml; charset=utf-8")) // Some("atom")
 * ```
 *
 * @since 0.11.0
 * @category detection
 */
export const detect = (content: string, mimeType?: string): Option.Option<FeedFormat> => {
  const body = String.trimStart(String.startsWith("\uFEFF")(content) ? content.slice(1) : content);
  const fromMime = Option.flatMap(Option.fromNullishOr(mimeType), (type) =>
    Option.map(
      Array.findFirst(
        MIME_FORMATS,
        ([name]) => name === String.toLowerCase(String.trim(type.split(";")[0] ?? "")),
      ),
      ([, format]) => format,
    ),
  );
  if (String.startsWith("{")(body)) return Option.some("json");
  const root = ROOT.exec(body);
  if (root === null) return fromMime;
  const local = String.toLowerCase(root[1]?.split(":").at(-1) ?? "");
  if (local === "rss") return Option.some("rss");
  if (local === "feed") return Option.some("atom");
  if (local === "rdf") return Option.some("rdf");
  return Option.none();
};

// ── Shared readers ─────────────────────────────────────────────────────

type Report = (path: string, message: string) => void;

const nonEmpty = (value: Option.Option<string>): Option.Option<string> =>
  Option.filter(Option.map(value, String.trim), String.isNonEmpty);

const resolve = (base: Option.Option<string>, href: string): Option.Option<string> => {
  const target = String.trim(href);
  if (String.isEmpty(target)) return Option.none();
  return Result.getSuccess(
    Result.try(() => new URL(target, Option.getOrUndefined(base)).toString()),
  );
};

const integer = (text: Option.Option<string>): Option.Option<number> =>
  Option.flatMap(nonEmpty(text), (value) =>
    /^\d+$/.test(value) ? Option.some(Number(value)) : Option.none(),
  );

/** `itunes:duration`: seconds, or `[[h:]m:]s`. */
const duration = (text: Option.Option<string>): Option.Option<number> =>
  Option.flatMap(nonEmpty(text), (value) => {
    const match = /^(?:(?:(\d+):)?(\d{1,2}):)?(\d+(?:\.\d+)?)$/.exec(value);
    if (match === null) return Option.none();
    return Option.some(
      Number(match[1] ?? "0") * 3600 + Number(match[2] ?? "0") * 60 + Math.floor(Number(match[3])),
    );
  });

const dateAt = (report: Report, path: string, text: Option.Option<string>) =>
  Option.flatMap(nonEmpty(text), (value) => {
    const date = parseFeedDate(value);
    if (Option.isNone(date)) report(path, `unreadable date "${value}"; dropped`);
    return date;
  });

/** RSS's `email (Name)` / `Name <email>`, or a bare name. */
const rssPerson = (text: string): FeedPerson => {
  const value = String.trim(text);
  const parenthesised = /^(\S+@\S+)\s*\((.*)\)$/.exec(value);
  if (parenthesised !== null) {
    return {
      name: nonEmpty(Option.fromNullishOr(parenthesised[2])),
      email: Option.fromNullishOr(parenthesised[1]),
      url: Option.none(),
    };
  }
  const angled = /^(.*?)\s*<(\S+@\S+)>$/.exec(value);
  if (angled !== null) {
    return {
      name: nonEmpty(Option.fromNullishOr(angled[1])),
      email: Option.fromNullishOr(angled[2]),
      url: Option.none(),
    };
  }
  return /^\S+@\S+$/.test(value)
    ? { name: Option.none(), email: Option.some(value), url: Option.none() }
    : { name: Option.some(value), email: Option.none(), url: Option.none() };
};

const linkTo =
  (rel: string) =>
  (href: string): FeedLink => ({
    href,
    rel,
    type: Option.none(),
    title: Option.none(),
    length: Option.none(),
  });

const alternateLinks = (url: Option.Option<string>): ReadonlyArray<FeedLink> =>
  Array.map(Array.fromOption(url), linkTo("alternate"));

const alternate = (links: ReadonlyArray<FeedLink>): Option.Option<string> =>
  Option.map(
    Array.findFirst(links, (link) => link.rel === "alternate"),
    (link) => link.href,
  );

const html = (value: Option.Option<string>): Option.Option<FeedText> =>
  Option.map(nonEmpty(value), (text) => ({ type: "html", value: text, src: Option.none() }));

const plain = (value: Option.Option<string>): Option.Option<FeedText> =>
  Option.map(nonEmpty(value), (text) => ({ type: "text", value: text, src: Option.none() }));

const unique = (values: ReadonlyArray<string>): ReadonlyArray<string> =>
  Array.dedupe(Array.filter(Array.map(values, String.trim), String.isNonEmpty));

const enclosureOf = (
  base: Option.Option<string>,
  url: Option.Option<string>,
  type: Option.Option<string>,
  length: Option.Option<string>,
): Option.Option<FeedEnclosure> =>
  Option.map(
    Option.flatMap(url, (href) => resolve(base, href)),
    (resolved) => ({ url: resolved, type: nonEmpty(type), length: integer(length) }),
  );

const dedupeEnclosures = (enclosures: ReadonlyArray<FeedEnclosure>) =>
  Array.dedupeWith(enclosures, (left, right) => left.url === right.url);

// ── RSS 2.0 / 0.9x ─────────────────────────────────────────────────────

const none = Option.none<string>();

const rssCategories = (element: Xml.XmlElement): ReadonlyArray<string> =>
  unique([
    ...Array.map(element.childElements(none, "category"), (category) => category.textContent),
    ...Array.map(
      element.childElements(Option.some(DC_NS), "subject"),
      (childElement) => childElement.textContent,
    ),
    ...Array.flatMap(element.childElements(Option.some(ITUNES_NS), "category"), (category) =>
      Array.getSomes([
        category.attribute("text"),
        ...Array.map(category.childElements(Option.some(ITUNES_NS), "category"), (sub) =>
          sub.attribute("text"),
        ),
      ]),
    ),
  ]);

const itunesImage = (base: Option.Option<string>, element: Xml.XmlElement) =>
  Option.flatMap(
    Option.flatMap(element.child(Option.some(ITUNES_NS), "image"), (image) =>
      image.attribute("href"),
    ),
    (href) => resolve(base, href),
  );

const rssItem =
  (base: Option.Option<string>, report: Report, root: string) =>
  (item: Xml.XmlElement, index: number): FeedEntry => {
    const path = `${root}/item[${index + 1}]`;
    const text = (name: string) => nonEmpty(item.text(none, name));
    const link = Option.flatMap(text("link"), (href) => resolve(base, href));
    const guid = item.child(none, "guid");
    const permalink = Option.flatMap(guid, (element) =>
      Option.getOrElse(element.attribute("isPermaLink"), () => "true") === "true"
        ? resolve(base, element.textContent)
        : Option.none(),
    );
    const url = Option.orElse(link, () => permalink);
    const enclosures = dedupeEnclosures(
      Array.getSomes([
        ...Array.map(item.childElements(none, "enclosure"), (enclosure) => {
          const found = enclosureOf(
            base,
            enclosure.attribute("url"),
            enclosure.attribute("type"),
            enclosure.attribute("length"),
          );
          if (Option.isNone(found)) report(`${path}/enclosure`, "no url; dropped");
          return found;
        }),
        ...Array.map(
          [
            ...item.childElements(Option.some(MEDIA_NS), "content"),
            ...Array.flatMap(item.childElements(Option.some(MEDIA_NS), "group"), (group) =>
              group.childElements(Option.some(MEDIA_NS), "content"),
            ),
          ],
          (media) =>
            enclosureOf(
              base,
              media.attribute("url"),
              media.attribute("type"),
              media.attribute("fileSize"),
            ),
        ),
      ]),
    );
    const authors = Array.map(
      unique([
        ...Array.getSomes([text("author")]),
        ...Array.map(
          item.childElements(Option.some(DC_NS), "creator"),
          (childElement) => childElement.textContent,
        ),
        ...Array.getSomes([nonEmpty(item.text(Option.some(ITUNES_NS), "author"))]),
      ]),
      rssPerson,
    );
    const title = text("title");
    const summary = html(
      Option.orElse(text("description"), () =>
        nonEmpty(item.text(Option.some(ITUNES_NS), "summary")),
      ),
    );
    const content = html(item.text(Option.some(CONTENT_NS), "encoded"));
    if (Option.isNone(title) && Option.isNone(summary) && Option.isNone(content)) {
      report(path, "neither a title nor a description");
    }
    return {
      id: Option.orElse(
        Option.flatMap(guid, (element) => nonEmpty(Option.some(element.textContent))),
        () => url,
      ),
      title,
      url,
      links: alternateLinks(url),
      authors,
      published: dateAt(
        report,
        `${path}/pubDate`,
        Option.orElse(text("pubDate"), () => item.text(Option.some(DC_NS), "date")),
      ),
      updated: Option.none(),
      summary,
      content,
      enclosures,
      categories: rssCategories(item),
      image: Option.orElse(itunesImage(base, item), () =>
        Option.flatMap(
          Option.flatMap(item.child(Option.some(MEDIA_NS), "thumbnail"), (thumb) =>
            thumb.attribute("url"),
          ),
          (href) => resolve(base, href),
        ),
      ),
      duration: duration(item.text(Option.some(ITUNES_NS), "duration")),
    };
  };

const rss = (
  root: Xml.XmlElement,
  base: Option.Option<string>,
  report: Report,
): Result.Result<Omit<Feed, "diagnostics">, FeedError> => {
  const channel = root.child(none, "channel");
  if (Option.isNone(channel)) {
    return Result.fail(
      new FeedError({ reason: "UnknownFormat", message: "An RSS document needs a channel" }),
    );
  }
  const element = channel.value;
  const text = (name: string) => nonEmpty(element.text(none, name));
  const link = Option.flatMap(text("link"), (href) => resolve(base, href));
  const self = Option.flatMap(
    Array.findFirst(element.childElements(Option.some(ATOM_NS), "link"), (childElement) =>
      Option.contains(childElement.attribute("rel"), "self"),
    ),
    (xmlElement) => Option.flatMap(xmlElement.attribute("href"), (href) => resolve(base, href)),
  );
  const links = Array.getSomes([
    Option.map(link, (href): FeedLink => ({
      href,
      rel: "alternate",
      type: Option.none(),
      title: Option.none(),
      length: Option.none(),
    })),
    Option.map(self, (href): FeedLink => ({
      href,
      rel: "self",
      type: Option.none(),
      title: Option.none(),
      length: Option.none(),
    })),
  ]);
  // RSS 0.91 and 0.92 sometimes put items beside the channel.
  const items = [...element.childElements(none, "item"), ...root.childElements(none, "item")];
  return Result.succeed({
    format: "rss",
    version: nonEmpty(root.attribute("version")),
    title: text("title"),
    description: html(text("description")),
    url: link,
    feedUrl: self,
    links,
    authors: Array.map(
      unique(
        Array.getSomes([
          text("managingEditor"),
          nonEmpty(element.text(Option.some(ITUNES_NS), "author")),
        ]),
      ),
      rssPerson,
    ),
    language: text("language"),
    updated: dateAt(
      report,
      "/rss/channel/lastBuildDate",
      Option.orElse(
        Option.orElse(text("lastBuildDate"), () => text("pubDate")),
        () => element.text(Option.some(DC_NS), "date"),
      ),
    ),
    image: Option.orElse(
      Option.flatMap(
        Option.flatMap(element.child(none, "image"), (image) => image.text(none, "url")),
        (href) => resolve(base, href),
      ),
      () => itunesImage(base, element),
    ),
    categories: rssCategories(element),
    entries: Array.map(items, rssItem(base, report, "/rss/channel")),
  });
};

// ── RSS 1.0 / 0.90 (RDF) ───────────────────────────────────────────────

const rdf = (
  root: Xml.XmlElement,
  base: Option.Option<string>,
  report: Report,
): Result.Result<Omit<Feed, "diagnostics">, FeedError> => {
  const found = Array.findFirst([RSS_1_NS, RSS_090_NS], (ns) =>
    Option.map(root.child(Option.some(ns), "channel"), (channel) => [ns, channel] as const),
  );
  if (Option.isNone(found)) {
    return Result.fail(
      new FeedError({ reason: "UnknownFormat", message: "An RDF document with no RSS channel" }),
    );
  }
  const [namespace, channel] = found.value;
  const ns = Option.some(namespace);
  const link = Option.flatMap(nonEmpty(channel.text(ns, "link")), (href) => resolve(base, href));
  return Result.succeed({
    format: "rdf",
    version: Option.some(namespace === RSS_1_NS ? "1.0" : "0.90"),
    title: nonEmpty(channel.text(ns, "title")),
    description: plain(channel.text(ns, "description")),
    url: link,
    feedUrl: Option.none(),
    links: alternateLinks(link),
    authors: Array.map(
      unique(
        Array.map(
          channel.childElements(Option.some(DC_NS), "creator"),
          (childElement) => childElement.textContent,
        ),
      ),
      rssPerson,
    ),
    language: nonEmpty(channel.text(Option.some(DC_NS), "language")),
    updated: dateAt(report, "/RDF/channel/dc:date", channel.text(Option.some(DC_NS), "date")),
    image: Option.flatMap(
      Option.flatMap(root.child(ns, "image"), (image) => image.text(ns, "url")),
      (href) => resolve(base, href),
    ),
    categories: unique(
      Array.map(
        channel.childElements(Option.some(DC_NS), "subject"),
        (childElement) => childElement.textContent,
      ),
    ),
    entries: Array.map(root.childElements(ns, "item"), (item, index): FeedEntry => {
      const path = `/RDF/item[${index + 1}]`;
      const url = Option.flatMap(nonEmpty(item.text(ns, "link")), (href) => resolve(base, href));
      return {
        id: Option.orElse(nonEmpty(item.attributeNS(Option.some(RDF_NS), "about")), () => url),
        title: nonEmpty(item.text(ns, "title")),
        url,
        links: alternateLinks(url),
        authors: Array.map(
          unique(
            Array.map(
              item.childElements(Option.some(DC_NS), "creator"),
              (childElement) => childElement.textContent,
            ),
          ),
          rssPerson,
        ),
        published: dateAt(report, `${path}/dc:date`, item.text(Option.some(DC_NS), "date")),
        updated: Option.none(),
        summary: html(item.text(ns, "description")),
        content: html(item.text(Option.some(CONTENT_NS), "encoded")),
        enclosures: [],
        categories: unique(
          Array.map(
            item.childElements(Option.some(DC_NS), "subject"),
            (childElement) => childElement.textContent,
          ),
        ),
        image: Option.none(),
        duration: Option.none(),
      };
    }),
  });
};

// ── Atom ───────────────────────────────────────────────────────────────

const atom = Option.some(ATOM_NS);

/** `xml:base` on the element, resolved against the base it inherits (RFC 4287 §2). */
const baseOf = (element: Xml.XmlElement, inherited: Option.Option<string>) =>
  Option.match(element.attribute("xml:base"), {
    onNone: () => inherited,
    onSome: (href) => Option.orElse(resolve(inherited, href), () => inherited),
  });

/** An Atom text construct (§3.1) or `content` (§4.1.3). */
const atomText = (
  element: Xml.XmlElement,
  base: Option.Option<string>,
): Option.Option<FeedText> => {
  const type = String.toLowerCase(Option.getOrElse(element.attribute("type"), () => "text"));
  const src = Option.flatMap(element.attribute("src"), (href) =>
    resolve(baseOf(element, base), href),
  );
  if (Option.isSome(src)) return Option.some({ type, value: "", src });
  if (type === "xhtml") {
    const div = Option.orElse(element.child(Option.some(XHTML_NS), "div"), () =>
      Array.head(element.elements),
    );
    const value = Option.match(div, {
      onNone: () => element.textContent,
      onSome: (wrapper) => Array.join(Array.map(wrapper.children, Xml.serialize), ""),
    });
    return Option.some({ type, value: String.trim(value), src: Option.none() });
  }
  if (type === "text" || type === "html") {
    return Option.map(nonEmpty(Option.some(element.textContent)), (value) => ({
      type,
      value,
      src: Option.none(),
    }));
  }
  // Other media types: XML types keep their markup, the rest is text (Base64 for binary).
  const value = Array.match(element.elements, {
    onEmpty: () => element.textContent,
    onNonEmpty: () => Array.join(Array.map(element.children, Xml.serialize), ""),
  });
  return Option.some({ type, value: String.trim(value), src: Option.none() });
};

const atomLinks = (element: Xml.XmlElement, base: Option.Option<string>): ReadonlyArray<FeedLink> =>
  Array.getSomes(
    Array.map(element.childElements(atom, "link"), (link) =>
      Option.map(
        Option.flatMap(link.attribute("href"), (href) => resolve(baseOf(link, base), href)),
        (href): FeedLink => ({
          href,
          rel: Option.getOrElse(nonEmpty(link.attribute("rel")), () => "alternate"),
          type: nonEmpty(link.attribute("type")),
          title: nonEmpty(link.attribute("title")),
          length: integer(link.attribute("length")),
        }),
      ),
    ),
  );

const atomPeople = (
  element: Xml.XmlElement,
  name: "author" | "contributor",
  base: Option.Option<string>,
): ReadonlyArray<FeedPerson> =>
  Array.map(element.childElements(atom, name), (person) => ({
    name: nonEmpty(person.text(atom, "name")),
    email: nonEmpty(person.text(atom, "email")),
    url: Option.flatMap(nonEmpty(person.text(atom, "uri")), (href) =>
      resolve(baseOf(person, base), href),
    ),
  }));

const atomCategories = (element: Xml.XmlElement) =>
  unique(
    Array.getSomes(
      Array.map(element.childElements(atom, "category"), (category) =>
        Option.orElse(nonEmpty(category.attribute("label")), () => category.attribute("term")),
      ),
    ),
  );

const atomFeed = (
  root: Xml.XmlElement,
  inherited: Option.Option<string>,
  report: Report,
): Omit<Feed, "diagnostics"> => {
  const base = baseOf(root, inherited);
  const links = atomLinks(root, base);
  const textOf = (element: Xml.XmlElement, name: string) =>
    Option.flatMap(element.child(atom, name), (child) => atomText(child, baseOf(element, base)));
  return {
    format: "atom",
    version: Option.some("1.0"),
    title: Option.map(textOf(root, "title"), (title) => title.value),
    description: textOf(root, "subtitle"),
    url: alternate(links),
    feedUrl: Option.map(
      Array.findFirst(links, (link) => link.rel === "self"),
      (link) => link.href,
    ),
    links,
    authors: atomPeople(root, "author", base),
    language: nonEmpty(root.attribute("xml:lang")),
    updated: dateAt(report, "/feed/updated", root.text(atom, "updated")),
    image: Option.flatMap(
      Option.orElse(nonEmpty(root.text(atom, "logo")), () => nonEmpty(root.text(atom, "icon"))),
      (href) => resolve(base, href),
    ),
    categories: atomCategories(root),
    entries: Array.map(root.childElements(atom, "entry"), (entry, index): FeedEntry => {
      const path = `/feed/entry[${index + 1}]`;
      const entryBase = baseOf(entry, base);
      const entryLinks = atomLinks(entry, entryBase);
      const title = Option.map(textOf(entry, "title"), (text) => text.value);
      const id = nonEmpty(entry.text(atom, "id"));
      if (Option.isNone(id)) report(`${path}/id`, "missing");
      if (Option.isNone(title)) report(`${path}/title`, "missing");
      const updated = dateAt(report, `${path}/updated`, entry.text(atom, "updated"));
      return {
        id,
        title,
        url: alternate(entryLinks),
        links: entryLinks,
        authors: Array.match(atomPeople(entry, "author", entryBase), {
          onEmpty: () => atomPeople(root, "author", base),
          onNonEmpty: (people) => people,
        }),
        published: dateAt(report, `${path}/published`, entry.text(atom, "published")),
        updated,
        summary: textOf(entry, "summary"),
        content: Option.flatMap(entry.child(atom, "content"), (content) =>
          atomText(content, entryBase),
        ),
        enclosures: Array.map(
          Array.filter(entryLinks, (link) => link.rel === "enclosure"),
          (link) => ({ url: link.href, type: link.type, length: link.length }),
        ),
        categories: atomCategories(entry),
        image: Option.flatMap(
          Option.flatMap(entry.child(Option.some(MEDIA_NS), "thumbnail"), (thumb) =>
            thumb.attribute("url"),
          ),
          (href) => resolve(entryBase, href),
        ),
        duration: duration(entry.text(Option.some(ITUNES_NS), "duration")),
      };
    }),
  };
};

// ── JSON Feed ──────────────────────────────────────────────────────────

const jsonPeople = (
  base: Option.Option<string>,
  authors?: ReadonlyArray<JsonFeedAuthor>,
): ReadonlyArray<FeedPerson> =>
  Array.map(authors ?? [], (author) => ({
    name: nonEmpty(Option.fromNullishOr(author.name)),
    email: Option.none(),
    url: Option.flatMap(Option.fromNullishOr(author.url), (href) => resolve(base, href)),
  }));

const jsonItem =
  (base: Option.Option<string>, report: Report, authors: ReadonlyArray<FeedPerson>) =>
  (item: JsonFeedItem, index: number): FeedEntry => {
    const path = `$.items[${index}]`;
    const url = Option.flatMap(Option.fromNullishOr(item.url), (href) => resolve(base, href));
    const external = Option.flatMap(Option.fromNullishOr(item.external_url), (href) =>
      resolve(base, href),
    );
    return {
      id: nonEmpty(Option.some(item.id)),
      title: nonEmpty(Option.fromNullishOr(item.title)),
      url,
      links: Array.getSomes([
        Option.map(url, linkTo("alternate")),
        Option.map(external, linkTo("related")),
      ]),
      authors: Array.match(jsonPeople(base, item.authors), {
        onEmpty: () => authors,
        onNonEmpty: (people) => people,
      }),
      published: dateAt(
        report,
        `${path}.date_published`,
        Option.fromNullishOr(item.date_published),
      ),
      updated: dateAt(report, `${path}.date_modified`, Option.fromNullishOr(item.date_modified)),
      summary: plain(Option.fromNullishOr(item.summary)),
      content: Option.orElse(html(Option.fromNullishOr(item.content_html)), () =>
        plain(Option.fromNullishOr(item.content_text)),
      ),
      enclosures: Array.getSomes(
        Array.map(item.attachments ?? [], (attachment) =>
          enclosureOf(
            base,
            Option.some(attachment.url),
            Option.some(attachment.mime_type),
            Option.map(Option.fromNullishOr(attachment.size_in_bytes), globalThis.String),
          ),
        ),
      ),
      categories: unique(item.tags ?? []),
      image: Option.flatMap(Option.fromNullishOr(item.image), (href) => resolve(base, href)),
      duration: Option.none(),
    };
  };

const jsonFeed = (
  parsed: ParsedJsonFeed,
  base: Option.Option<string>,
  report: Report,
): Omit<Feed, "diagnostics"> => {
  const { feed } = parsed;
  const url = Option.flatMap(Option.fromNullishOr(feed.home_page_url), (href) =>
    resolve(base, href),
  );
  const feedUrl = Option.flatMap(Option.fromNullishOr(feed.feed_url), (href) =>
    resolve(base, href),
  );
  const itemBase = Option.orElse(feedUrl, () => base);
  const authors = jsonPeople(itemBase, feed.authors);
  return {
    format: "json",
    version: Option.some(parsed.version),
    title: nonEmpty(Option.some(feed.title)),
    description: plain(Option.fromNullishOr(feed.description)),
    url,
    feedUrl,
    links: Array.getSomes([
      Option.map(url, linkTo("alternate")),
      Option.map(feedUrl, linkTo("self")),
      Option.flatMap(Option.fromNullishOr(feed.next_url), (href) =>
        Option.map(resolve(itemBase, href), linkTo("next")),
      ),
    ]),
    authors,
    language: nonEmpty(Option.fromNullishOr(feed.language)),
    updated: Option.none(),
    image: Option.flatMap(
      Option.orElse(Option.fromNullishOr(feed.icon), () => Option.fromNullishOr(feed.favicon)),
      (href) => resolve(itemBase, href),
    ),
    categories: [],
    entries: Array.map(feed.items, jsonItem(itemBase, report, authors)),
  };
};

// ── Parsing ────────────────────────────────────────────────────────────

const UnknownFromJson = Schema.fromJsonString(Schema.Unknown);

const fromXml = (
  document: Xml.XmlDocument,
  base: Option.Option<string>,
  report: Report,
): Result.Result<Omit<Feed, "diagnostics">, FeedError> => {
  const root = document.root;
  const local = root.name.local;
  const namespace = Option.getOrElse(root.name.namespace, () => "");
  if (local === "rss") return rss(root, base, report);
  if (local === "feed" && namespace === ATOM_NS)
    return Result.succeed(atomFeed(root, base, report));
  if (local === "RDF" && namespace === RDF_NS) return rdf(root, base, report);
  return Result.fail(
    new FeedError({ reason: "UnknownFormat", message: `<${local}> is not a feed's root element` }),
  );
};

/**
 * Reads a feed body into a {@link Feed}: RSS 2.0 and 0.9x, RSS 1.0 and
 * 0.90, Atom 1.0 or JSON Feed, chosen by {@link detect}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { parse } from "@thomasfosterau/effect-ext/Feed"
 *
 * const feed = await Effect.runPromise(
 *   parse(
 *     `<rss version="2.0"><channel><title>Example</title>
 *        <item><title>Hello</title><link>/hello</link><pubDate>Tue, 10 Jun 2003 04:00:00 GMT</pubDate></item>
 *      </channel></rss>`,
 *     { base: "https://example.com/feed.xml" },
 *   ),
 * )
 * console.log(feed.format, Option.getOrNull(feed.title)) // "rss" "Example"
 * console.log(Option.getOrNull(feed.entries[0]!.url)) // "https://example.com/hello"
 * ```
 *
 * @since 0.11.0
 * @category parsing
 */
export const parse = (content: string, options?: ParseOptions): Effect.Effect<Feed, FeedError> =>
  Effect.suspend(() => {
    const diagnostics: Array<FeedDiagnostic> = [];
    const report: Report = (path, message) => {
      diagnostics.push({ path, message });
    };
    const base = Option.fromNullishOr(options?.base);
    const finish = (feed: Omit<Feed, "diagnostics">): Feed => ({ ...feed, diagnostics });
    const format = detect(content, options?.mimeType);
    if (Option.isNone(format)) {
      return Effect.fail(
        new FeedError({ reason: "UnknownFormat", message: "Neither RSS, Atom nor JSON Feed" }),
      );
    }
    if (format.value === "json") {
      return Schema.decodeEffect(UnknownFromJson)(content).pipe(
        Effect.mapError(
          () => new FeedError({ reason: "InvalidJson", message: "The body is not JSON" }),
        ),
        Effect.flatMap((json) =>
          Result.match(decodeJsonFeed(json), {
            onFailure: (error) =>
              Effect.fail(new FeedError({ reason: "InvalidJson", message: error.message })),
            onSuccess: (parsed) => {
              Array.forEach(parsed.diagnostics, (diagnostic) =>
                report(diagnostic.path, diagnostic.message),
              );
              return Effect.succeed(finish(jsonFeed(parsed, base, report)));
            },
          }),
        ),
      );
    }
    return Xml.parse(content).pipe(
      Effect.mapError((error) => new FeedError({ reason: "InvalidXml", message: error.message })),
      Effect.flatMap((document) =>
        Result.match(fromXml(document, base, report), {
          onFailure: Effect.fail,
          onSuccess: (feed) => Effect.succeed(finish(feed)),
        }),
      ),
    );
  });
