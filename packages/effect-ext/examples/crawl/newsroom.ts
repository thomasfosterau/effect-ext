/**
 * Press releases and updates from an organisation's newsroom: its feeds
 * first, then a small, bounded crawl of the newsroom's own pages for what
 * the feeds leave out. effect-ext has no crawl frontier yet, so this one is
 * built here from `Effect.forEach` and a `HashSet`, one depth at a time.
 */
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { PoliteClient } from "@thomasfosterau/effect-ext/Crawl";
import {
  type CrawlerIdentity,
  fetchPage,
  hasToken,
  type HtmlPage,
  isHtml,
  readHtml,
  resolveHref,
} from "./crawler.ts";
import { discoverFeeds } from "./feeds.ts";
import { extractMetadata, type PageMetadata } from "./metadata.ts";

/** One release or update. */
export interface Release {
  readonly url: string;
  readonly title: Option.Option<string>;
  readonly published: Option.Option<DateTime.Utc>;
  /** Where it was found: a feed entry, or a page the crawl read. */
  readonly source: "feed" | "page";
}

/** Crawl options. Every default keeps the crawl small. */
export interface NewsroomOptions {
  /** The most pages fetched by the crawl, feeds aside. Defaults to 30. */
  readonly maxPages?: number;
  /** Links followed from the newsroom page, at most. Defaults to 2. */
  readonly maxDepth?: number;
  /** Pages in flight at once. The polite client still sends one at a time per origin. Defaults to 2. */
  readonly concurrency?: number;
  /** Whether a page is a release. Defaults to {@link looksLikeRelease}. */
  readonly isRelease?: (metadata: PageMetadata) => boolean;
}

/** What a crawl found. */
export interface NewsroomReport {
  /** Newest first; undated ones last, in the order found. */
  readonly releases: ReadonlyArray<Release>;
  /** Pages the crawl fetched (feeds aside). */
  readonly pagesFetched: number;
  /** Pages it could not fetch or read, with why (`RobotsDisallowed`, `PageUnavailable`, …). */
  readonly skipped: ReadonlyArray<{ readonly url: string; readonly reason: string }>;
}

const ARTICLE_TYPES = HashSet.make(
  "Article",
  "NewsArticle",
  "BlogPosting",
  "Report",
  "AnalysisNewsArticle",
);

/** A page is a release when its JSON-LD calls it an article, or Open Graph does and gives a date. */
export const looksLikeRelease = (metadata: PageMetadata): boolean =>
  Arr.some(metadata.schemaTypes, (type) => HashSet.has(ARTICLE_TYPES, type)) ||
  (Option.contains(metadata.type, "article") && Option.isSome(metadata.published));

/** Files a newsroom links that are not pages to crawl. */
const NOT_A_PAGE = /\.(pdf|jpe?g|png|gif|webp|svg|mp[34]|zip|docx?|xlsx?|pptx?)$/i;

/** The newsroom's scope: its origin, under its path (`/newsroom` covers `/newsroom/…`). */
const scopeOf = (start: string) => {
  const url = new URL(start);
  const prefix = Str.endsWith("/")(url.pathname) ? url.pathname : `${url.pathname}/`;
  return (candidate: string) => {
    const other = new URL(candidate);
    return (
      other.origin === url.origin &&
      (other.pathname === url.pathname || Str.startsWith(prefix)(other.pathname)) &&
      !NOT_A_PAGE.test(other.pathname)
    );
  };
};

/** The page's links to follow: none on a `nofollow` page, and never a `rel="nofollow"` link. */
const linksOf = (html: HtmlPage): ReadonlyArray<string> =>
  html.directives.nofollow
    ? []
    : Arr.getSomes(
        Arr.map(
          Arr.filter(
            html.document.documentElement.descendants("a"),
            (a) => !hasToken(a.attribute("rel"), "nofollow"),
          ),
          (a) => Option.flatMap(a.attribute("href"), (href) => resolveHref(html.base, href)),
        ),
      );

const publishedOf = (metadata: PageMetadata) =>
  Option.map(Option.flatMap(metadata.published, DateTime.make), DateTime.toUtc);

const newestFirst = Order.flip(
  Order.mapInput(Order.Number, (release: Release) =>
    Option.match(release.published, {
      onNone: () => Number.NEGATIVE_INFINITY,
      onSome: DateTime.toEpochMillis,
    }),
  ),
);

type Requirements = PoliteClient.PoliteClient | CrawlerIdentity;

interface Visited {
  readonly release: Option.Option<Release>;
  readonly links: ReadonlyArray<string>;
}

interface Crawl {
  readonly frontier: ReadonlyArray<string>;
  readonly depth: number;
  readonly seen: HashSet.HashSet<string>;
  readonly releases: ReadonlyArray<Release>;
  readonly pagesFetched: number;
  readonly skipped: NewsroomReport["skipped"];
}

/**
 * Collects a newsroom's releases. The newsroom's feeds give the cheap,
 * structured part; the crawl then reads the newsroom page and the pages it
 * links under the same path, breadth first, up to `maxDepth` links away and
 * `maxPages` pages in all. A `noindex` page is read for its links but never
 * reported; a `nofollow` page is reported but its links aren't followed.
 * Run it again later and the polite client's HTTP cache revalidates each
 * page rather than downloading it again (keep the cache between runs with a
 * persistent `HttpCacheStore`).
 */
export const crawlNewsroom = (start: string, options: NewsroomOptions = {}) =>
  Effect.gen(function* () {
    const maxPages = options.maxPages ?? 30;
    const maxDepth = options.maxDepth ?? 2;
    const isRelease = options.isRelease ?? looksLikeRelease;
    const inScope = scopeOf(start);

    // A newsroom that cannot be fetched at all has no feeds either: that is
    // the crawl's first page to report, not a failure of the whole run.
    const feeds = yield* discoverFeeds(start).pipe(Effect.orElseSucceed(() => []));
    const fromFeeds = Arr.getSomes(
      Arr.flatMap(feeds, (feed) =>
        Arr.map(feed.entries, (entry) =>
          Option.map(entry.url, (url): Release => ({
            url,
            title: entry.title,
            published: entry.published,
            source: "feed",
          })),
        ),
      ),
    );

    const visit = (url: string) =>
      Effect.gen(function* () {
        const page = yield* fetchPage(url);
        if (!isHtml(page)) return { release: Option.none(), links: [] } satisfies Visited;
        const html = yield* readHtml(page);
        const metadata = extractMetadata(html);
        const release =
          url !== start && !html.directives.noindex && isRelease(metadata)
            ? Option.some<Release>({
                url: metadata.url,
                title: metadata.title,
                published: publishedOf(metadata),
                source: "page",
              })
            : Option.none();
        return { release, links: linksOf(html) } satisfies Visited;
      }).pipe(Effect.result);

    const step = (crawl: Crawl): Effect.Effect<Crawl, never, Requirements> =>
      Effect.gen(function* () {
        const batch = Arr.take(crawl.frontier, maxPages - crawl.pagesFetched);
        const results = yield* Effect.forEach(batch, visit, {
          concurrency: options.concurrency ?? 2,
        });
        const visited = Arr.zip(batch, results);
        const found = Arr.getSomes(
          Arr.map(visited, ([, result]) =>
            Option.flatMap(Result.getSuccess(result), (page) => page.release),
          ),
        );
        const skipped = Arr.getSomes(
          Arr.map(visited, ([url, result]) =>
            Option.map(Result.getFailure(result), (error) => ({ url, reason: error._tag })),
          ),
        );
        const links = Arr.dedupe(
          Arr.flatMap(visited, ([, result]) =>
            Option.match(Result.getSuccess(result), {
              onNone: () => [],
              onSome: (page) => page.links,
            }),
          ),
        );
        const next = Arr.filter(links, (link) => inScope(link) && !HashSet.has(crawl.seen, link));
        return {
          frontier: crawl.depth < maxDepth ? next : [],
          depth: crawl.depth + 1,
          seen: Arr.reduce(next, crawl.seen, (seen, link) => HashSet.add(seen, link)),
          releases: [...crawl.releases, ...found],
          pagesFetched: crawl.pagesFetched + batch.length,
          skipped: [...crawl.skipped, ...skipped],
        };
      });

    const run = (crawl: Crawl): Effect.Effect<Crawl, never, Requirements> =>
      Arr.isReadonlyArrayEmpty(crawl.frontier) || crawl.pagesFetched >= maxPages
        ? Effect.succeed(crawl)
        : Effect.flatMap(step(crawl), run);

    const done = yield* run({
      frontier: [start],
      depth: 0,
      seen: HashSet.make(start),
      releases: [],
      pagesFetched: 0,
      skipped: [],
    });

    // A release in a feed and on a page is reported once, from the feed (its
    // dates are the more reliable), filling in what the page knew.
    const pages = HashMap.fromIterable(Arr.map(done.releases, (release) => [release.url, release]));
    const merged = Arr.map(fromFeeds, (release) =>
      Option.match(HashMap.get(pages, release.url), {
        onNone: () => release,
        onSome: (page) => ({
          ...release,
          title: Option.orElse(release.title, () => page.title),
          published: Option.orElse(release.published, () => page.published),
        }),
      }),
    );
    const feedUrls = HashSet.fromIterable(Arr.map(fromFeeds, (release) => release.url));
    const pageOnly = Arr.filter(done.releases, (release) => !HashSet.has(feedUrls, release.url));
    return {
      releases: Arr.sort(
        Arr.dedupeWith([...merged, ...pageOnly], (a, b) => a.url === b.url),
        newestFirst,
      ),
      pagesFetched: done.pagesFetched,
      skipped: done.skipped,
    } satisfies NewsroomReport;
  });
