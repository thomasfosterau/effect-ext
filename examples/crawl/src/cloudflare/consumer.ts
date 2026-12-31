/**
 * The newsroom crawl as queue work. Each message is one URL of one
 * newsroom's run: read it through the polite client, store the releases in
 * D1, claim its links in D1 and send them to the queue. The in-process
 * frontier of `../newsroom.ts` becomes D1 and the queue, so any number of
 * isolates share one crawl.
 */
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { PoliteClient } from "@thomasfosterau/effect-ext/Crawl";
import { type CrawlerIdentity, fetchPage, isHtml, PageUnavailable, readHtml } from "../crawler.ts";
import { discoverFeeds } from "../feeds.ts";
import { extractMetadata } from "../metadata.ts";
import { linksOf, looksLikeRelease, newsroomScope, publishedOf } from "../newsroom.ts";
import type { CrawlTask, QueueMessageLike } from "./bindings.ts";
import { CrawlDb, type D1Failed, type Newsroom, type ReleaseRow } from "./d1.ts";
import { type OriginPacers, waitBeyond } from "./pacing.ts";
import { Frontier } from "./queue.ts";

/** A queue message's body, checked: anything else on the queue is dropped. */
const Task = Schema.Struct({
  url: Schema.String,
  newsroom: Schema.String,
  depth: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

/** What to do with a message once its task has run. */
export type Outcome = Data.TaggedEnum<{
  /** Done with: read, skipped for good, sent back for later, or not a task at all. */
  Ack: { readonly reason: "read" | "skipped" | "deferred" | "dropped" };
  Retry: { readonly delaySeconds: number };
}>;
export const Outcome = Data.taggedEnum<Outcome>();

const ack = (reason: Extract<Outcome, { _tag: "Ack" }>["reason"]): Outcome =>
  Outcome.Ack({ reason });
const retry = (attempts: number): Outcome =>
  Outcome.Retry({ delaySeconds: backoffSeconds(attempts) });

/** Settings for a consumer. */
export interface ConsumerOptions {
  /**
   * How long a task may wait for its origin's next slot inside the
   * consumer. Past this, the task goes back on the queue, delayed until the
   * slot, and the isolate moves on. Defaults to 20 seconds.
   */
  readonly patienceMillis?: number;
  /** Messages of one batch handled at once. Defaults to 6, Workers' limit on open connections. */
  readonly concurrency?: number;
}

/**
 * Failures worth another try: the network, a server error, D1 or the queue.
 * Everything else (robots.txt, a 404, an unsafe or oversized URL) would
 * fail the same way again, so it is recorded and the message acknowledged.
 */
const TRANSIENT = HashSet.make("RequestTimedOut", "HttpClientError", "D1Failed", "QueueFailed");

const isTransient = (error: Effect.Error<ReturnType<typeof crawlPage>>): boolean =>
  HashSet.has(TRANSIENT, error._tag) ||
  (Schema.is(PageUnavailable)(error) && (error.status === 429 || error.status >= 500));

/** Backoff for a retried message: 30 s, 1 min, 2 min, … capped at an hour. */
const backoffSeconds = (attempts: number): number =>
  Math.min(3600, 30 * 2 ** Math.max(0, attempts - 1));

type Requirements = PoliteClient.PoliteClient | CrawlerIdentity | CrawlDb | Frontier;

/** The page's own release, if it is one, and its links. */
const readPage = (task: CrawlTask) =>
  Effect.gen(function* () {
    const page = yield* fetchPage(task.url);
    if (!isHtml(page)) return { releases: [], links: [] };
    const html = yield* readHtml(page);

    const metadata = extractMetadata(html);
    const release: ReleaseRow = {
      url: metadata.url,
      newsroom: task.newsroom,
      title: metadata.title,
      description: metadata.description,
      image: metadata.image,
      published: publishedOf(metadata),
      schemaTypes: metadata.schemaTypes,
      source: "page",
    };
    const isRelease = task.depth > 0 && !html.directives.noindex && looksLikeRelease(metadata);
    return { releases: isRelease ? [release] : [], links: linksOf(html) };
  });

/**
 * The newsroom's feed entries. Read with the newsroom page, so once a run;
 * the page's second fetch is a fresh hit in the HTTP cache, or a `304`.
 */
const feedReleases = (newsroom: string) =>
  Effect.map(
    discoverFeeds(newsroom).pipe(Effect.orElseSucceed(() => [])),
    (feeds): ReadonlyArray<ReleaseRow> =>
      Array.flatMap(feeds, (feed) =>
        Array.getSomes(
          Array.map(feed.entries, (entry) =>
            Option.map(entry.url, (url) => ({
              url,
              newsroom,
              title: entry.title,
              description: Option.none(),
              image: Option.none(),
              published: entry.published,
              schemaTypes: [],
              source: "feed" as const,
            })),
          ),
        ),
      ),
  );

/** Reads one page and stores what it found. */
const crawlPage = (task: CrawlTask, newsroom: Newsroom, nowMillis: number) =>
  Effect.gen(function* () {
    const db = yield* CrawlDb;
    const frontier = yield* Frontier;
    const read = yield* readPage(task);
    const feeds = task.depth === 0 ? yield* feedReleases(newsroom.url) : [];
    yield* db.saveReleases([...feeds, ...read.releases], nowMillis);

    const inScope = newsroomScope(newsroom.url);
    const links =
      task.depth < newsroom.maxDepth ? Array.dedupe(Array.filter(read.links, inScope)) : [];
    const pending = yield* db.claim(
      task.url,
      newsroom.url,
      Array.map(links, (url) => ({ url, newsroom: newsroom.url, depth: task.depth + 1 })),
      nowMillis,
    );
    yield* frontier.send(pending);
    yield* db.recordPage(task.url, "fetched", Option.none(), nowMillis);
  });

/**
 * Handles one message: its outcome, never a failure. A permanent refusal is
 * recorded on the page and acknowledged; a transient failure (or a defect)
 * is retried with backoff, and lands in the dead-letter queue once the
 * queue's `max_retries` is spent.
 */
export const handleMessage = (
  message: QueueMessageLike,
  options: ConsumerOptions = {},
): Effect.Effect<Outcome, never, Requirements | OriginPacers> =>
  Effect.gen(function* () {
    const decoded = Option.filter(Schema.decodeUnknownOption(Task)(message.body), (task) =>
      URL.canParse(task.url),
    );
    if (Option.isNone(decoded)) {
      yield* Effect.logWarning("Dropped a message that is not a crawl task", message.body);
      return ack("dropped");
    }
    const task = decoded.value;
    const db = yield* CrawlDb;
    const now = yield* Clock.currentTimeMillis;
    const newsroom = yield* db.newsroom(task.newsroom);
    if (Option.isNone(newsroom)) return ack("dropped");

    const wait = yield* waitBeyond(new URL(task.url).origin, now, options.patienceMillis ?? 20_000);
    if (Option.isSome(wait)) {
      // Sent again rather than retried, so waiting on a slow origin does not
      // count against the message's retries.
      yield* (yield* Frontier).send([task], wait.value / 1000);
      return ack("deferred");
    }

    return yield* crawlPage(task, newsroom.value, now).pipe(
      Effect.as(ack("read")),
      Effect.catch((error): Effect.Effect<Outcome, D1Failed> =>
        isTransient(error)
          ? Effect.succeed(retry(message.attempts))
          : Effect.as(
              db.recordPage(task.url, "skipped", Option.some(error._tag), now),
              ack("skipped"),
            ),
      ),
    );
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.as(Effect.logError("Crawl task failed", cause), retry(message.attempts)),
    ),
  );

/** Handles a batch from the crawl queue, acknowledging or retrying each message. */
export const handleBatch = (
  messages: ReadonlyArray<QueueMessageLike>,
  options: ConsumerOptions = {},
): Effect.Effect<void, never, Requirements | OriginPacers> =>
  Effect.forEach(
    messages,
    (message) =>
      Effect.map(handleMessage(message, options), (outcome) =>
        Outcome.$match(outcome, {
          Ack: () => message.ack(),
          Retry: ({ delaySeconds }) => message.retry({ delaySeconds }),
        }),
      ),
    { concurrency: options.concurrency ?? 6, discard: true },
  );

/**
 * Starts a run of a newsroom: registers (or updates) it, then claims and
 * sends its page. Earlier runs' pages may be claimed again from here on.
 */
export const startRun = (newsroom: Newsroom) =>
  Effect.gen(function* () {
    const db = yield* CrawlDb;
    const now = yield* Clock.currentTimeMillis;
    yield* db.startRun(newsroom, now);
    const pending = yield* db.claim(
      "",
      newsroom.url,
      [{ url: newsroom.url, newsroom: newsroom.url, depth: 0 }],
      now,
    );
    yield* (yield* Frontier).send(pending);
  });

/** Starts a new run of every registered newsroom: the cron trigger's job. */
export const startAllRuns = Effect.fn("startAllRuns")(function* () {
  const db = yield* CrawlDb;
  yield* Effect.forEach(yield* db.newsrooms, startRun, { concurrency: 1, discard: true });
});
