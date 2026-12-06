/**
 * The slices of the Workers bindings the crawler calls, typed structurally:
 * Cloudflare's own `R2Bucket`, `D1Database`, `Queue` and Durable Object
 * namespace satisfy them, and so do the in-memory doubles the tests use.
 */

/** An R2 object as `get` returns it. */
export interface R2ObjectLike {
  readonly arrayBuffer: () => Promise<ArrayBuffer>;
  readonly customMetadata?: Record<string, string>;
}

/** The R2 bucket that holds cached responses and robots.txt files. */
export interface R2BucketLike {
  readonly get: (key: string) => Promise<R2ObjectLike | null>;
  readonly put: (
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { readonly customMetadata?: Record<string, string> },
  ) => Promise<unknown>;
  readonly delete: (key: string) => Promise<void>;
}

/** A prepared D1 statement; `Self` is the binding's own statement type, which `batch` takes back. */
export interface D1StatementLike<Self> {
  readonly bind: (...values: ReadonlyArray<unknown>) => Self;
  readonly run: () => Promise<{ readonly meta: { readonly changes: number } }>;
  /** The rows, as D1 returns them: `decode` in d1.ts checks them. */
  readonly all: () => Promise<{ readonly results: Array<unknown> }>;
}

/** The D1 database the crawl state and the releases live in. */
export interface D1DatabaseLike<Statement extends D1StatementLike<Statement>> {
  readonly prepare: (sql: string) => Statement;
  /** Runs the statements in one transaction; each result has the rows a query returned. */
  readonly batch: (
    statements: Array<Statement>,
  ) => Promise<
    Array<{ readonly meta: { readonly changes: number }; readonly results?: Array<unknown> }>
  >;
}

/** The crawl queue's producer binding. */
export interface QueueLike<Body> {
  readonly sendBatch: (
    messages: Iterable<{ readonly body: Body; readonly delaySeconds?: number }>,
  ) => Promise<unknown>;
}

/** One delivered queue message. */
export interface QueueMessageLike {
  readonly body: unknown;
  /** Delivery attempts, from 1. */
  readonly attempts: number;
  readonly ack: () => void;
  readonly retry: (options?: { readonly delaySeconds?: number }) => void;
}

/** The synchronous key-value storage of a SQLite-backed Durable Object (`ctx.storage.kv`). */
export interface SyncKv {
  readonly get: (key: string) => unknown;
  readonly put: (key: string, value: unknown) => void;
}

/** What one origin's pacer answers over RPC (`OriginPacer` in `worker/index.ts`). */
export interface OriginPacerStub {
  readonly reserve: (intervalMillis: number, nowMillis: number) => Promise<number>;
  readonly defer: (notBeforeMillis: number) => Promise<void>;
  /** The origin's next free slot, without taking it. */
  readonly nextSlot: () => Promise<number>;
}

/** The `OriginPacer` Durable Object namespace: one object per origin, by name. */
export interface OriginPacerNamespace {
  readonly getByName: (origin: string) => OriginPacerStub;
}

/** The crawl queue's message: one URL to read for one newsroom. */
export interface CrawlTask {
  readonly url: string;
  readonly newsroom: string;
  /** Links followed from the newsroom page to reach it. */
  readonly depth: number;
}
