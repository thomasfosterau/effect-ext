import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { handleRequest, Releases } from "../../src/cloudflare/api.ts";
import { handleBatch, handleMessage, Outcome } from "../../src/cloudflare/consumer.ts";
import { fetched, newsroomSite, web } from "../support.ts";
import { bindings, inWorker, message, rows, settle } from "./doubles.ts";

const NEWSROOM = "https://example.com/newsroom";

type Env = ReturnType<typeof bindings>;

/** Delivers whatever is on the queue, batch after batch, until it is empty; returns the URLs delivered. */
const drain = (
  env: Env,
): Effect.Effect<ReadonlyArray<string>, never, Effect.Services<ReturnType<typeof handleBatch>>> => {
  const batch = env.queue.sent.splice(0);
  if (!Array.isArrayNonEmpty(batch)) return Effect.succeed([]);
  const messages = Array.map(batch, (sent) => message(sent.body));
  return Effect.flatMap(handleBatch(Array.map(messages, (match) => match.delivered)), () => {
    expect(Array.every(messages, (match) => match.outcome.acked)).toBe(true);
    return Effect.map(drain(env), (rest) => [
      ...Array.map(batch, (sent) => sent.body.url),
      ...rest,
    ]);
  });
};

const post = (body: string) =>
  new Request("https://crawler.example/newsrooms", { method: "POST", body });

describe("the newsroom crawl on Queues and D1", () => {
  it.effect("crawls a registered newsroom through the queue into D1", () => {
    const env = bindings();
    const site = newsroomSite();
    return inWorker(
      env,
      site,
      Effect.gen(function* () {
        const registered = yield* handleRequest(post(`{"url": "${NEWSROOM}", "maxPages": 30}`));
        expect(registered.status).toBe(202);
        const delivered = yield* drain(env);

        expect(Array.dedupe(delivered)).toEqual(delivered);
        expect(Array.sort(delivered, String.Order)).toEqual(
          Array.map(
            [
              "",
              "/2024/ancient",
              "/2025/linked-from-noindex",
              "/2025/older",
              "/2026/annual-results",
              "/2026/new-office",
              "/2026/staff-only",
              "/archive",
              "/drafts/secret",
            ],
            (path) => `${NEWSROOM}${path}`,
          ),
        );

        const response = yield* handleRequest(
          new Request(`https://crawler.example/releases?newsroom=${encodeURIComponent(NEWSROOM)}`),
        );
        const { releases } = yield* Schema.decodeEffect(Releases)(
          yield* settle(() => response.text()),
        );
        expect(
          Array.map(releases, (release) => [
            release.url.replace(`${NEWSROOM}/`, ""),
            Option.getOrUndefined(release.title),
            Option.getOrUndefined(Option.map(release.published, DateTime.formatIsoDate)),
            release.source,
          ]),
        ).toEqual([
          ["2026/new-office", "New office", "2026-12-02", "page"],
          ["2026/annual-results", "Annual results", "2026-11-30", "feed"],
          ["2025/older", "Older", "2025-06-01", "page"],
          ["2025/linked-from-noindex", "Linked from noindex", "2025-01-01", "page"],
          ["2024/ancient", "Ancient", "2024-01-01", "page"],
          ["2026/quiet", "Quiet update", undefined, "feed"],
        ]);

        expect(yield* rows(env, "SELECT url, reason FROM pages WHERE status = 'skipped'")).toEqual([
          { url: `${NEWSROOM}/drafts/secret`, reason: "RobotsDisallowed" },
        ]);
        expect(fetched(site)).not.toContain(`${NEWSROOM}/drafts/secret`);
        expect(fetched(site)).not.toContain("https://example.com/careers");
      }),
    );
  });

  it.effect("stops a run at its page budget", () => {
    const env = bindings();
    return inWorker(
      env,
      newsroomSite(),
      Effect.gen(function* () {
        yield* handleRequest(post(`{"url": "${NEWSROOM}", "maxPages": 3}`));
        const delivered = yield* drain(env);
        expect(delivered).toHaveLength(3);
      }),
    );
  });

  it.effect("sends a task back, delayed, when its origin's next slot is far off", () => {
    const env = bindings();
    return inWorker(
      env,
      newsroomSite(),
      Effect.gen(function* () {
        yield* handleRequest(post(`{"url": "${NEWSROOM}"}`));
        const [task] = env.queue.sent.splice(0);
        yield* settle(() => env.pacers.binding.getByName("https://example.com").defer(45_000));
        const outcome = yield* handleMessage(message(task?.body).delivered);
        expect(outcome).toEqual(Outcome.Ack({ reason: "deferred" }));
        expect(env.queue.sent).toEqual([{ body: task?.body, delaySeconds: 45 }]);
      }),
    );
  });

  it.effect("retries a server error with backoff, and drops what is not a task", () => {
    const env = bindings();
    const site = web({ [NEWSROOM]: { status: 503 } });
    return inWorker(
      env,
      site,
      Effect.gen(function* () {
        yield* handleRequest(post(`{"url": "${NEWSROOM}"}`));
        const [task] = env.queue.sent.splice(0);
        expect(yield* handleMessage(message(task?.body, 2).delivered)).toEqual(
          Outcome.Retry({ delaySeconds: 60 }),
        );
        expect(yield* rows(env, "SELECT status FROM pages")).toEqual([{ status: "queued" }]);
        expect(yield* handleMessage(message({ url: "not a url" }).delivered)).toEqual(
          Outcome.Ack({ reason: "dropped" }),
        );
      }),
    );
  });

  it.effect("refuses a newsroom that is not an http(s) URL", () => {
    const env = bindings();
    return inWorker(
      env,
      web({}),
      Effect.gen(function* () {
        const response = yield* handleRequest(post(`{"url": "ftp://example.com/news"}`));
        expect(response.status).toBe(400);
        expect(env.queue.sent).toEqual([]);
      }),
    );
  });
});
