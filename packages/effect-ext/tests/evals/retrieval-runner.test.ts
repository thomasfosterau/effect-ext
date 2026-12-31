/**
 * Unit tests for `Runner.runRetrievalSuite` and `Result.aggregate` — and
 * the demonstration that a deterministic offline mode is real: every
 * assertion below drives the **whole** runner with no database, no gateway
 * and no credential, through the same `RetrievalPort` seam a credentialed
 * invocation uses.
 *
 * The stand-in port is deterministic by construction (a fixed map from
 * query to ordering), which is why a spec over ranking is not flaky. The
 * cases are gardeneria's `packages/evaluation` `runner.test.ts`, the
 * behavioural spec this runner entry was ported from.
 *
 * @module tests/retrieval-runner
 */

import { describe, expect, it } from "@effect/vitest";
import { describeLayerPerTest } from "./helpers/layerPerTest.ts";
import * as Array from "effect/Array";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as Option from "effect/Option";
import { Cache, Dataset, Result, Runner, Threshold, Usage } from "../../src/evals/index.ts";

const goldens: ReadonlyArray<Runner.RetrievalGolden> = [
  { name: "exact", query: "monstera deliciosa", relevant: { "taxon:monstera-deliciosa": 3 } },
  {
    name: "genus",
    query: "monstera",
    relevant: { "taxon:monstera": 3, "taxon:monstera-x": 1 },
  },
];
const dataset = Dataset.fromArray("fixture", goldens);

/**
 * A port over a fixed query → ordering map. A query it does not know fails,
 * which is how the failure paths below are staged.
 */
const stubPort = (
  orderings: Record<string, ReadonlyArray<string>>,
  id = "stub@none",
): Runner.RetrievalPort<string> => ({
  id,
  retrieve: (query) => {
    const ranked = orderings[query];
    return ranked === undefined
      ? Effect.fail(`no stubbed ordering for "${query}"`)
      : Effect.succeed(ranked);
  },
});

const ideal = stubPort({
  "monstera deliciosa": ["taxon:monstera-deliciosa"],
  monstera: ["taxon:monstera", "taxon:monstera-x"],
});

const run = (
  suite: Partial<Runner.RetrievalSuite<never, never, string>> = {},
  options: Runner.RunnerOptions = {},
) =>
  Runner.runRetrievalSuite(
    { name: "fixture", dataset, port: ideal, k: 3, ...suite },
    { bypassCache: true, ...options },
  );

describeLayerPerTest(Cache.layerMemory)("Runner.runRetrievalSuite", (test) => {
  test.effect("scores a perfect run 1 on every metric it computes", () =>
    Effect.gen(function* () {
      const result = yield* run();
      expect(result.passed).toBe(true);
      expect(result.aggregate.metrics["ndcg@3"]).toEqual({ mean: 1, cases: 2 });
      expect(result.aggregate.metrics["recall@3"]).toEqual({ mean: 1, cases: 2 });
      expect(result.aggregate.metrics["mrr@3"]).toEqual({ mean: 1, cases: 2 });
      expect(result.aggregate).toMatchObject({
        totalCases: 2,
        successfulCases: 2,
        failedCases: 0,
      });
      expect(result.suite).toBe("fixture");
    }),
  );

  test.effect(
    "records one result per case, in the dataset's declared order, with the golden as-is",
    () =>
      Effect.gen(function* () {
        const result = yield* run();
        expect(result.cases.map((caseResult) => caseResult.golden.name)).toEqual([
          "exact",
          "genus",
        ]);
        expect(result.cases[1]?.golden).toBe(goldens[1]);
      }),
  );

  test.effect("names every metric by its cutoff and scores only the metrics it was given", () =>
    Effect.gen(function* () {
      const result = yield* run({ k: 10, metrics: { metrics: ["recall", "ndcg"] } });
      expect(result.cases[0]?.metrics.map((metric) => metric.metric)).toEqual([
        "recall@10",
        "ndcg@10",
      ]);
      expect(Array.sort(Record.keys(result.aggregate.metrics), Order.String)).toEqual([
        "ndcg@10",
        "recall@10",
      ]);
    }),
  );

  test.effect("passes the page size to the port and truncates a port that over-returns", () =>
    Effect.gen(function* () {
      const limits: number[] = [];
      const overReturning: Runner.RetrievalPort<string> = {
        id: "over@none",
        retrieve: (query, options) => {
          limits.push(options.limit);
          return ideal
            .retrieve(query, options)
            .pipe(Effect.map((ranked) => [...ranked, "x", "y", "z"]));
        },
      };
      const result = yield* run({ port: overReturning, k: 1 });
      expect(limits).toEqual([1, 1]);
      // precision@1 over the truncated page: 1 of 1, not 1 of 4.
      expect(result.aggregate.metrics["precision@1"]).toEqual({ mean: 1, cases: 2 });
      // The second case's page holds only "taxon:monstera" — recall 0.5.
      expect(
        Option.flatMap(
          Option.fromUndefinedOr(
            result.cases[1]?.metrics.find((metric) => metric.metric === "recall@1"),
          ),
          (metric) => Option.map(metric.summary, (spread) => spread.mean),
        ),
      ).toStrictEqual(Option.some(0.5));
    }),
  );

  test.effect("hands the port the whole golden, so per-case narrowing reaches it", () =>
    Effect.gen(function* () {
      interface NarrowedGolden extends Runner.RetrievalGolden {
        readonly locale?: string;
      }
      // Two cases share a query and differ only in locale: keying off the
      // query string could not tell them apart.
      const narrowed: ReadonlyArray<NarrowedGolden> = [
        { name: "en", query: "monstera", relevant: { "taxon:monstera": 3 } },
        {
          name: "es",
          query: "monstera",
          relevant: { "taxon:costilla-de-adan": 3 },
          locale: "es",
        },
      ];
      const seen: Array<Option.Option<string>> = [];
      const port: Runner.RetrievalPort<never, never, NarrowedGolden> = {
        id: "locale@none",
        retrieve: (_query, { golden }) => {
          seen.push(Option.fromUndefinedOr(golden.locale));
          return Effect.succeed(
            golden.locale === "es" ? ["taxon:costilla-de-adan"] : ["taxon:monstera"],
          );
        },
      };
      const result = yield* Runner.runRetrievalSuite({
        name: "narrowed",
        dataset: Dataset.fromArray("narrowed", narrowed),
        port,
        k: 3,
      });
      expect(seen).toEqual([Option.none(), Option.some("es")]);
      expect(result.cases.map((caseResult) => caseResult.golden.locale)).toEqual([undefined, "es"]);
      // Cached on the whole golden, so the "es" case did not reuse the "en" page.
      expect(result.cases.map((caseResult) => caseResult.taskOutputs[0]?.output)).toEqual([
        ["taxon:monstera"],
        ["taxon:costilla-de-adan"],
      ]);
      expect(result.aggregate.metrics["ndcg@3"]).toEqual({ mean: 1, cases: 2 });
    }),
  );

  test.effect("keeps each case's ranked page, truncated to k, and its retrieval duration", () =>
    Effect.gen(function* () {
      const result = yield* run({
        port: stubPort({
          "monstera deliciosa": ["taxon:monstera-deliciosa", "a", "b", "c"],
          monstera: ["taxon:monstera"],
        }),
        k: 2,
      });
      expect(result.cases.map((caseResult) => caseResult.taskOutputs)).toEqual([
        [
          {
            trial: 1,
            output: ["taxon:monstera-deliciosa", "a"],
            durationMillis: expect.any(Number),
            cached: false,
          },
        ],
        [
          {
            trial: 1,
            output: ["taxon:monstera"],
            durationMillis: expect.any(Number),
            cached: false,
          },
        ],
      ]);
    }),
  );

  test.effect("marks a page served from the cache as cached, with no duration", () =>
    Effect.gen(function* () {
      const result = yield* Effect.gen(function* () {
        const suite = { name: "fixture", dataset, port: ideal, k: 3 };
        yield* Runner.runRetrievalSuite(suite);
        return yield* Runner.runRetrievalSuite(suite);
      });
      expect(result.cases[0]?.taskOutputs).toEqual([
        { trial: 1, output: ["taxon:monstera-deliciosa"], durationMillis: 0, cached: true },
      ]);
    }),
  );

  test.effect("keeps no page for a failed query", () =>
    Effect.gen(function* () {
      const result = yield* run({ port: stubPort({ monstera: ["taxon:monstera"] }) });
      expect(result.cases[0]?.taskOutputs).toEqual([]);
      expect(result.cases[1]?.taskOutputs).toHaveLength(1);
    }),
  );

  test.effect("records a failed query, keeps going, and excludes it from the means", () =>
    Effect.gen(function* () {
      // Only the second case is stubbed, so the first fails.
      const result = yield* run({
        port: stubPort({ monstera: ["taxon:monstera", "taxon:monstera-x"] }),
      });
      expect(result.cases[0]?.taskFailures).toEqual([
        { trial: 1, error: 'no stubbed ordering for "monstera deliciosa"' },
      ]);
      expect(result.cases[0]?.passed).toBe(false);
      expect(result.cases[0]?.metrics.every((metric) => Option.isNone(metric.summary))).toBe(true);
      // The surviving case scored 1, and the failure did not drag it to 0.5.
      expect(result.aggregate.metrics["ndcg@3"]).toEqual({ mean: 1, cases: 1 });
      expect(result.aggregate).toMatchObject({
        totalCases: 2,
        successfulCases: 1,
        failedCases: 1,
      });
    }),
  );

  test.effect(
    "has an empty aggregate and fails when every query failed, rather than a page of zeros",
    () =>
      Effect.gen(function* () {
        const result = yield* run({ port: stubPort({}) });
        expect(result.passed).toBe(false);
        expect(result.aggregate.metrics).toEqual({});
        expect(result.aggregate).toMatchObject({
          totalCases: 2,
          successfulCases: 0,
          failedCases: 2,
        });
      }),
  );

  test.effect("applies per-metric thresholds when given, and never fails a case otherwise", () =>
    Effect.gen(function* () {
      const swapped = stubPort({
        "monstera deliciosa": ["taxon:monstera-deliciosa"],
        monstera: ["taxon:monstera-x", "taxon:monstera"],
      });
      const lenient = yield* run({ port: swapped });
      expect(lenient.passed).toBe(true);
      expect(lenient.aggregate.metrics["ndcg@3"]?.mean).toBeLessThan(1);

      const gated = yield* run({
        port: swapped,
        metrics: { thresholds: { ndcg: Threshold.minScore(0.99) } },
      });
      expect(gated.passed).toBe(false);
      expect(gated.cases[1]?.metrics.find((metric) => metric.metric === "ndcg@3")?.passed).toBe(
        false,
      );
      expect(gated.cases[1]?.metrics.find((metric) => metric.metric === "recall@3")?.passed).toBe(
        true,
      );
    }),
  );

  test.effect("runs cases sequentially by default and lets the caller raise concurrency", () =>
    Effect.gen(function* () {
      let inFlight = 0;
      let maxInFlight = 0;
      const counting: Runner.RetrievalPort<string> = {
        id: "counting@none",
        retrieve: (query, options) =>
          Effect.acquireUseRelease(
            Effect.sync(() => {
              inFlight += 1;
              maxInFlight = Math.max(maxInFlight, inFlight);
            }),
            () => ideal.retrieve(query, options).pipe(Effect.delay("5 millis"), TestClock.withLive),
            () => Effect.sync(() => void (inFlight -= 1)),
          ),
      };
      yield* run({ port: counting });
      expect(maxInFlight).toBe(1);

      maxInFlight = 0;
      yield* run({ port: counting }, { caseConcurrency: 2 });
      expect(maxInFlight).toBe(2);
    }),
  );

  test.effect(
    "keys the result cache on the port id and cutoff, so a repeat run makes no retrieval calls",
    () =>
      Effect.gen(function* () {
        let calls = 0;
        const counting: Runner.RetrievalPort<string> = {
          id: "search@rerank-v3.5",
          retrieve: (query, options) => {
            calls += 1;
            return ideal.retrieve(query, options);
          },
        };
        const suite = { name: "f", dataset, port: counting, k: 3 };
        const [first, second, other] = yield* Effect.gen(function* () {
          const firstRun = yield* Runner.runRetrievalSuite(suite);
          const secondRun = yield* Runner.runRetrievalSuite(suite);
          // A different cutoff is a different measurement — its own cache key.
          const otherRun = yield* Runner.runRetrievalSuite({ ...suite, k: 5 });

          return [firstRun, secondRun, otherRun] as const;
        });
        expect(calls).toBe(4);
        expect(second.aggregate).toEqual(first.aggregate);
        expect(second.cases[0]?.metrics[0]?.trials[0]).toMatchObject({ cached: true });
        expect(other.cases[0]?.metrics[0]?.trials[0]).toMatchObject({ cached: false });
      }),
  );

  test.effect("is deterministic: the same dataset and port produce the same scores", () =>
    Effect.gen(function* () {
      const first = yield* run();
      const second = yield* run();
      expect(second.aggregate).toEqual(first.aggregate);
    }),
  );
});

const scoredAggregate = (metric: string, mean: number): Result.MetricAggregate => ({
  metric,
  trials: [{ _tag: "Scored", trial: 1, score: { score: mean }, cached: false }],
  summary: Option.some(Result.summarize([mean])),
  errorCount: 0,
  usage: Usage.empty,
  passed: true,
});
const erroredAggregate = (metric: string): Result.MetricAggregate => ({
  metric,
  trials: [{ _tag: "Errored", trial: 1, error: "boom", cached: false }],
  summary: Option.none(),
  errorCount: 1,
  usage: Usage.empty,
  passed: false,
});
const makeCaseResult = (
  metrics: ReadonlyArray<Result.MetricAggregate>,
  taskFailures: ReadonlyArray<Result.TaskTrialFailure> = [],
): Result.CaseResult => ({
  golden: {},
  trials: 1,
  taskOutputs: [],
  taskFailures,
  usage: Usage.empty,
  metrics,
  passed: true,
});
const makeSuiteResult = (cases: ReadonlyArray<Result.CaseResult>): Result.SuiteResult => ({
  suite: "s",
  usage: Usage.empty,
  cases,
  passed: true,
  durationMillis: 0,
});

describe("Result.aggregate", () => {
  it("means over the cases that scored only — a failed case is never a zero", () => {
    const aggregate = Result.aggregate(
      makeSuiteResult([
        makeCaseResult([scoredAggregate("ndcg@5", 1)]),
        makeCaseResult([scoredAggregate("ndcg@5", 0.5)]),
        // If this contributed a 0 the mean would be 0.5, and a broken
        // provider would read as a quality regression.
        makeCaseResult([erroredAggregate("ndcg@5")], [{ trial: 1, error: "gateway down" }]),
      ]),
    );
    expect(aggregate.metrics).toEqual({ "ndcg@5": { mean: 0.75, cases: 2 } });
    expect(aggregate).toMatchObject({ totalCases: 3, successfulCases: 2, failedCases: 1 });
  });

  it("returns an empty aggregate rather than NaN when every case failed", () => {
    const aggregate = Result.aggregate(
      makeSuiteResult([
        makeCaseResult([erroredAggregate("ndcg@5")], [{ trial: 1, error: "boom" }]),
      ]),
    );
    expect(aggregate.metrics).toEqual({});
    expect(aggregate.successfulCases).toBe(0);
  });

  it("aggregates an empty suite without dividing by zero", () => {
    expect(Result.aggregate(makeSuiteResult([]))).toEqual({
      metrics: {},
      totalCases: 0,
      successfulCases: 0,
      failedCases: 0,
    });
  });

  it("means each metric over only the cases that carry it", () => {
    const aggregate = Result.aggregate(
      makeSuiteResult([
        makeCaseResult([scoredAggregate("ndcg@5", 1), scoredAggregate("recall@5", 0.5)]),
        makeCaseResult([scoredAggregate("ndcg@5", 0), erroredAggregate("recall@5")]),
      ]),
    );
    expect(aggregate.metrics).toEqual({
      "ndcg@5": { mean: 0.5, cases: 2 },
      "recall@5": { mean: 0.5, cases: 1 },
    });
    expect(aggregate.successfulCases).toBe(2);
  });
});
