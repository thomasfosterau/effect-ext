/**
 * The typed result model a {@link Runner.runSuite} run produces: suite →
 * case → trial → metric result. A metric *execution error* (the scorer's
 * Effect failed) is kept distinct from a *failing score* (the scorer
 * succeeded but the score missed its threshold) — DeepEval's
 * `ignore_errors` semantics. This module carries only the data shape and
 * pure statistics; {@link Runner} decides what counts as a pass.
 *
 * @module Result
 *
 * @copyright Thomas Foster
 *
 * @since 0.1.0
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type * as SchemaGetter from "effect/SchemaGetter";
import type { Score } from "./Score.ts";
import type { UsageSummary } from "./Usage.ts";

/**
 * One trial's outcome for a metric: a score, or the scorer's Effect failed.
 *
 * @since 0.1.0
 */
export type MetricTrialOutcome =
  | {
      readonly _tag: "Scored";
      readonly trial: number;
      readonly score: Score;
      readonly cached: boolean;
    }
  | {
      readonly _tag: "Errored";
      readonly trial: number;
      readonly error: unknown;
      readonly cached: boolean;
    };

/**
 * Mean, population spread (variance/stddev), and range over a metric's per-trial scores.
 *
 * @since 0.1.0
 */
export interface Summary {
  readonly mean: number;
  readonly variance: number;
  readonly stddev: number;
  readonly min: number;
  readonly max: number;
}

/**
 * Computes {@link Summary} statistics for a non-empty array of `0..1` scores.
 *
 * @since 0.1.0
 */
export const summarize = (scores: ReadonlyArray<number>): Summary => {
  const mean = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  const variance = scores.reduce((sum, score) => sum + (score - mean) ** 2, 0) / scores.length;
  return {
    mean,
    variance,
    stddev: Math.sqrt(variance),
    min: Math.min(...scores),
    max: Math.max(...scores),
  };
};

/**
 * One metric's aggregated result across every trial run for a case.
 *
 * @since 0.1.0
 */
export interface MetricAggregate {
  readonly metric: string;
  readonly trials: ReadonlyArray<MetricTrialOutcome>;
  readonly summary: Option.Option<Summary>;
  readonly errorCount: number;
  readonly passed: boolean;
  /** What the metric's own model calls used, over every trial. A cached trial used nothing. */
  readonly usage: UsageSummary;
}

/** The shapes `JSON.stringify` gives an `Option` (its `toJSON`). */
const isSomeJson = Schema.is(
  Schema.TaggedStruct("Some", { _id: Schema.Literal("Option"), value: Schema.Unknown }),
);
const isNoneJson = Schema.is(Schema.TaggedStruct("None", { _id: Schema.Literal("Option") }));

/**
 * A `JSON.stringify` replacer that writes a result's `Option`s the way the
 * JSON reports document them, rather than as `{ _id, _tag }` envelopes: a
 * metric's `summary` is the {@link Summary} itself, or `null` when every trial
 * errored, and a usage `cost` is the number, or left out when it is unknown.
 *
 * @since 0.1.0
 */
export const summaryReplacer: SchemaGetter.JsonReplacer = (key, value) => {
  if (key !== "summary" && key !== "cost") return value;
  if (isSomeJson(value)) return value.value;
  if (!isNoneJson(value)) return value;
  return key === "summary" ? null : undefined;
};

// ── Outcome-explaining / rendering seam ──────────────────────────────
//
// `Reporter.ts` (the single-suite terminal table), a runner adapter (a
// failing case's assertion message), and the CLI (which renders through
// `Reporter.formatTerminalTable`) all need to say *which trial explains a
// metric's outcome* and *how spread out its scores were*. Both pieces of
// logic — and their fallback text for the "nothing to explain" cases — are
// canonical here so every caller renders identically instead of
// re-deriving (and drifting from) its own copy.

const NO_REASON_GIVEN = "(no reason given)";
const NO_TRIALS_RECORDED = "(no trials recorded)";
const NO_SCORED_TRIALS = "no scored trials";

/**
 * The trial that explains a metric's aggregate outcome, display-ready: the
 * most recent `Scored` trial's reason (or a placeholder when the scorer
 * gave none), falling back to the most recent `Errored` trial's error when
 * no trial scored, and a placeholder when there are no trials at all.
 *
 * @since 0.1.0
 */
export const lastReason = (metric: MetricAggregate): string =>
  Array.findLast(metric.trials, (trial) =>
    Predicate.isTagged(trial, "Scored")
      ? Option.some(trial.score.reason ?? NO_REASON_GIVEN)
      : Option.none(),
  ).pipe(
    Option.orElse(() =>
      Array.findLast(metric.trials, (trial) =>
        Predicate.isTagged(trial, "Errored")
          ? Option.some(`error: ${String(trial.error)}`)
          : Option.none(),
      ),
    ),
    Option.getOrElse(() => NO_TRIALS_RECORDED),
  );

/**
 * Renders a {@link Summary} as `mean=… stddev=… [min, max]`, or a placeholder when every trial errored.
 *
 * @since 0.1.0
 */
export const formatSpread = (summary: Option.Option<Summary>): string =>
  Option.match(summary, {
    onNone: () => NO_SCORED_TRIALS,
    onSome: (spread) =>
      `mean=${spread.mean.toFixed(3)} stddev=${spread.stddev.toFixed(3)} [${spread.min.toFixed(3)}, ${spread.max.toFixed(3)}]`,
  });

/**
 * A task (system-under-test) trial that failed to produce an output.
 *
 * @since 0.1.0
 */
export interface TaskTrialFailure {
  readonly trial: number;
  readonly error: unknown;
}

/**
 * A task (system-under-test) trial that produced an output: the output the
 * metrics scored and how long the task took to produce it.
 *
 * `durationMillis` is the task's wall-clock time, retries included. A trial
 * served from the result cache did not run the task, so it is `cached: true`
 * with a `durationMillis` of `0`; leave cached trials out of a latency figure.
 *
 * @since 0.1.0
 */
export interface TaskTrialOutput<Output = unknown> {
  readonly trial: number;
  readonly output: Output;
  readonly durationMillis: number;
  readonly cached: boolean;
}

/**
 * One golden's aggregated result: its metrics, each trial's task output or
 * task failure, and the overall verdict.
 *
 * @since 0.1.0
 */
export interface CaseResult<Golden = unknown, Output = unknown> {
  readonly golden: Golden;
  readonly trials: number;
  /** The trials whose task produced an output, in trial order. */
  readonly taskOutputs: ReadonlyArray<TaskTrialOutput<Output>>;
  readonly taskFailures: ReadonlyArray<TaskTrialFailure>;
  readonly metrics: ReadonlyArray<MetricAggregate>;
  readonly passed: boolean;
  /** What the case's task and metrics used, over every trial, failed ones included. */
  readonly usage: UsageSummary;
}

/**
 * A suite's full result: every case, the overall verdict, and wall-clock duration.
 *
 * @since 0.1.0
 */
export interface SuiteResult<Golden = unknown, Output = unknown> {
  readonly suite: string;
  readonly cases: ReadonlyArray<CaseResult<Golden, Output>>;
  readonly passed: boolean;
  readonly durationMillis: number;
  /** What the whole suite used. */
  readonly usage: UsageSummary;
}

// ── Cross-case aggregation ───────────────────────────────────────────

/**
 * One metric's mean across a suite's cases — see {@link aggregate}.
 *
 * @since 0.1.0
 */
export interface MetricAggregateAcrossCases {
  /** Mean of the per-case means, over the cases that scored this metric. */
  readonly mean: number;
  /** How many cases contributed a score. */
  readonly cases: number;
}

/**
 * What {@link aggregate} reduces a suite's cases to.
 *
 * @since 0.1.0
 */
export interface Aggregate {
  /** Metric name → mean over the cases that scored it. */
  readonly metrics: Readonly<Record<string, MetricAggregateAcrossCases>>;
  readonly totalCases: number;
  /** Cases in which the task produced an output on at least one trial. */
  readonly successfulCases: number;
  /** Cases in which the task failed on every trial (no output to score). */
  readonly failedCases: number;
}

/**
 * Folds a suite's cases into per-metric means across cases — the number a
 * report compares between two runs of the same dataset.
 *
 * **Means are over the cases that scored only.** A case whose task failed
 * on every trial contributes no evidence about quality, and averaging it in
 * as a zero would report a broken provider as a quality regression; it is
 * counted in `failedCases` instead, where it is visible. Likewise a metric
 * whose every trial errored for a case (no `summary`) is left out of that
 * metric's mean. A suite in which nothing scored aggregates to an empty
 * `metrics` map rather than `NaN`.
 *
 * @since 0.1.0
 */
export const aggregate = (result: SuiteResult): Aggregate => {
  const successfulCases = Array.filter(
    result.cases,
    (caseResult) =>
      caseResult.taskFailures.length < caseResult.trials ||
      caseResult.metrics.some((metric) => Option.isSome(metric.summary)),
  ).length;
  const sums = Array.reduce(
    Array.flatMap(result.cases, (caseResult) => caseResult.metrics),
    Record.empty<string, { readonly sum: number; readonly cases: number }>(),
    (acc, metric) => {
      if (Option.isNone(metric.summary)) return acc;
      const { mean } = metric.summary.value;
      return Record.set(
        acc,
        metric.metric,
        Option.match(Record.get(acc, metric.metric), {
          onNone: () => ({ sum: mean, cases: 1 }),
          onSome: (entry) => ({ sum: entry.sum + mean, cases: entry.cases + 1 }),
        }),
      );
    },
  );
  const metrics = Record.map(sums, ({ sum, cases }): MetricAggregateAcrossCases => ({
    mean: sum / cases,
    cases,
  }));
  return {
    metrics,
    totalCases: result.cases.length,
    successfulCases,
    failedCases: result.cases.length - successfulCases,
  };
};
