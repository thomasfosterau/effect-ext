/**
 * Link previews for URLs users submit: Open Graph, Twitter card and
 * schema.org JSON-LD metadata, read through the polite client so an
 * untrusted URL can't reach a private address or a disallowed path.
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import {
  type FetchError,
  fetchPage,
  hasToken,
  hrefs,
  type HtmlPage,
  isHtml,
  readHtml,
  resolveHref,
} from "./crawler.ts";

/** What a page says about itself. Every field is the page's own claim; none is checked. */
export interface PageMetadata {
  /** `<link rel="canonical">` or `og:url`, else the URL fetched (after redirects). */
  readonly url: string;
  readonly title: Option.Option<string>;
  readonly description: Option.Option<string>;
  readonly image: Option.Option<string>;
  readonly siteName: Option.Option<string>;
  /** `og:type` (`article`, `website`, …). */
  readonly type: Option.Option<string>;
  /** `article:published_time` or JSON-LD `datePublished`, as written. */
  readonly published: Option.Option<string>;
  /** Every `og:*`, `article:*` and `twitter:*` property, each with every value it was given. */
  readonly properties: Record.ReadonlyRecord<string, ReadonlyArray<string>>;
  /** Every JSON-LD node, `@graph`s flattened. */
  readonly jsonLd: ReadonlyArray<Schema.JsonObject>;
  /** Their `@type`s (`NewsArticle`, `Product`, `Organization`, …). */
  readonly schemaTypes: ReadonlyArray<string>;
}

/** Why a submitted link gets no preview, in terms a form can show. */
export class LinkRejected extends Schema.TaggedError<
  LinkRejected,
  { readonly brand: unique symbol }
>()("LinkRejected", {
  url: Schema.String,
  reason: Schema.Literals([
    "not-a-public-url",
    "disallowed-by-robots",
    "unavailable",
    "not-html",
    "too-large",
    "timed-out",
  ]),
}) {}

const JsonLd = Schema.fromJsonString(Schema.Json);

/** A JSON-LD node: a JSON object (its `@type`, `headline`, …). */
type Node = Schema.JsonObject;

const isList = (value: Schema.Json): value is Schema.JsonArray => globalThis.Array.isArray(value);
const isNode = (value: Schema.Json): value is Node => Predicate.isObject(value) && !isList(value);

/** A node's property; a JSON `null` says nothing, so it is absent too. */
const field = (node: Node, key: string): Option.Option<Schema.Json> =>
  Option.fromNullishOr(node[key]);

/** A JSON-LD value as nodes: an array's members, a `@graph`'s members, or itself. */
const nodesOf = (value: Schema.Json): ReadonlyArray<Node> => {
  if (isList(value)) return Array.flatMap(value, nodesOf);
  if (!isNode(value)) return [];
  return Option.match(Option.filter(field(value, "@graph"), isList), {
    onNone: () => [value],
    onSome: (graph) => Array.flatMap(graph, nodesOf),
  });
};

/** A node's `@type`s: one or several. */
const typesOf = (node: Node): ReadonlyArray<string> =>
  Option.match(field(node, "@type"), {
    onNone: () => [],
    onSome: (type) =>
      Predicate.isString(type)
        ? [type]
        : isList(type)
          ? Array.filter(type, Predicate.isString)
          : [],
  });

/** A JSON-LD value as text: a string, or a `url` / `name` inside an object (an `ImageObject`, a `Person`). */
const textOf = (value: Schema.Json): Option.Option<string> => {
  if (Predicate.isString(value)) return Option.some(value);
  if (isList(value)) return Array.head(Array.getSomes(Array.map(value, textOf)));
  if (isNode(value)) return Option.orElse(textAt(value, "url"), () => textAt(value, "name"));
  return Option.none();
};

/** A node's property as text. */
const textAt = (node: Node, key: string): Option.Option<string> =>
  Option.flatMap(field(node, key), textOf);

const clean = (value: Option.Option<string>) =>
  Option.filter(
    Option.map(value, (text) => String.trim(text.replace(/\s+/g, " "))),
    String.isNonEmpty,
  );

/** The first candidate that is `Some`, tried in order. */
const first = (...candidates: ReadonlyArray<() => Option.Option<string>>) =>
  Array.reduce(candidates, Option.none<string>(), (found, next) => Option.orElse(found, next));

/**
 * Reads the metadata of a parsed page. Open Graph wins over Twitter cards,
 * which win over the first JSON-LD node and then plain HTML (`<title>`,
 * `<meta name="description">`). Honours the page's directives: `nosnippet`
 * drops the description and `noimageindex` the image.
 */
export const extractMetadata = (html: HtmlPage): PageMetadata => {
  const root = html.document.documentElement;
  const metas = root.descendants("meta");
  const properties = Array.reduce(
    metas,
    Record.empty<string, ReadonlyArray<string>>(),
    (all, meta) =>
      Option.match(
        Option.all([
          Option.map(
            Option.orElse(meta.attribute("property"), () => meta.attribute("name")),
            String.toLowerCase,
          ),
          meta.attribute("content"),
        ]),
        {
          onNone: () => all,
          onSome: ([key, content]) =>
            /^(og|article|twitter):/.test(key)
              ? { ...all, [key]: [...(all[key] ?? []), content] }
              : all,
        },
      ),
  );
  const property = (key: string) => clean(Option.flatMap(Record.get(properties, key), Array.head));
  const named = (name: string) =>
    clean(
      Option.flatMap(
        Array.findFirst(metas, (meta) =>
          Option.exists(meta.attribute("name"), (value) => String.toLowerCase(value) === name),
        ),
        (meta) => meta.attribute("content"),
      ),
    );

  const scripts = Array.filter(root.descendants("script"), (script) =>
    Option.exists(
      script.attribute("type"),
      (type) => String.toLowerCase(String.trim(type)) === "application/ld+json",
    ),
  );
  // A page's broken JSON-LD block is skipped, not fatal.
  const jsonLd = Array.flatMap(scripts, (script) =>
    Option.match(Schema.decodeOption(JsonLd)(script.textContent), {
      onNone: () => [],
      onSome: nodesOf,
    }),
  );
  const primary = Array.head(jsonLd);
  const fromJsonLd = (key: string) => clean(Option.flatMap(primary, (node) => textAt(node, key)));

  const canonical = Array.head(
    hrefs(html, "link", (link) => hasToken(link.attribute("rel"), "canonical")),
  );
  return {
    url: Option.getOrElse(
      first(
        () => canonical,
        () => Option.flatMap(property("og:url"), (url) => resolveHref(html.base, url)),
      ),
      () => html.page.url,
    ),
    title: first(
      () => property("og:title"),
      () => property("twitter:title"),
      () => fromJsonLd("headline"),
      () => fromJsonLd("name"),
      () => clean(Option.map(Array.head(root.descendants("title")), (title) => title.textContent)),
    ),
    description: html.directives.nosnippet
      ? Option.none()
      : first(
          () => property("og:description"),
          () => property("twitter:description"),
          () => fromJsonLd("description"),
          () => named("description"),
        ),
    image: html.directives.noimageindex
      ? Option.none()
      : Option.flatMap(
          first(
            () => property("og:image"),
            () => property("og:image:url"),
            () => property("twitter:image"),
            () => fromJsonLd("image"),
          ),
          (image) => resolveHref(html.base, image),
        ),
    siteName: first(
      () => property("og:site_name"),
      () =>
        clean(
          Option.flatMap(
            Array.findFirst(jsonLd, (node) => Array.contains(typesOf(node), "WebSite")),
            (node) => textAt(node, "name"),
          ),
        ),
    ),
    type: property("og:type"),
    published: first(
      () => property("article:published_time"),
      () => fromJsonLd("datePublished"),
    ),
    properties,
    jsonLd,
    schemaTypes: Array.dedupe(Array.flatMap(jsonLd, (node) => typesOf(node))),
  };
};

/** A fetch failure as the reason a form shows. */
const reasonOf = Match.type<FetchError>().pipe(
  Match.tagsExhaustive({
    UnsafeUrl: () => "not-a-public-url" as const,
    OutOfScope: () => "not-a-public-url" as const,
    RobotsDisallowed: () => "disallowed-by-robots" as const,
    ResponseTooLarge: () => "too-large" as const,
    RequestTimedOut: () => "timed-out" as const,
    PageUnavailable: () => "unavailable" as const,
    RedirectRejected: () => "unavailable" as const,
    HttpClientError: () => "unavailable" as const,
  }),
);

/**
 * The preview for a URL a user submitted. The polite client refuses a
 * private or loopback address on the first request and on every redirect,
 * so a submitted `http://169.254.169.254/` is a {@link LinkRejected}, not a
 * request; robots.txt is honoured even though a person asked, because the
 * request still comes from your crawler.
 */
export const previewLink = (submitted: string) =>
  Effect.gen(function* () {
    const reject = (reason: LinkRejected["reason"]) => new LinkRejected({ url: submitted, reason });
    const page = yield* fetchPage(submitted).pipe(
      Effect.mapError((error) => reject(reasonOf(error))),
    );
    if (!isHtml(page)) return yield* reject("not-html");
    // The HTML parser accepts any markup; it fails only past its size limits.
    const html = yield* readHtml(page).pipe(Effect.mapError(() => reject("too-large")));

    return extractMetadata(html);
  });
