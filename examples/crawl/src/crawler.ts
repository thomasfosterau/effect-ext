/**
 * What the crawl examples share: the polite client with the crawler's
 * identity beside it, one page fetched and read, and HTML helpers over
 * effect-xml's WHATWG parser.
 */
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as Headers from "effect/http/Headers";
import type * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import { Html } from "@thomasfosterau/effect-xml";
import {
  Directives,
  HttpCache,
  type Identity,
  Pacing,
  PoliteClient,
} from "@thomasfosterau/effect-ext/Crawl";
import * as Url from "@thomasfosterau/effect-ext/Url";

/** The identity the polite client sends, for reading the directives addressed to it. */
export class CrawlerIdentity extends Context.Service<CrawlerIdentity, Identity.Identity>()(
  "examples/crawl/CrawlerIdentity",
) {}

/**
 * The crawler over the stores it is given: the polite client and its
 * identity. Give several processes the same `PacingStore` and
 * `HttpCacheStore` and they share one schedule per origin and one cache.
 */
export const layerWithStores = (
  options: PoliteClient.Options,
): Layer.Layer<
  PoliteClient.PoliteClient | CrawlerIdentity,
  never,
  HttpClient.HttpClient | Pacing.PacingStore | HttpCache.HttpCacheStore
> => Layer.merge(PoliteClient.layer(options), Layer.succeed(CrawlerIdentity, options.identity));

/** The crawler with in-memory stores, for one process. */
export const layer = (
  options: PoliteClient.Options,
): Layer.Layer<PoliteClient.PoliteClient | CrawlerIdentity, never, HttpClient.HttpClient> =>
  layerWithStores(options).pipe(
    Layer.provide(Layer.merge(Pacing.layerMemory, HttpCache.layerMemory)),
  );

/** The page answered with a status other than 2xx. */
export class PageUnavailable extends Schema.TaggedError<
  PageUnavailable,
  { readonly brand: unique symbol }
>()("PageUnavailable", { url: Schema.String, status: Schema.Finite }) {}

/** Every way fetching one page can fail. */
export type FetchError =
  | PageUnavailable
  | PoliteClient.CrawlError
  | HttpClientError.HttpClientError;

/** One fetched page. */
export interface Page {
  /** The URL the page came from, after redirects. */
  readonly url: string;
  /** The media type, lowercased and without parameters (`text/html`). */
  readonly mediaType: string;
  readonly body: string;
  /** The `X-Robots-Tag` directives addressed to this crawler. */
  readonly directives: Directives.Directives;
}

/**
 * `GET url` through the polite client: robots.txt, pacing, retries, the
 * cache and the limits all apply. A non-2xx answer fails with
 * {@link PageUnavailable}.
 */
export const fetchPage = (
  url: string,
): Effect.Effect<Page, FetchError, PoliteClient.PoliteClient | CrawlerIdentity> =>
  Effect.gen(function* () {
    const client = yield* PoliteClient.PoliteClient;
    const identity = yield* CrawlerIdentity;
    const response = yield* client.get(url);
    if (response.status < 200 || response.status >= 300) {
      return yield* new PageUnavailable({ url, status: response.status });
    }
    return {
      url: response.request.url,
      mediaType: Option.match(Headers.get(response.headers, "content-type"), {
        onNone: () => "",
        onSome: (value) => Str.toLowerCase(Str.trim(value.split(";")[0] ?? "")),
      }),
      body: yield* response.text,
      directives: Directives.fromHeaders(response.headers, identity.token),
    };
  });

/** Whether a page is HTML by its media type. */
export const isHtml = (page: Page): boolean =>
  page.mediaType === "text/html" || page.mediaType === "application/xhtml+xml";

/** A parsed HTML page. */
export interface HtmlPage {
  readonly page: Page;
  readonly document: Html.HtmlDocument;
  /** The URL relative links resolve against: `<base href>`, else the page's URL. */
  readonly base: string;
  /** The header directives combined with every `<meta name="robots">` (or named for this crawler). */
  readonly directives: Directives.Directives;
}

/** Parses a page as HTML. The WHATWG parser accepts any markup, so this fails only on a limit. */
export const readHtml = (page: Page) =>
  Effect.gen(function* () {
    const identity = yield* CrawlerIdentity;
    const document = yield* Html.parseDocument(page.body);
    const root = document.documentElement;
    const base = Option.getOrElse(
      Option.flatMap(Arr.head(root.descendants("base")), (element) =>
        Option.flatMap(element.attribute("href"), (href) => Url.parse(href, page.url)),
      ),
      () => page.url,
    );
    const directives = Arr.reduce(root.descendants("meta"), page.directives, (all, meta) =>
      Option.match(Option.all([meta.attribute("name"), meta.attribute("content")]), {
        onNone: () => all,
        onSome: ([name, content]) =>
          Directives.combine(all, Directives.fromMeta(name, content, identity.token)),
      }),
    );
    return { page, document, base, directives } satisfies HtmlPage;
  });

/** `href` resolved against `base`, without its fragment, if it is an http(s) URL. */
export const resolveHref = (base: string, href: string): Option.Option<string> =>
  Option.flatMap(Url.parse(Str.trim(href), base), (resolved) => {
    const url = new URL(resolved);
    if (url.protocol !== "http:" && url.protocol !== "https:") return Option.none();
    url.hash = "";
    return Option.some(url.href);
  });

/** The resolved `href`s of the page's `name` elements (`link`, `a`) that `keep` accepts, in document order. */
export const hrefs = (
  html: HtmlPage,
  name: string,
  keep: (element: Html.HtmlElement) => boolean,
): ReadonlyArray<string> =>
  Arr.getSomes(
    Arr.map(Arr.filter(html.document.documentElement.descendants(name), keep), (element) =>
      Option.flatMap(element.attribute("href"), (href) => resolveHref(html.base, href)),
    ),
  );

/** Whether an attribute holding a space-separated token list (`rel`) has `token`. */
export const hasToken = (value: Option.Option<string>, token: string): boolean =>
  Option.match(value, {
    onNone: () => false,
    onSome: (tokens) => Str.toLowerCase(tokens).split(/\s+/).includes(token),
  });
