/**
 * In-memory stand-ins for the Workers bindings, shaped as `bindings.ts`
 * types them: R2 as a map, D1 as `node:sqlite` with the real migration, a
 * queue that keeps what it was sent, and `OriginPacer`'s logic over a map.
 */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as HttpClient from "effect/http/HttpClient";
import type {
  CrawlTask,
  D1DatabaseLike,
  D1StatementLike,
  OriginPacerNamespace,
  OriginPacerStub,
  QueueLike,
  QueueMessageLike,
  R2BucketLike,
} from "../../src/cloudflare/bindings.ts";
import * as D1 from "../../src/cloudflare/d1.ts";
import * as Pacing from "../../src/cloudflare/pacing.ts";
import * as Queue from "../../src/cloudflare/queue.ts";
import * as R2 from "../../src/cloudflare/r2.ts";
import { layerWithStores } from "../../src/crawler.ts";
import { advancing, identity, type web } from "../support.ts";
import migration from "../../migrations/0001_crawl.sql?raw";

/** Resolves a binding call in a test, failing the test if it rejects. */
export const settle = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => String(cause) });

/** A bucket whose reads fail, as R2 does in an outage. */
export const failingBucket = (): R2BucketLike => ({
  ...bucket().binding,
  get: () => Promise.reject(new Error("R2 is unavailable")),
});

export const bucket = () => {
  const objects = new Map<string, { bytes: Uint8Array; customMetadata: Record<string, string> }>();
  const binding: R2BucketLike = {
    get: (key) => {
      const object = objects.get(key);
      return Promise.resolve(
        object === undefined
          ? null
          : {
              arrayBuffer: () => Promise.resolve(object.bytes.slice().buffer),
              customMetadata: object.customMetadata,
            },
      );
    },
    put: (key, value, options) => {
      const bytes = Predicate.isString(value)
        ? new TextEncoder().encode(value)
        : new Uint8Array(value instanceof Uint8Array ? value : new Uint8Array(value));
      objects.set(key, { bytes, customMetadata: { ...options?.customMetadata } });
      return Promise.resolve();
    },
    delete: (key) => {
      objects.delete(key);
      return Promise.resolve();
    },
  };
  return { binding, objects };
};

interface Statement extends D1StatementLike<Statement> {
  readonly sql: string;
  readonly values: ReadonlyArray<SQLInputValue>;
}

/** D1 over an in-memory SQLite database with the crawl's migration applied. */
export const database = () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  const execute = (statement: Statement) => {
    const prepared = sqlite.prepare(statement.sql);
    return /^\s*SELECT/i.test(statement.sql)
      ? { meta: { changes: 0 }, results: prepared.all(...statement.values) }
      : { meta: { changes: Number(prepared.run(...statement.values).changes) }, results: [] };
  };
  const prepare = (sql: string, values: ReadonlyArray<SQLInputValue> = []): Statement => ({
    sql,
    values,
    bind: (...bound) => prepare(sql, bound as ReadonlyArray<SQLInputValue>),
    run: () => Promise.resolve(execute(prepare(sql, values))),
    all: () => Promise.resolve({ results: execute(prepare(sql, values)).results }),
  });
  const binding: D1DatabaseLike<Statement> = {
    prepare,
    batch: (statements) => {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map(execute);
        sqlite.exec("COMMIT");
        return Promise.resolve(results);
      } catch (error) {
        sqlite.exec("ROLLBACK");
        return Promise.reject(error);
      }
    },
  };
  return { binding, sqlite };
};

/** A queue that keeps what it was sent, for a test to deliver. */
const queue = () => {
  const sent: Array<{ readonly body: CrawlTask; readonly delaySeconds?: number }> = [];
  const binding: QueueLike<CrawlTask> = {
    sendBatch: (messages) => {
      sent.push(...messages);
      return Promise.resolve();
    },
  };
  return { binding, sent };
};

/** One delivered message, recording what the consumer did with it. */
export const message = (body: unknown, attempts = 1) => {
  const outcome: { acked: boolean; retried: Array<number | undefined> } = {
    acked: false,
    retried: [],
  };
  const delivered: QueueMessageLike = {
    body,
    attempts,
    ack: () => {
      outcome.acked = true;
    },
    retry: (options) => {
      outcome.retried.push(options?.delaySeconds);
    },
  };
  return { delivered, outcome };
};

/** The `OriginPacer` namespace: `originSchedule` per origin, over a map each. */
export const pacers = () => {
  const objects = new Map<string, OriginPacerStub>();
  const binding: OriginPacerNamespace = {
    getByName: (origin) => {
      const existing = objects.get(origin);
      if (existing !== undefined) return existing;
      const storage = new Map<string, unknown>();
      const created = Pacing.originSchedule({
        get: (key) => storage.get(key),
        put: (key, value) => {
          storage.set(key, value);
        },
      });
      objects.set(origin, created);
      return created;
    },
  };
  return { binding };
};

/** Every binding the Worker has, in memory. */
export const bindings = () => ({
  cache: bucket(),
  db: database(),
  queue: queue(),
  pacers: pacers(),
});

/** The Worker's layer (as `worker/index.ts` builds it) over the doubles and a stub web. */
const workerLayer = (env: ReturnType<typeof bindings>, site: ReturnType<typeof web>) =>
  Layer.mergeAll(
    layerWithStores({ identity, robotsCache: R2.robotsCache(env.cache.binding) }).pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(HttpClient.HttpClient, site.client),
          Pacing.layer(env.pacers.binding),
          R2.layer(env.cache.binding),
        ),
      ),
    ),
    D1.layer(env.db.binding),
    Queue.layer(env.queue.binding),
    Layer.succeed(Pacing.OriginPacers, env.pacers.binding),
  );

/** Rows of a query on the test database. */
export const rows = (env: ReturnType<typeof bindings>, sql: string) =>
  Effect.sync(() => env.db.sqlite.prepare(sql).all());

/** Runs a test program in the Worker's layer over the doubles, moving the test clock. */
export const inWorker = <A, E, R>(
  env: ReturnType<typeof bindings>,
  site: ReturnType<typeof web>,
  effect: Effect.Effect<A, E, R>,
) => advancing(Effect.provide(effect, workerLayer(env, site)));
