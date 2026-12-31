/**
 * Compares the `Scheduler`s `TaskScheduler.layer` and `effect/ui/html`'s
 * `HtmlScheduler.layer` provide (and Effect's default) on a CPU-bound fiber
 * in a real page: how long the work takes, and the longest stretch it keeps a
 * `setTimeout(0)` chain (a stand-in for input) waiting. Writes `bench/results/<browser>.json`; run
 * `vp test run --config vitest.bench.config.ts` from this package (`BROWSERS`
 * narrows the engines). Not a gate.
 */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import { HtmlScheduler } from "effect/ui/html";
import { commands, server } from "vite-plus/test/browser/context";
import { describe, expect } from "vite-plus/test";
import { TaskScheduler } from "../src/index.ts";

class WriteError extends Schema.TaggedError<WriteError, { readonly brand: unique symbol }>()(
  "WriteError",
  {
    cause: Schema.Unknown,
  },
) {}

const steps = 1_000_000;
const rounds = 15;

const work = Effect.forEach(
  Array.range(1, steps),
  (index) => Effect.sync(() => Math.sqrt(index) * Math.sin(index)),
  {
    concurrency: 1,
    discard: true,
  },
);

interface Probe {
  running: boolean;
  last: number;
  longest: number;
  ticks: number;
}

// A setTimeout(0) chain: the longest gap between its ticks is how long the
// page could not have handled an input event.
const probe = Effect.acquireRelease(
  Effect.sync(() => {
    const state: Probe = { running: true, last: performance.now(), longest: 0, ticks: 0 };
    const tick = () => {
      const now = performance.now();
      state.longest = Math.max(state.longest, now - state.last);
      state.last = now;
      state.ticks += 1;
      if (state.running) setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
    return state;
  }),
  (state) =>
    Effect.sync(() => {
      state.running = false;
    }),
);

const Sample = Schema.Struct({
  durationMs: Schema.Finite,
  longestGapMs: Schema.Finite,
  ticks: Schema.Finite,
});
type Sample = typeof Sample.Type;

const sample = (scheduler: Option.Option<Scheduler.Scheduler>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const state = yield* probe;
      const start = performance.now();
      yield* Option.match(scheduler, {
        onNone: () => work,
        onSome: (value) => Effect.provideService(work, Scheduler.Scheduler, value),
      });

      return {
        durationMs: performance.now() - start,
        longestGapMs: state.longest,
        ticks: state.ticks,
      };
    }),
  );

const median = (xs: ReadonlyArray<number>): number =>
  Option.getOrElse(
    Array.get(Array.sort(xs, Order.Number), Math.floor(xs.length / 2)),
    () => Number.NaN,
  );

// The layers' own schedulers, without a layer: `make` is what each `layer` provides.
const candidates = {
  default: Option.none(),
  TaskScheduler: Option.some(TaskScheduler.make()),
  "TaskScheduler (background)": Option.some(TaskScheduler.make({ priority: "background" })),
  HtmlScheduler: Option.some(HtmlScheduler.make()),
};

const Results = Schema.fromJsonString(
  Schema.Struct({
    browser: Schema.String,
    steps: Schema.Finite,
    rounds: Schema.Finite,
    results: Schema.Record(Schema.String, Sample),
  }),
);

describe("scheduler benchmark", () => {
  it.live(
    "runs",
    () =>
      Effect.gen(function* () {
        const entries = Record.toEntries(candidates);
        // Every round runs each candidate once, starting one further along, so
        // none always runs first (or last) after the JIT and the GC warm up.
        const runs = yield* Effect.forEach(
          Array.range(0, rounds),
          (round) =>
            Effect.forEach(
              Array.appendAll(
                Array.drop(entries, round % entries.length),
                Array.take(entries, round % entries.length),
              ),
              ([name, scheduler]) =>
                Effect.map(sample(scheduler), (state) => [name, state] as const),
              { concurrency: 1 },
            ),
          { concurrency: 1 },
        );
        // Round 0 is the warm-up.
        const byName = Array.groupBy(Array.flatten(Array.drop(runs, 1)), ([name]) => name);
        const results = Record.map(byName, (samples) => {
          const of = (transform: (s: Sample) => number) =>
            median(Array.map(samples, ([, state]) => transform(state)));
          return {
            durationMs: of((state) => state.durationMs),
            longestGapMs: of((state) => state.longestGapMs),
            ticks: of((state) => state.ticks),
          };
        });
        const json = yield* Schema.encodeEffect(Results)({
          browser: server.browser,
          steps,
          rounds,
          results,
        });
        yield* Effect.tryPromise({
          try: () => commands.writeFile(`bench/results/${server.browser}.json`, json),
          catch: (cause) => new WriteError({ cause }),
        });
        expect(Record.size(results)).toBe(Record.size(candidates));
      }),
    300_000,
  );
});
