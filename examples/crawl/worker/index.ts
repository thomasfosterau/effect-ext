/**
 * The Worker: the newsroom crawl on Cloudflare. Queue messages are crawl
 * tasks, R2 holds the HTTP and robots.txt caches, one `OriginPacer` Durable
 * Object per origin paces every isolate's requests, and D1 holds the crawl
 * state and the releases. wrangler.jsonc binds them.
 */
import { DurableObject } from "cloudflare:workers";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { Identity } from "@thomasfosterau/effect-ext/Crawl";
import { layerWithStores } from "../src/crawler.ts";
import { handleRequest } from "../src/cloudflare/api.ts";
import type { CrawlTask } from "../src/cloudflare/bindings.ts";
import { handleBatch, startAllRuns } from "../src/cloudflare/consumer.ts";
import * as D1 from "../src/cloudflare/d1.ts";
import * as Pacing from "../src/cloudflare/pacing.ts";
import * as Queue from "../src/cloudflare/queue.ts";
import * as R2 from "../src/cloudflare/r2.ts";

export interface Env {
  readonly CRAWL_QUEUE: Queue<CrawlTask>;
  readonly CACHE: R2Bucket;
  readonly DB: D1Database;
  readonly PACER: DurableObjectNamespace<OriginPacer>;
  /** The robots.txt product token (`ExampleBot`). */
  readonly CRAWLER_TOKEN: string;
  /** The `User-Agent`, naming a contact URL (`ExampleBot/1.0 (+https://example.com/bot)`). */
  readonly CRAWLER_USER_AGENT: string;
  /** An operator mailbox, sent as `From`. Optional. */
  readonly CRAWLER_FROM?: string;
}

/**
 * One origin's request schedule. Workers address it by origin
 * (`env.PACER.getByName(origin)`), and it handles one call at a time, so
 * reserving a slot is atomic across every isolate.
 */
export class OriginPacer extends DurableObject<Env> {
  readonly #schedule = Pacing.originSchedule(this.ctx.storage.kv);

  reserve(intervalMillis: number, nowMillis: number): Promise<number> {
    return this.#schedule.reserve(intervalMillis, nowMillis);
  }

  defer(notBeforeMillis: number): Promise<void> {
    return this.#schedule.defer(notBeforeMillis);
  }

  nextSlot(): Promise<number> {
    return this.#schedule.nextSlot();
  }
}

/** Everything the crawl needs, from the bindings. */
const layerOf = (env: Env) => {
  const crawler = Layer.unwrap(
    Effect.map(
      Identity.fromConfig().pipe(
        Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(env)),
      ),
      (identity) => layerWithStores({ identity, robotsCache: R2.robotsCache(env.CACHE) }),
    ),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(FetchHttpClient.layer, Pacing.layer(env.PACER), R2.layer(env.CACHE)),
    ),
  );
  return Layer.mergeAll(
    crawler,
    D1.layer(env.DB),
    Queue.layer(env.CRAWL_QUEUE),
    Layer.succeed(Pacing.OriginPacers, env.PACER),
  );
};

/** Runs a program against the bindings. A failure here (a bad identity) throws, so the queue retries the batch. */
const run = <A, E>(
  env: Env,
  program: Effect.Effect<A, E, Layer.Success<ReturnType<typeof layerOf>>>,
) => Effect.runPromise(Effect.provide(program, layerOf(env)));

export default {
  fetch: (request, env) => run(env, handleRequest(request)),
  queue: (batch, env) => run(env, handleBatch(batch.messages)),
  scheduled: (_controller, env, ctx) => ctx.waitUntil(run(env, startAllRuns())),
} satisfies ExportedHandler<Env, CrawlTask>;
