/**
 * The crawl's state and its output in D1 (migrations/0001_crawl.sql): the
 * newsrooms, the URLs each run has claimed, and the releases found. Claiming
 * a URL is one statement, so two isolates that find the same link enqueue it
 * once, and a run never claims more than its `max_pages`.
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { CrawlTask, D1DatabaseLike, D1StatementLike } from "./bindings.ts";

/** A D1 call failed. The queue message that needed it is retried. */
export class D1Failed extends Schema.TaggedError<D1Failed, { readonly brand: unique symbol }>()(
  "D1Failed",
  { operation: Schema.String, message: Schema.String },
) {}

/** A release as the crawl stores it: decoded from a `releases` row, and encoded to one. */
const ReleaseRow = Schema.Struct({
  url: Schema.String,
  newsroom: Schema.String,
  title: Schema.OptionFromNullOr(Schema.String),
  description: Schema.OptionFromNullOr(Schema.String),
  image: Schema.OptionFromNullOr(Schema.String),
  published: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
  schemaTypes: Schema.fromJsonString(Schema.Array(Schema.String)),
  source: Schema.Literals(["feed", "page"]),
}).pipe(Schema.encodeKeys({ published: "published_at", schemaTypes: "schema_types" }));
export type ReleaseRow = typeof ReleaseRow.Type;

/** A newsroom's settings for one run. */
export interface Newsroom {
  readonly url: string;
  readonly maxPages: number;
  readonly maxDepth: number;
}

/** What a page's read came to, for `pages.status`. */
type PageStatus = "fetched" | "skipped";

const RUN_STARTED = "(SELECT run_started_at FROM newsrooms WHERE url = ?2)";

const CLAIM = `
INSERT INTO pages (url, newsroom, depth, claimed_at, found_on)
SELECT ?1, ?2, ?3, ?4, ?5
WHERE (
  SELECT COUNT(*) FROM pages
  WHERE newsroom = ?2 AND claimed_at >= ${RUN_STARTED}
) < (SELECT max_pages FROM newsrooms WHERE url = ?2)
ON CONFLICT (url) DO UPDATE SET
  newsroom = excluded.newsroom, depth = excluded.depth, claimed_at = excluded.claimed_at,
  found_on = excluded.found_on, status = 'queued', reason = NULL, fetched_at = NULL
WHERE pages.claimed_at < (SELECT run_started_at FROM newsrooms WHERE url = excluded.newsroom)`;

/** What `found_on` claimed this run and has not read yet: what it must send. */
const PENDING = `
SELECT url, newsroom, depth FROM pages
WHERE found_on = ?1 AND newsroom = ?2 AND status = 'queued' AND claimed_at >= ${RUN_STARTED}
ORDER BY depth, url`;

/** A feed's value wins over the stored one; a page's only fills a gap. */
const merge = (column: string) =>
  `${column} = CASE WHEN excluded.source = 'feed'
    THEN COALESCE(excluded.${column}, releases.${column})
    ELSE COALESCE(releases.${column}, excluded.${column}) END`;

const SAVE_RELEASE = `
INSERT INTO releases
  (url, newsroom, title, description, image, published_at, schema_types, source, first_seen_at, updated_at)
VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)
ON CONFLICT (url) DO UPDATE SET
  ${Array.join(Array.map(["title", "description", "image", "published_at"], merge), ",\n  ")},
  schema_types = CASE WHEN excluded.source = 'page' THEN excluded.schema_types ELSE releases.schema_types END,
  source = CASE WHEN releases.source = 'feed' THEN 'feed' ELSE excluded.source END,
  updated_at = excluded.updated_at`;

/** The crawl's D1 operations. */
export class CrawlDb extends Context.Service<
  CrawlDb,
  {
    /** Starts a run: the newsroom's settings, and `run_started_at = now`. */
    readonly startRun: (newsroom: Newsroom, nowMillis: number) => Effect.Effect<void, D1Failed>;
    /** A newsroom's settings, if it is registered. */
    readonly newsroom: (url: string) => Effect.Effect<Option.Option<Newsroom>, D1Failed>;
    /** Every registered newsroom. */
    readonly newsrooms: Effect.Effect<ReadonlyArray<Newsroom>, D1Failed>;
    /**
     * Claims the links `foundOn` found (`""` for a newsroom page) for the
     * current run of `newsroom`, each URL once per run while the run's page
     * budget lasts, and returns every task `foundOn` has claimed this run
     * that is still unread. A retried message gets back the links it claimed
     * before it failed, so none is lost between D1 and the queue; the cost
     * is that a link can be sent twice, which the consumer tolerates.
     */
    readonly claim: (
      foundOn: string,
      newsroom: string,
      tasks: ReadonlyArray<CrawlTask>,
      nowMillis: number,
    ) => Effect.Effect<ReadonlyArray<CrawlTask>, D1Failed>;
    readonly recordPage: (
      url: string,
      status: PageStatus,
      reason: Option.Option<string>,
      nowMillis: number,
    ) => Effect.Effect<void, D1Failed>;
    /** Inserts or updates releases. What a feed says wins over what a page says; a page fills what the feed left out. */
    readonly saveReleases: (
      releases: ReadonlyArray<ReleaseRow>,
      nowMillis: number,
    ) => Effect.Effect<void, D1Failed>;
    /** A newsroom's releases, newest first, undated ones last. */
    readonly releases: (
      newsroom: string,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<ReleaseRow>, D1Failed>;
  }
>()("examples/crawl/CrawlDb") {}

const NewsroomRow = Schema.Struct({
  url: Schema.String,
  max_pages: Schema.Finite,
  max_depth: Schema.Finite,
});

const settings = (row: typeof NewsroomRow.Type): Newsroom => ({
  url: row.url,
  maxPages: row.max_pages,
  maxDepth: row.max_depth,
});

const TaskRow = Schema.Struct({
  url: Schema.String,
  newsroom: Schema.String,
  depth: Schema.Finite,
});

const encodeRelease = Schema.encodeUnknownEffect(ReleaseRow);

const failed = (operation: string) => (cause: unknown) =>
  new D1Failed({ operation, message: String(cause) });

const run = <A>(operation: string, transform: () => Promise<A>) =>
  Effect.tryPromise({ try: transform, catch: failed(operation) });

/** Rows, checked against what the query selects. */
const decode = <S extends Schema.Top>(operation: string, row: S, rows: ReadonlyArray<unknown>) =>
  Effect.mapError(Schema.decodeEffect(Schema.Array(row))(rows), failed(operation));

const query = <S extends Schema.Top>(
  operation: string,
  statement: D1StatementLike<unknown>,
  row: S,
) =>
  Effect.flatMap(
    run(operation, () => statement.all()),
    ({ results }) => decode(operation, row, results),
  );

/** {@link CrawlDb} over a D1 database. */
export const make = <Statement extends D1StatementLike<Statement>>(
  db: D1DatabaseLike<Statement>,
): CrawlDb["Service"] => {
  /** D1 runs a batch as one transaction; an empty one is refused. */
  const batch = (operation: string, statements: Array<Statement>) =>
    Array.isArrayNonEmpty(statements)
      ? run(operation, () => db.batch(statements))
      : Effect.succeed([]);

  return CrawlDb.of({
    startRun: (newsroom, nowMillis) =>
      Effect.asVoid(
        run("startRun", () =>
          db
            .prepare(
              `INSERT INTO newsrooms (url, max_pages, max_depth, run_started_at) VALUES (?1, ?2, ?3, ?4)
               ON CONFLICT (url) DO UPDATE SET max_pages = ?2, max_depth = ?3, run_started_at = ?4`,
            )
            .bind(newsroom.url, newsroom.maxPages, newsroom.maxDepth, nowMillis)
            .run(),
        ),
      ),
    newsroom: (url) =>
      Effect.map(
        query(
          "newsroom",
          db.prepare("SELECT url, max_pages, max_depth FROM newsrooms WHERE url = ?1").bind(url),
          NewsroomRow,
        ),
        (rows) => Option.map(Array.head(rows), settings),
      ),
    newsrooms: Effect.map(
      query(
        "newsrooms",
        db.prepare("SELECT url, max_pages, max_depth FROM newsrooms"),
        NewsroomRow,
      ),
      Array.map(settings),
    ),
    claim: (foundOn, newsroom, tasks, nowMillis) =>
      Effect.flatMap(
        batch("claim", [
          ...Array.map(tasks, (task) =>
            db.prepare(CLAIM).bind(task.url, newsroom, task.depth, nowMillis, foundOn),
          ),
          db.prepare(PENDING).bind(foundOn, newsroom),
        ]),
        (results) =>
          decode(
            "claim",
            TaskRow,
            Option.getOrElse(
              Option.flatMap(Array.last(results), (last) => Option.fromNullishOr(last.results)),
              () => [],
            ),
          ),
      ),
    recordPage: (url, status, reason, nowMillis) =>
      Effect.asVoid(
        run("recordPage", () =>
          db
            .prepare("UPDATE pages SET status = ?2, reason = ?3, fetched_at = ?4 WHERE url = ?1")
            .bind(url, status, Option.getOrNull(reason), nowMillis)
            .run(),
        ),
      ),
    saveReleases: (releases, nowMillis) =>
      Effect.flatMap(
        Effect.mapError(
          Effect.forEach(releases, (release) => encodeRelease(release), { concurrency: 1 }),
          failed("saveReleases"),
        ),
        (rows) =>
          Effect.asVoid(
            batch(
              "saveReleases",
              Array.map(rows, (row) =>
                db
                  .prepare(SAVE_RELEASE)
                  .bind(
                    row.url,
                    row.newsroom,
                    row.title,
                    row.description,
                    row.image,
                    row.published_at,
                    row.schema_types,
                    row.source,
                    nowMillis,
                  ),
              ),
            ),
          ),
      ),
    releases: (newsroom, limit) =>
      query(
        "releases",
        db
          .prepare(
            `SELECT url, newsroom, title, description, image, published_at, schema_types, source
             FROM releases WHERE newsroom = ?1
             ORDER BY published_at IS NULL, published_at DESC LIMIT ?2`,
          )
          .bind(newsroom, limit),
        ReleaseRow,
      ),
  });
};

/** {@link make} as a layer. */
export const layer = <Statement extends D1StatementLike<Statement>>(
  db: D1DatabaseLike<Statement>,
): Layer.Layer<CrawlDb> => Layer.succeed(CrawlDb, make(db));
