/**
 * The crawl queue's producer side. The queue carries the frontier between
 * isolates; D1 decides what goes on it (`CrawlDb.claim`), so a URL is sent
 * once per run however many pages link it.
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { CrawlTask, QueueLike } from "./bindings.ts";

/** Sending to the queue failed. The message whose links they were is retried. */
export class QueueFailed extends Schema.TaggedError<
  QueueFailed,
  { readonly brand: unique symbol }
>()("QueueFailed", { message: Schema.String }) {}

/** Queues accept at most 100 messages in one `sendBatch`. */
const BATCH = 100;

/** Queues delay a message by at most a day. */
export const MAX_DELAY_SECONDS = 24 * 60 * 60;

/** The crawl queue. */
export class Frontier extends Context.Service<
  Frontier,
  {
    /** Sends tasks, each delivered no sooner than `delaySeconds` from now (default 0). */
    readonly send: (
      tasks: ReadonlyArray<CrawlTask>,
      delaySeconds?: number,
    ) => Effect.Effect<void, QueueFailed>;
  }
>()("examples/crawl/Frontier") {}

/** {@link Frontier} over a queue's producer binding. */
export const make = (queue: QueueLike<CrawlTask>): Frontier["Service"] =>
  Frontier.of({
    send: (tasks, delaySeconds = 0) => {
      const delay = Math.min(MAX_DELAY_SECONDS, Math.max(0, Math.ceil(delaySeconds)));
      return Effect.forEach(
        Array.chunksOf(tasks, BATCH),
        (chunk) =>
          Effect.tryPromise({
            try: () => queue.sendBatch(Array.map(chunk, (body) => ({ body, delaySeconds: delay }))),
            catch: (cause) => new QueueFailed({ message: String(cause) }),
          }),
        { concurrency: 1, discard: true },
      );
    },
  });

/** {@link make} as a layer. */
export const layer = (queue: QueueLike<CrawlTask>): Layer.Layer<Frontier> =>
  Layer.succeed(Frontier, make(queue));
