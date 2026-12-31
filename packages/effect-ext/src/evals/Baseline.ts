/**
 * `Baseline` — compares a run with a stored one. A baseline is the JSON report
 * of an earlier run, either {@link Reporter.json}'s or the CLI's; {@link parse}
 * reads it back and {@link compare} says what got better and worse.
 *
 * @module Baseline
 *
 * @copyright Thomas Foster
 *
 * @since 0.15.0
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { caseLabel, goldenJson } from "./internal/label.ts";
import type { SuiteResult } from "./Result.ts";

/**
 * What a comparison needs from one case: which golden it was, and each
 * metric's verdict and mean score (`None` when no trial scored).
 *
 * @since 0.15.0
 */
export const CaseSummary = Schema.Struct({
  golden: Schema.Json,
  isPassed: Schema.Boolean,
  metrics: Schema.Array(
    Schema.Struct({
      metric: Schema.String,
      isPassed: Schema.Boolean,
      summary: Schema.OptionFromNullOr(Schema.Struct({ mean: Schema.Finite })),
    }).pipe(Schema.encodeKeys({ isPassed: "passed" })),
  ),
}).pipe(Schema.encodeKeys({ isPassed: "passed" }));

/**
 * The decoded type of {@link CaseSummary}.
 *
 * @since 0.15.0
 */
export type CaseSummary = typeof CaseSummary.Type;

/**
 * What a comparison needs from one suite.
 *
 * @since 0.15.0
 */
export const SuiteSummary = Schema.Struct({
  suite: Schema.String,
  cases: Schema.Array(CaseSummary),
});

/**
 * The decoded type of {@link SuiteSummary}.
 *
 * @since 0.15.0
 */
export type SuiteSummary = typeof SuiteSummary.Type;

/**
 * A run reduced to what {@link compare} needs: {@link summarize} makes one from
 * results in memory, and {@link parse} from a JSON report.
 *
 * @since 0.15.0
 */
export type RunSummary = ReadonlyArray<SuiteSummary>;

const CliReportJson = Schema.Struct({
  ran: Schema.Array(Schema.Struct({ suites: Schema.Array(SuiteSummary) })),
});

const decodeReport = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Union([CliReportJson, SuiteSummary])),
);

/**
 * Reads a run back from the JSON that the CLI's `--out` or
 * {@link Reporter.json} wrote.
 *
 * **Example** (Reading a stored report)
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Baseline } from "@thomasfosterau/effect-ext/evals"
 *
 * const program = Effect.gen(function* () {
 *   const baseline = yield* Baseline.parse('{ "suite": "greetings", "cases": [] }')
 *   return baseline[0]?.suite // → "greetings"
 * })
 *
 * Effect.runSync(program)
 * ```
 *
 * @since 0.15.0
 */
export const parse = (json: string): Effect.Effect<RunSummary, Schema.SchemaError> =>
  Effect.map(decodeReport(json), (report) =>
    "ran" in report ? Array.flatMap(report.ran, (file) => file.suites) : [report],
  );

/**
 * Reduces suite results to a {@link RunSummary}.
 *
 * **Example** (Summarizing a run)
 *
 * ```ts
 * import { Baseline, Usage } from "@thomasfosterau/effect-ext/evals"
 *
 * const run = Baseline.summarize([
 *   { suite: "greetings", passed: true, durationMillis: 5, cases: [], usage: Usage.empty },
 * ])
 * run[0]?.suite // → "greetings"
 * ```
 *
 * @since 0.15.0
 */
export const summarize = (results: ReadonlyArray<SuiteResult>): RunSummary =>
  Array.map(results, (result) => ({
    suite: result.suite,
    cases: Array.map(result.cases, (caseResult) => ({
      golden: goldenJson(caseResult),
      isPassed: caseResult.passed,
      metrics: Array.map(caseResult.metrics, ({ metric, passed, summary }) => ({
        metric,
        isPassed: passed,
        summary,
      })),
    })),
  }));

/**
 * How a metric moved: by more than the tolerance either way, or not.
 *
 * @since 0.15.0
 */
export type Change = "Improved" | "Regressed" | "Unchanged";

/**
 * One case that a regression is made of: it stopped passing, its score fell,
 * or both.
 *
 * @since 0.15.0
 */
export interface CaseRegression {
  /** The golden's `name`, `id` or `input` where it has one, else its JSON, shortened. */
  readonly label: string;
  readonly golden: Schema.Json;
  readonly baseline: Option.Option<number>;
  readonly current: Option.Option<number>;
  /** Whether the metric passed in the baseline and fails now. */
  readonly newlyFailing: boolean;
}

/**
 * One metric of one suite in both runs. The means are over the cases that both
 * runs scored, so adding or removing a golden does not move them, and are
 * `None` when there are none.
 *
 * @since 0.15.0
 */
export interface MetricComparison {
  readonly suite: string;
  readonly metric: string;
  readonly change: Change;
  readonly baseline: Option.Option<number>;
  readonly current: Option.Option<number>;
  /** When the metric regressed, the cases that newly fail or score lower. */
  readonly regressions: ReadonlyArray<CaseRegression>;
}

/**
 * A case that passed in the baseline and fails now although no metric newly
 * fails: its task failed on some trial.
 *
 * @since 0.15.0
 */
export interface TaskRegression {
  readonly suite: string;
  readonly label: string;
  readonly golden: Schema.Json;
}

/**
 * What {@link compare} found.
 *
 * @since 0.15.0
 */
export interface Comparison {
  readonly metrics: ReadonlyArray<MetricComparison>;
  readonly taskRegressions: ReadonlyArray<TaskRegression>;
  /** Whether any metric or task regressed. */
  readonly regressed: boolean;
  /** Cases in both runs. A case whose golden was edited is a new case. */
  readonly comparedCases: number;
  /** Cases in this run only. */
  readonly newCases: number;
  /** Cases in the baseline only. */
  readonly missingCases: number;
}

/** Pairs items by key, the nth with the nth where a key repeats. Current order is kept. */
const pairBy = <A>(
  current: ReadonlyArray<A>,
  baseline: ReadonlyArray<A>,
  key: (item: A) => Schema.Json,
): ReadonlyArray<readonly [current: A, baseline: A]> => {
  const waiting = Array.reduce(
    baseline,
    HashMap.empty<Schema.Json, ReadonlyArray<A>>(),
    (map, item) =>
      HashMap.modifyAt(map, key(item), (found) =>
        Option.some(
          Array.append(
            Option.getOrElse(found, () => []),
            item,
          ),
        ),
      ),
  );
  return pipe(
    Array.mapAccum(current, waiting, (map, item) => {
      const found = Option.getOrElse(HashMap.get(map, key(item)), (): ReadonlyArray<A> => []);
      return [
        HashMap.set(map, key(item), Array.drop(found, 1)),
        Option.map(Array.head(found), (match) => [item, match] as const),
      ] as const;
    }),
    ([, pairs]) => Array.getSomes(pairs),
  );
};

/** Differences this small are floating-point noise, not a change in score. */
const EPSILON = 1e-9;

const mean = (values: ReadonlyArray<number>): Option.Option<number> =>
  Array.isReadonlyArrayNonEmpty(values)
    ? Option.some(Array.reduce(values, 0, (total, value) => total + value) / values.length)
    : Option.none();

/** One metric of one case in both runs. */
interface MetricPair {
  readonly metric: string;
  readonly regression: CaseRegression;
}

const metricPairs = ([current, baseline]: readonly [
  CaseSummary,
  CaseSummary,
]): ReadonlyArray<MetricPair> =>
  Array.map(
    pairBy(current.metrics, baseline.metrics, (metric) => metric.metric),
    ([now, before]) => ({
      metric: now.metric,
      regression: {
        label: caseLabel(current),
        golden: current.golden,
        baseline: Option.map(before.summary, (summary) => summary.mean),
        current: Option.map(now.summary, (summary) => summary.mean),
        newlyFailing: before.isPassed && !now.isPassed,
      },
    }),
  );

const fell = (pair: CaseRegression): boolean =>
  Option.exists(
    Option.zipWith(pair.baseline, pair.current, (before, now) => before - now),
    (drop) => drop > EPSILON,
  );

const compareMetric = (
  suite: string,
  metric: string,
  pairs: ReadonlyArray<CaseRegression>,
  tolerance: number,
): MetricComparison => {
  const scored = Array.getSomes(
    Array.map(pairs, (pair) => Option.all([pair.baseline, pair.current] as const)),
  );
  const baseline = mean(Array.map(scored, ([before]) => before));
  const current = mean(Array.map(scored, ([, now]) => now));
  const delta = Option.getOrElse(
    Option.zipWith(current, baseline, (now, before) => now - before),
    () => 0,
  );
  const limit = tolerance + EPSILON;
  const regressed = delta < -limit || Array.some(pairs, (pair) => pair.newlyFailing);
  return {
    suite,
    metric,
    change: regressed ? "Regressed" : delta > limit ? "Improved" : "Unchanged",
    baseline,
    current,
    regressions: regressed ? Array.filter(pairs, (pair) => pair.newlyFailing || fell(pair)) : [],
  };
};

const countCases = (run: RunSummary): number =>
  Array.reduce(run, 0, (count, suite) => count + suite.cases.length);

/**
 * Compares a run with a baseline, metric by metric. A metric regresses when
 * its mean falls by more than `tolerance` (default `0`), or when any case that
 * passed it now fails it, whatever the mean does. A case that passed and now
 * fails for its task alone is a regression too.
 *
 * Suites and metrics are matched by name and cases by their golden's JSON.
 * What only one run has is counted but is never a regression.
 *
 * **Example** (Finding a regression)
 *
 * ```ts
 * import { Option } from "effect"
 * import { Baseline } from "@thomasfosterau/effect-ext/evals"
 *
 * const run = (mean: number): Baseline.RunSummary => [
 *   {
 *     suite: "greetings",
 *     cases: [
 *       {
 *         golden: "Bonjour",
 *         isPassed: true,
 *         metrics: [{ metric: "tone", isPassed: true, summary: Option.some({ mean }) }],
 *       },
 *     ],
 *   },
 * ]
 *
 * Baseline.compare(run(0.7), run(0.9)).regressed // → true
 * Baseline.compare(run(0.88), run(0.9), { tolerance: 0.05 }).regressed // → false
 * ```
 *
 * @since 0.15.0
 */
export const compare = (
  current: RunSummary,
  baseline: RunSummary,
  options: { readonly tolerance?: number } = {},
): Comparison => {
  const suites = Array.map(
    pairBy(current, baseline, (suite) => suite.suite),
    ([now, before]) => ({
      suite: now.suite,
      cases: pairBy(now.cases, before.cases, (entry) => entry.golden),
    }),
  );
  const metrics = Array.flatMap(suites, ({ suite, cases }) => {
    const pairs = Array.flatMap(cases, metricPairs);
    return Array.map(Array.dedupe(Array.map(pairs, (pair) => pair.metric)), (metric) =>
      compareMetric(
        suite,
        metric,
        Array.map(
          Array.filter(pairs, (pair) => pair.metric === metric),
          (pair) => pair.regression,
        ),
        options.tolerance ?? 0,
      ),
    );
  });
  const taskRegressions = Array.flatMap(suites, ({ suite, cases }) =>
    Array.map(
      Array.filter(
        cases,
        ([now, before]) =>
          before.isPassed &&
          !now.isPassed &&
          !Array.some(metricPairs([now, before]), (pair) => pair.regression.newlyFailing),
      ),
      ([now]) => ({ suite, label: caseLabel(now), golden: now.golden }),
    ),
  );
  const comparedCases = Array.reduce(suites, 0, (count, suite) => count + suite.cases.length);
  return {
    metrics,
    taskRegressions,
    regressed:
      Array.isReadonlyArrayNonEmpty(taskRegressions) ||
      Array.some(metrics, (metric) => metric.change === "Regressed"),
    comparedCases,
    newCases: countCases(current) - comparedCases,
    missingCases: countCases(baseline) - comparedCases,
  };
};

const formatScore = (score: Option.Option<number>): string =>
  Option.match(score, { onNone: () => "none", onSome: (value) => value.toFixed(3) });

const formatRegression = (regression: CaseRegression): string =>
  `${regression.newlyFailing ? "newly failing" : "scored lower"}: ${regression.label} (${formatScore(regression.baseline)} → ${formatScore(regression.current)})`;

/**
 * A comparison as plain text: a line per metric, the cases behind each
 * regression, and how many cases could not be compared.
 *
 * **Example** (Formatting a comparison)
 *
 * ```ts
 * import { Baseline } from "@thomasfosterau/effect-ext/evals"
 *
 * Baseline.format(Baseline.compare([], []))
 * // → "Baseline: no regressions (0 compared, 0 new, 0 missing)"
 * ```
 *
 * @since 0.15.0
 */
export const format = (comparison: Comparison): string => {
  const verdict = comparison.regressed ? "REGRESSED" : "no regressions";
  return [
    `Baseline: ${verdict} (${comparison.comparedCases} compared, ${comparison.newCases} new, ${comparison.missingCases} missing)`,
    ...Array.flatMap(comparison.metrics, (metric) => [
      `  ${metric.change.padEnd(9)} ${metric.suite} / ${metric.metric}: ${formatScore(metric.baseline)} → ${formatScore(metric.current)}`,
      ...Array.map(metric.regressions, (regression) => `      ${formatRegression(regression)}`),
    ]),
    ...Array.map(
      comparison.taskRegressions,
      (found) => `  Regressed ${found.suite}: the task newly fails: ${found.label}`,
    ),
  ].join("\n");
};
