/**
 * Feed discovery for a podcast app or feed reader: from whatever URL a user
 * pastes (a feed, a show page, a home page) to the RSS, Atom or JSON feeds
 * behind it, each fetched and checked before it is offered.
 */
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { Xml } from "@thomasfosterau/effect-xml";
import { fetchPage, hasToken, isHtml, type Page, readHtml, resolveHref } from "./crawler.ts";

const ATOM_NS = "http://www.w3.org/2005/Atom";
const RSS_1_NS = "http://purl.org/rss/1.0/";
const ITUNES_NS = "http://www.itunes.com/dtds/podcast-1.0.dtd";
const PODCAST_NS = "https://podcastindex.org/namespace/1.0";

/** The media types a `<link rel="alternate">` names a feed with. */
const FEED_TYPES = HashSet.make(
  "application/rss+xml",
  "application/atom+xml",
  "application/rdf+xml",
  "application/feed+json",
  "application/json",
);

/** Where sites without a `<link rel="alternate">` commonly serve their feed. */
const COMMON_PATHS = ["/feed", "/rss.xml", "/feed.xml", "/atom.xml", "/index.xml", "/feed.json"];

/** One item (RSS) or entry (Atom, JSON Feed), as the feed gives it. */
export interface FeedEntry {
  readonly title: Option.Option<string>;
  /** The item's page, resolved against the feed's URL. */
  readonly url: Option.Option<string>;
  /** When it was published (or, failing that, updated), if the date parses. */
  readonly published: Option.Option<DateTime.Utc>;
}

/** A feed that was fetched and parsed. */
export interface Feed {
  readonly url: string;
  readonly format: "rss" | "atom" | "rdf" | "json";
  readonly title: Option.Option<string>;
  /** Its items (or entries), in feed order. */
  readonly entries: ReadonlyArray<FeedEntry>;
  /** Whether it is a podcast: an iTunes or Podcasting 2.0 namespace, or audio / video enclosures. */
  readonly podcast: boolean;
}

/** Discovery options. */
export interface DiscoverOptions {
  /** Try {@link COMMON_PATHS} when the page links no feed. Defaults to `true`. */
  readonly probe?: boolean;
  /** The most candidate URLs fetched. Defaults to 8. */
  readonly maxCandidates?: number;
}

const isMedia = (type: Option.Option<string>) =>
  Option.exists(type, (value) => /^(audio|video)\//i.test(Str.trim(value)));

const nonEmpty = (value: Option.Option<string>) =>
  Option.filter(Option.map(value, Str.trim), Str.isNonEmpty);

/** RFC 822 (RSS), RFC 3339 (Atom, JSON Feed) or W3CDTF (Dublin Core) dates, as `Date` reads them. */
const dateOf = (value: Option.Option<string>): Option.Option<DateTime.Utc> =>
  Option.flatMap(nonEmpty(value), (text) => Option.map(DateTime.make(text), DateTime.toUtc));

const entryOf = (
  base: string,
  fields: {
    readonly title: Option.Option<string>;
    readonly url: Option.Option<string>;
    readonly published: Option.Option<string>;
  },
): FeedEntry => ({
  title: nonEmpty(fields.title),
  url: Option.flatMap(nonEmpty(fields.url), (href) => resolveHref(base, href)),
  published: dateOf(fields.published),
});

const DC_NS = "http://purl.org/dc/elements/1.1/";

/** An XML feed: RSS 2.0 (and 0.9x), Atom 1.0 or RSS 1.0 (RDF). */
const xmlFeed = (url: string, document: Xml.XmlDocument): Option.Option<Feed> => {
  const root = document.root;
  const local = root.name.local;
  const namespace = Option.getOrElse(root.name.namespace, () => "");
  if (local === "rss") {
    return Option.map(root.child(Option.none(), "channel"), (channel) => {
      const items = channel.childElements(Option.none(), "item");
      const enclosures = Arr.flatMap(items, (item) =>
        item.childElements(Option.none(), "enclosure"),
      );
      const namespaced = Arr.some(channel.elements, (element) =>
        Option.exists(element.name.namespace, (ns) => ns === ITUNES_NS || ns === PODCAST_NS),
      );
      return {
        url,
        format: "rss",
        title: nonEmpty(channel.text(Option.none(), "title")),
        entries: Arr.map(items, (item) =>
          entryOf(url, {
            title: item.text(Option.none(), "title"),
            url: item.text(Option.none(), "link"),
            published: Option.orElse(item.text(Option.none(), "pubDate"), () =>
              item.text(Option.some(DC_NS), "date"),
            ),
          }),
        ),
        podcast:
          namespaced || Arr.some(enclosures, (enclosure) => isMedia(enclosure.attribute("type"))),
      } satisfies Feed;
    });
  }
  if (local === "feed" && namespace === ATOM_NS) {
    const entries = root.childElements(Option.some(ATOM_NS), "entry");
    const enclosures = Arr.filter(
      Arr.flatMap(entries, (entry) => entry.childElements(Option.some(ATOM_NS), "link")),
      (link) => Option.contains(link.attribute("rel"), "enclosure"),
    );
    return Option.some({
      url,
      format: "atom",
      title: nonEmpty(root.text(Option.some(ATOM_NS), "title")),
      entries: Arr.map(entries, (entry) =>
        entryOf(url, {
          title: entry.text(Option.some(ATOM_NS), "title"),
          url: Option.flatMap(
            Arr.findFirst(
              entry.childElements(Option.some(ATOM_NS), "link"),
              (link) => Option.getOrElse(link.attribute("rel"), () => "alternate") === "alternate",
            ),
            (link) => link.attribute("href"),
          ),
          published: Option.orElse(entry.text(Option.some(ATOM_NS), "published"), () =>
            entry.text(Option.some(ATOM_NS), "updated"),
          ),
        }),
      ),
      podcast: Arr.some(enclosures, (link) => isMedia(link.attribute("type"))),
    });
  }
  if (local === "RDF") {
    return Option.some({
      url,
      format: "rdf",
      title: nonEmpty(
        Option.flatMap(root.child(Option.some(RSS_1_NS), "channel"), (channel) =>
          channel.text(Option.some(RSS_1_NS), "title"),
        ),
      ),
      entries: Arr.map(root.childElements(Option.some(RSS_1_NS), "item"), (item) =>
        entryOf(url, {
          title: item.text(Option.some(RSS_1_NS), "title"),
          url: item.text(Option.some(RSS_1_NS), "link"),
          published: item.text(Option.some(DC_NS), "date"),
        }),
      ),
      podcast: false,
    });
  }
  return Option.none();
};

/** The part of a JSON Feed (https://jsonfeed.org/version/1.1) discovery reads. */
const JsonFeedDocument = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String.check(Schema.isStartingWith("https://jsonfeed.org/version/")),
    title: Schema.optionalKey(Schema.String),
    items: Schema.Array(
      Schema.Struct({
        title: Schema.optionalKey(Schema.String),
        url: Schema.optionalKey(Schema.String),
        date_published: Schema.optionalKey(Schema.String),
        attachments: Schema.optionalKey(
          Schema.Array(Schema.Struct({ mime_type: Schema.optionalKey(Schema.String) })),
        ),
      }),
    ),
  }),
);

const jsonFeed = (url: string, body: string): Option.Option<Feed> =>
  Option.map(Schema.decodeOption(JsonFeedDocument)(body), (document) => ({
    url,
    format: "json",
    title: nonEmpty(Option.fromNullishOr(document.title)),
    entries: Arr.map(document.items, (item) =>
      entryOf(url, {
        title: Option.fromNullishOr(item.title),
        url: Option.fromNullishOr(item.url),
        published: Option.fromNullishOr(item.date_published),
      }),
    ),
    podcast: Arr.some(document.items, (item) =>
      Arr.some(item.attachments ?? [], (attachment) =>
        isMedia(Option.fromNullishOr(attachment.mime_type)),
      ),
    ),
  }));

/**
 * The page as a feed, if it is one. Sites serve feeds as `text/xml`,
 * `application/xml` or even `text/html`, so the body decides, not the media
 * type.
 */
export const asFeed = (page: Page): Effect.Effect<Option.Option<Feed>> => {
  const body = Str.trimStart(page.body);
  if (Str.startsWith("{")(body)) return Effect.succeed(jsonFeed(page.url, body));
  if (!Str.startsWith("<")(body) || isHtml(page)) return Effect.succeedNone;
  return Xml.parse(body).pipe(
    Effect.map((document) => xmlFeed(page.url, document)),
    Effect.orElseSucceed(Option.none<Feed>),
  );
};

/** Every `<link rel="alternate">` on the page whose type is a feed's, resolved. */
const linkedFeeds = (page: Page) =>
  Effect.map(readHtml(page), (html) =>
    Arr.dedupe(
      Arr.getSomes(
        Arr.map(
          Arr.filter(
            html.document.documentElement.descendants("link"),
            (link) =>
              hasToken(link.attribute("rel"), "alternate") &&
              Option.exists(link.attribute("type"), (type) =>
                HashSet.has(FEED_TYPES, Str.toLowerCase(Str.trim(type))),
              ),
          ),
          (link) => Option.flatMap(link.attribute("href"), (href) => resolveHref(html.base, href)),
        ),
      ),
    ),
  );

/** Fetches a candidate and keeps it if it is a feed. Any refusal (robots.txt included) or failure drops it. */
const tryFeed = (url: string) =>
  fetchPage(url).pipe(
    Effect.flatMap(asFeed),
    Effect.catch((error) =>
      Effect.as(Effect.logDebug(`feed candidate ${url} dropped: ${error._tag}`), Option.none()),
    ),
  );

/**
 * The feeds behind a URL a user entered. If it is a feed, that feed; else
 * the feeds its HTML links with `<link rel="alternate">`; else, when
 * `probe` is on, whichever {@link COMMON_PATHS} on its origin answer with a
 * feed. Every request is the polite client's: a path robots.txt disallows is
 * never fetched, and a second discovery of the same site within the cache's
 * lifetime revalidates rather than refetches.
 *
 * Fails only when the URL itself cannot be fetched.
 */
export const discoverFeeds = (input: string, options: DiscoverOptions = {}) =>
  Effect.gen(function* () {
    const page = yield* fetchPage(input);
    const direct = yield* asFeed(page);
    if (Option.isSome(direct)) return [direct.value];
    if (!isHtml(page)) return [];
    const linked = yield* linkedFeeds(page);
    const candidates =
      Arr.isReadonlyArrayNonEmpty(linked) || options.probe === false
        ? linked
        : Arr.getSomes(Arr.map(COMMON_PATHS, (path) => resolveHref(page.url, path)));
    const feeds = yield* Effect.forEach(
      Arr.take(candidates, options.maxCandidates ?? 8),
      tryFeed,
      // The polite client already serialises requests per origin; this lets
      // feeds linked on other hosts (a podcast host, FeedBurner) go in parallel.
      { concurrency: 4 },
    );
    return Arr.getSomes(feeds);
  });
