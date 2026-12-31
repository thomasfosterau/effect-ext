/**
 * `runSuite` — the engine every execution surface (the vite-plus/test
 * adapter and the CLI) sits on: for each golden,
 * run the task (the system-under-test) with its own `RIn` flowing through,
 * build the resulting
 * {@link EvaluatedCase}, run every {@link Metric.Metric} against it, and
 * aggregate. No test-framework coupling — this module returns the typed
 * {@link Result.SuiteResult} model.
 *
 * - **Concurrency** is bounded independently at the case level
 *   (`caseConcurrency`), the trial level, and the metric level (both
 *   `metricConcurrency` — a case's trials and a trial's metrics are equally
 *   independent fan-out, so they share one knob).
 * - **Trials**: each case runs `trials` times end to end (task + every
 *   metric); a metric's result aggregates mean/variance/stddev/min/max
 *   across its trials, with the pass/fail verdict applied to the mean.
 * - **Retries**: the task and each metric evaluation are retried
 *   independently on a retryable `AiError` (`isRetryable`), with backoff;
 *   any other failure (or an `AiError` that isn't retryable) surfaces as a
 *   typed trial error rather than being retried.
 * - **Caching**: keyed on the golden, the task id, the metric name, the
 *   judge model id, and the trial number (see {@link Cache}); a hit skips
 *   both the task call and the metric's judge call for that trial.
 * - **Errors vs failing scores**: a metric whose Effect fails is recorded as
 *   `Errored`, distinct from a `Scored` result that misses its threshold.
 *   `ignoreErrors` (default `false`) controls whether an error excludes that
 *   trial from the metric's aggregate (and doesn't affect pass/fail) or
 *   forces the metric — and the case — to fail.
 * - **Usage**: the tokens every `LanguageModel` call used, retries and failed
 *   trials included, are totalled per metric, case and suite, and priced when
 *   {@link Usage.Pricing} is provided. A cached trial used none.
 *
 * @module Runner
 *
 * @copyright Thomas Foster
 *
 * @since 0.1.0
 */

import * as Array from "effect/Array";
import { ConfigError } from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as EffectResult from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { AiError } from "effect/ai";
import * as Cache from "./Cache.ts";
import * as Dataset from "./Dataset.ts";
import * as Metric from "./Metric.ts";
import * as Ranking from "./metrics/Ranking.ts";
import * as Reporter from "./Reporter.ts";
import * as Result from "./Result.ts";
import type { Score } from "./Score.ts";
import * as Threshold from "./Threshold.ts";
import * as Usage from "./Usage.ts";

/**
 * Whether a `layer` build failure is a `Config.ConfigError` — the
 * credential-gating signal every execution surface (the
 * adapter and the CLI) key off to skip rather than fail when a required
 * provider credential is unset. Each builds and classifies `layer` with its
 * own combinator (`Effect.exit`+`Cause` for per-suite isolation, `Effect.result`
 * for per-file batching — see `./cli/Run.ts`), so
 * this predicate is the one piece of that classification actually shared.
 *
 * @since 0.1.0
 */
export const isConfigError = (error: unknown): error is ConfigError => error instanceof ConfigError;

/**
 * A named, effectful task (the system-under-test) with a stable id for cache keys.
 *
 * @since 0.1.0
 */
export interface TaskDefinition<Golden, Output, E = never, RIn = never> {
  readonly id: string;
  readonly run: (golden: Golden) => Effect.Effect<Output, E, RIn>;
}

/**
 * Constructs a {@link TaskDefinition} from its id and run function.
 *
 * @since 0.1.0
 */
export const makeTask = <Golden, Output, E = never, RIn = never>(
  options: TaskDefinition<Golden, Output, E, RIn>,
): TaskDefinition<Golden, Output, E, RIn> => options;

/**
 * A golden enriched with the task's output and run duration.
 *
 * @since 0.1.0
 */
export interface EvaluatedCase<Golden, Output> {
  readonly golden: Golden;
  readonly output: Output;
  readonly durationMillis: number;
}

/**
 * A suite: a dataset of goldens, the task under test, and the metrics run against each case.
 *
 * @since 0.1.0
 */
export interface Suite<
  Golden,
  Output,
  GoldenE = never,
  GoldenR = never,
  TaskE = never,
  TaskR = never,
  MetricE = never,
  MetricR = never,
> {
  readonly name: string;
  readonly dataset: Dataset.Dataset<Golden, GoldenE, GoldenR>;
  readonly task: TaskDefinition<Golden, Output, TaskE, TaskR>;
  readonly metrics: ReadonlyArray<Metric.Metric<EvaluatedCase<Golden, Output>, MetricE, MetricR>>;
}

/** Any {@link Metric.Metric} over a given case, `E`/`RIn` left open — the constraint `makeSuite`'s heterogeneous `metrics` tuple parameter is bounded by. */
type AnyMetric<Case> = Metric.Metric<Case, any, any>;

/**
 * Unions a heterogeneous `metrics` tuple's per-element `E` into `MetricE`
 * instead of `makeSuite` fixing it from the first element — the same
 * `T[number] extends ... ? ... : never` pattern `effect`'s own
 * `Effect.All.ReturnTuple` uses for the equivalent problem (an array of
 * `Effect`s with different `E`/`RIn`). Requires `Metrics` to be inferred as a
 * literal tuple rather than widened to `AnyMetric<Case>[]` — see `makeSuite`'s
 * `const Metrics` type parameter.
 */
type MetricErrorOf<Metrics extends ReadonlyArray<AnyMetric<any>>> = Metrics[number] extends never
  ? never
  : Metrics[number] extends Metric.Metric<any, infer E, any>
    ? E
    : never;

/** The `RIn` counterpart of {@link MetricErrorOf}. */
type MetricRequirementOf<Metrics extends ReadonlyArray<AnyMetric<any>>> =
  Metrics[number] extends never
    ? never
    : Metrics[number] extends Metric.Metric<any, any, infer RIn>
      ? RIn
      : never;

/**
 * Constructs a {@link Suite} from its name, dataset, task, and metrics. The
 * `metrics` array may freely mix metrics with different `E`/`RIn` — a G-Eval
 * judge (`GEvalError`/`LanguageModel`) alongside an `embeddingSimilarity`
 * metric (`AiError`/`EmbeddingModel`), say — without an explicit array type
 * annotation at the call site: `Metrics` is inferred as a literal tuple (the
 * `const` type parameter modifier) so `MetricE`/`MetricR` are unioned across
 * its elements instead of fixed from the first one.
 *
 * @since 0.1.0
 */
export const makeSuite = <
  Golden,
  Output,
  GoldenE = never,
  GoldenR = never,
  TaskE = never,
  TaskR = never,
  const Metrics extends ReadonlyArray<AnyMetric<EvaluatedCase<Golden, Output>>> = ReadonlyArray<
    Metric.Metric<EvaluatedCase<Golden, Output>>
  >,
>(options: {
  readonly name: string;
  readonly dataset: Dataset.Dataset<Golden, GoldenE, GoldenR>;
  readonly task: TaskDefinition<Golden, Output, TaskE, TaskR>;
  readonly metrics: Metrics;
}): Suite<
  Golden,
  Output,
  GoldenE,
  GoldenR,
  TaskE,
  TaskR,
  MetricErrorOf<Metrics>,
  MetricRequirementOf<Metrics>
> => options;

/**
 * Runner configuration; every field has a sensible default.
 *
 * @since 0.1.0
 */
export interface RunnerOptions<ReporterR = never> {
  /** How many times each case (task + every metric) runs end to end. Default `1`; clamped to at least `1`. */
  readonly trials?: number;
  /** Bounded concurrency across cases. Default `5`. */
  readonly caseConcurrency?: number | "unbounded";
  /** Bounded concurrency across a case's trials, and across a trial's metrics. Default `5`. */
  readonly metricConcurrency?: number | "unbounded";
  /** Whether a trial error excludes it from aggregation instead of failing the metric/case. Default `false`. */
  readonly ignoreErrors?: boolean;
  /** Skip cache reads and writes entirely. Default `false`. */
  readonly bypassCache?: boolean;
  /** The judge model id folded into metric cache keys. */
  readonly judgeModelId?: string;
  /** Retry policy for the task, applied only to retryable `AiError`s. Defaults to a jittered, capped exponential backoff that waits at least an error's `retryAfter`. */
  readonly taskRetrySchedule?: Schedule.Schedule<unknown>;
  /** Retry policy for metric evaluation, applied only to retryable `AiError`s. Defaults to a jittered, capped exponential backoff that waits at least an error's `retryAfter`. */
  readonly metricRetrySchedule?: Schedule.Schedule<unknown>;
  /** Reporters invoked once, after the suite completes. */
  readonly reporters?: ReadonlyArray<Reporter.Reporter<ReporterR>>;
}

const DEFAULT_TRIALS = 1;
const DEFAULT_CASE_CONCURRENCY = 5;
const DEFAULT_METRIC_CONCURRENCY = 5;

/** At least as long as a rate-limited provider's `Retry-After` asks for. */
const defaultRetrySchedule = Schedule.max([
  Schedule.exponential(Duration.millis(200)),
  Schedule.recurs(3),
]).pipe(
  Schedule.jittered,
  Schedule.modifyDelay(({ input, duration }) =>
    Effect.succeed(
      AiError.isAiError(input) && input.retryAfter !== undefined
        ? Duration.max(duration, input.retryAfter)
        : duration,
    ),
  ),
);

type ResolvedConfig = Required<Omit<RunnerOptions, "reporters" | "judgeModelId">> &
  Pick<RunnerOptions, "judgeModelId"> & {
    readonly pricing: (model: string) => Option.Option<Usage.Price>;
  };

/** Retries only on a retryable `AiError`; any other failure (or a non-retryable `AiError`) surfaces immediately. */
const retryAiErrors = <A, E, RIn>(
  effect: Effect.Effect<A, E, RIn>,
  schedule: Schedule.Schedule<unknown>,
): Effect.Effect<A, E, RIn> =>
  effect.pipe(
    Effect.retry({ schedule, while: (error) => AiError.isAiError(error) && error.isRetryable }),
  );

/**
 * The JSON codec for cache entries: decodes with `JSON.parse` and encodes with
 * `JSON.stringify`, failing with a `SchemaError` where those would throw (or,
 * on encode, return `undefined`).
 */
const CacheEntryJson = Schema.fromJsonString(Schema.Unknown);
const decodeCacheEntry = Schema.decodeUnknownEffect(CacheEntryJson);
const encodeCacheEntry = Schema.encodeEffect(CacheEntryJson);

/** Resolves a cache key unless caching is bypassed for this run. */
const cacheKeyFor = (
  config: ResolvedConfig,
  input: Cache.CacheKeyInput,
): Effect.Effect<Option.Option<string>> =>
  config.bypassCache ? Effect.succeedNone : Effect.asSome(Cache.hashKey(input));

const cacheGetJson = <A>(
  key: string,
): Effect.Effect<Option.Option<A>, never, Cache.KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const kv = yield* Cache.KeyValueStore.KeyValueStore;
    const raw = yield* kv.get(key).pipe(
      Effect.map(Option.fromUndefinedOr),
      Effect.catch((error) =>
        Effect.logWarning("effect-evals cache read failed", error).pipe(Effect.as(Option.none())),
      ),
    );
    if (Option.isNone(raw)) return Option.none();
    // An unparseable entry is a cache miss.
    return yield* decodeCacheEntry(raw.value).pipe(
      // SAFETY: the entry under this content-hash key was written by
      // `cacheSetJson` from a value of type `A`.
      Effect.map((entry) => Option.some(entry as A)),
      Effect.catchTag("SchemaError", () => Effect.succeedNone),
    );
  });

const cacheSetJson = (
  key: string,
  value: unknown,
): Effect.Effect<void, never, Cache.KeyValueStore.KeyValueStore> =>
  Cache.KeyValueStore.KeyValueStore.pipe(
    Effect.flatMap((kv) => encodeCacheEntry(value).pipe(Effect.flatMap((raw) => kv.set(key, raw)))),
    Effect.catch((error) => Effect.logWarning("effect-evals cache write failed", error)),
  );

type TaskRunOutcome<Output> =
  | {
      readonly _tag: "Succeeded";
      readonly output: Output;
      readonly durationMillis: number;
      readonly cached: boolean;
      readonly usage: ReadonlyArray<Usage.UsageRecord>;
    }
  | {
      readonly _tag: "Failed";
      readonly error: unknown;
      readonly usage: ReadonlyArray<Usage.UsageRecord>;
    };

const runTaskTrial = <Golden, Output, TaskE, TaskR>(
  task: TaskDefinition<Golden, Output, TaskE, TaskR>,
  golden: Golden,
  trial: number,
  config: ResolvedConfig,
): Effect.Effect<TaskRunOutcome<Output>, never, TaskR | Cache.KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const cacheKey = yield* cacheKeyFor(config, { golden, taskId: task.id, trial });

    if (Option.isSome(cacheKey)) {
      const cached = yield* cacheGetJson<Output>(cacheKey.value);
      if (Option.isSome(cached)) {
        return {
          _tag: "Succeeded" as const,
          output: cached.value,
          durationMillis: 0,
          cached: true,
          usage: [],
        };
      }
    }

    const [timedResult, usage] = yield* Usage.collect(
      Effect.result(Effect.timed(retryAiErrors(task.run(golden), config.taskRetrySchedule))),
    );

    if (EffectResult.isFailure(timedResult)) {
      return { _tag: "Failed" as const, error: timedResult.failure, usage };
    }

    const [duration, output] = timedResult.success;
    if (Option.isSome(cacheKey)) {
      yield* cacheSetJson(cacheKey.value, output);
    }

    return {
      _tag: "Succeeded" as const,
      output,
      durationMillis: Duration.toMillis(duration),
      cached: false,
      usage,
    };
  });

interface MetricTrialResult {
  readonly metric: string;
  readonly outcome: Result.MetricTrialOutcome;
  readonly usage: ReadonlyArray<Usage.UsageRecord>;
}

const runMetricTrial = <Golden, Output, MetricE, MetricR>(
  metric: Metric.Metric<EvaluatedCase<Golden, Output>, MetricE, MetricR>,
  evalCase: EvaluatedCase<Golden, Output>,
  taskId: string,
  trial: number,
  config: ResolvedConfig,
): Effect.Effect<MetricTrialResult, never, MetricR | Cache.KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const cacheKey = yield* cacheKeyFor(config, {
      golden: evalCase.golden,
      taskId,
      metric: metric.name,
      ...Struct.pick(config, ["judgeModelId"]),
      trial,
    });

    if (Option.isSome(cacheKey)) {
      const cached = yield* cacheGetJson<Score>(cacheKey.value);
      if (Option.isSome(cached)) {
        return {
          metric: metric.name,
          outcome: { _tag: "Scored" as const, trial, score: cached.value, cached: true },
          usage: [],
        };
      }
    }

    const [evaluated, usage] = yield* Usage.collect(
      Effect.result(retryAiErrors(Metric.evaluate(metric, evalCase), config.metricRetrySchedule)),
    );

    if (EffectResult.isFailure(evaluated)) {
      return {
        metric: metric.name,
        outcome: { _tag: "Errored" as const, trial, error: evaluated.failure, cached: false },
        usage,
      };
    }

    if (Option.isSome(cacheKey)) {
      yield* cacheSetJson(cacheKey.value, evaluated.success.score);
    }

    return {
      metric: metric.name,
      outcome: { _tag: "Scored" as const, trial, score: evaluated.success.score, cached: false },
      usage,
    };
  });

type TrialRun<Output> =
  | {
      readonly _tag: "TaskSucceeded";
      readonly trial: number;
      readonly taskOutput: Result.TaskTrialOutput<Output>;
      readonly metricOutcomes: ReadonlyArray<MetricTrialResult>;
      readonly taskUsage: ReadonlyArray<Usage.UsageRecord>;
    }
  | {
      readonly _tag: "TaskFailed";
      readonly trial: number;
      readonly error: unknown;
      readonly taskUsage: ReadonlyArray<Usage.UsageRecord>;
    };

type TaskSucceededRun<Output> = Extract<TrialRun<Output>, { readonly _tag: "TaskSucceeded" }>;

const runTrial = <Golden, Output, TaskE, TaskR, MetricE, MetricR>(
  task: TaskDefinition<Golden, Output, TaskE, TaskR>,
  metrics: ReadonlyArray<Metric.Metric<EvaluatedCase<Golden, Output>, MetricE, MetricR>>,
  golden: Golden,
  trial: number,
  config: ResolvedConfig,
): Effect.Effect<TrialRun<Output>, never, TaskR | MetricR | Cache.KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const taskOutcome = yield* runTaskTrial(task, golden, trial, config);

    if (Predicate.isTagged(taskOutcome, "Failed")) {
      return {
        _tag: "TaskFailed" as const,
        trial,
        error: taskOutcome.error,
        taskUsage: taskOutcome.usage,
      };
    }

    const evalCase: EvaluatedCase<Golden, Output> = {
      golden,
      output: taskOutcome.output,
      durationMillis: taskOutcome.durationMillis,
    };

    const metricOutcomes = yield* Effect.forEach(
      metrics,
      (metric) => runMetricTrial(metric, evalCase, task.id, trial, config),
      { concurrency: config.metricConcurrency },
    );

    return {
      _tag: "TaskSucceeded" as const,
      trial,
      taskOutput: {
        trial,
        output: taskOutcome.output,
        durationMillis: taskOutcome.durationMillis,
        cached: taskOutcome.cached,
      },
      metricOutcomes,
      taskUsage: taskOutcome.usage,
    };
  });

const runCase = <Golden, Output, TaskE, TaskR, MetricE, MetricR>(
  task: TaskDefinition<Golden, Output, TaskE, TaskR>,
  metrics: ReadonlyArray<Metric.Metric<EvaluatedCase<Golden, Output>, MetricE, MetricR>>,
  golden: Golden,
  config: ResolvedConfig,
): Effect.Effect<
  Result.CaseResult<Golden, Output>,
  never,
  TaskR | MetricR | Cache.KeyValueStore.KeyValueStore
> =>
  Effect.gen(function* () {
    const trialRuns = yield* Effect.forEach(
      Array.range(1, config.trials),
      (trial) => runTrial(task, metrics, golden, trial, config),
      { concurrency: config.metricConcurrency },
    );

    const [successes, taskFailures] = Array.partition(
      trialRuns,
      (run): EffectResult.Result<TaskSucceededRun<Output>, Result.TaskTrialFailure> =>
        Predicate.isTagged(run, "TaskFailed")
          ? EffectResult.fail({ trial: run.trial, error: run.error })
          : EffectResult.succeed(run),
    );

    // One name → outcome map per successful trial, so aggregating below is
    // O(trials × metrics) instead of an O(trials × metrics²) linear scan.
    const outcomesByMetric = successes.map((run) =>
      Record.fromEntries(run.metricOutcomes.map((entry) => [entry.metric, entry] as const)),
    );

    const metricAggregates = metrics.map((metric): Result.MetricAggregate => {
      const entries = Array.getSomes(
        outcomesByMetric.map((byMetric) => Record.get(byMetric, metric.name)),
      );
      const outcomes = entries.map((entry) => entry.outcome);
      const usage = Usage.summarize(
        Array.flatMap(entries, (entry) => entry.usage),
        config.pricing,
      );
      const scores = Array.filterMap(outcomes, (outcome) =>
        Predicate.isTagged(outcome, "Scored")
          ? EffectResult.succeed(outcome.score.score)
          : EffectResult.failVoid,
      );
      const errorCount = outcomes.length - scores.length;
      const summary = Array.isReadonlyArrayNonEmpty(scores)
        ? Option.some(Result.summarize(scores))
        : Option.none();
      const passed =
        Option.exists(summary, (spread) => Threshold.passes(metric.threshold, spread.mean)) &&
        (config.ignoreErrors || errorCount === 0);
      return { metric: metric.name, trials: outcomes, summary, errorCount, passed, usage };
    });

    const passed =
      Array.isReadonlyArrayNonEmpty(successes) &&
      (config.ignoreErrors || Array.isReadonlyArrayEmpty(taskFailures)) &&
      metricAggregates.every((aggregate) => aggregate.passed);

    return {
      golden,
      trials: config.trials,
      taskOutputs: successes.map((run) => run.taskOutput),
      taskFailures,
      metrics: metricAggregates,
      passed,
      usage: Usage.summarize(
        Array.appendAll(
          Array.flatMap(trialRuns, (run) => run.taskUsage),
          Array.flatMap(successes, (run) =>
            Array.flatMap(run.metricOutcomes, (entry) => entry.usage),
          ),
        ),
        config.pricing,
      ),
    };
  });

/**
 * Runs a suite end to end: loads its goldens, runs the task and every metric
 * for each (bounded concurrency, `trials` repetitions, retry on retryable
 * `AiError`s, content-hash caching), aggregates the result, and invokes
 * every reporter. Returns the typed {@link Result.SuiteResult}, which keeps
 * each trial's task output and duration (`taskOutputs`) beside its metric
 * scores — never
 * throws for a task or metric failure, only for the dataset itself failing
 * to load.
 *
 * @since 0.1.0
 */
export const runSuite = <
  Golden,
  Output,
  GoldenE,
  GoldenR,
  TaskE,
  TaskR,
  MetricE,
  MetricR,
  ReporterR = never,
>(
  suite: Suite<Golden, Output, GoldenE, GoldenR, TaskE, TaskR, MetricE, MetricR>,
  options: RunnerOptions<ReporterR> = {},
): Effect.Effect<
  Result.SuiteResult<Golden, Output>,
  GoldenE,
  GoldenR | TaskR | MetricR | ReporterR | Cache.KeyValueStore.KeyValueStore
> =>
  Effect.gen(function* () {
    const config: ResolvedConfig = {
      trials: Math.max(1, Math.trunc(options.trials ?? DEFAULT_TRIALS)),
      caseConcurrency: options.caseConcurrency ?? DEFAULT_CASE_CONCURRENCY,
      metricConcurrency: options.metricConcurrency ?? DEFAULT_METRIC_CONCURRENCY,
      ignoreErrors: options.ignoreErrors ?? false,
      bypassCache: options.bypassCache ?? false,
      ...Struct.pick(options, ["judgeModelId"]),
      taskRetrySchedule: options.taskRetrySchedule ?? defaultRetrySchedule,
      metricRetrySchedule: options.metricRetrySchedule ?? defaultRetrySchedule,
      pricing: yield* Usage.Pricing,
    };

    const goldens = yield* suite.dataset.goldens;

    const [duration, cases] = yield* Effect.timed(
      Effect.forEach(goldens, (golden) => runCase(suite.task, suite.metrics, golden, config), {
        concurrency: config.caseConcurrency,
      }),
    );

    const result: Result.SuiteResult<Golden, Output> = {
      suite: suite.name,
      cases,
      passed: cases.every((caseResult) => caseResult.passed),
      durationMillis: Duration.toMillis(duration),
      usage: Usage.combine(cases.map((caseResult) => caseResult.usage)),
    };

    yield* Effect.forEach(options.reporters ?? [], (reporter) => reporter.report(result), {
      concurrency: "unbounded",
      discard: true,
    });

    return result;
  });

// ── Retrieval suites ─────────────────────────────────────────────────

/**
 * The golden of a retrieval case: one query and its graded ground truth.
 * Handles are whatever the {@link RetrievalPort} returns — a checked-in
 * dataset has to name documents in a way a reviewer can read and a rebuilt
 * environment still resolves (`type:slug`, say), never an opaque row id.
 *
 * A dataset may extend it with per-case context the port needs (a type
 * filter, a locale): {@link RetrievalSuite} is generic over the golden, and
 * the port receives the whole golden alongside the query.
 *
 * @since 0.1.0
 */
export interface RetrievalGolden {
  /** The query as a user would type it. */
  readonly query: string;
  /** Handle → grade; see {@link Ranking.GradedRelevance}. */
  readonly relevant: Ranking.GradedRelevance;
  /** A stable name for the case within its dataset, for reports. */
  readonly name?: string;
}

/**
 * The seam a retrieval suite measures through: one method, no knowledge of
 * what is behind it. The thing being measured — a search operation, a
 * reranker chain — lives in the consumer; the suite hands it each golden's
 * query and the page size, and reads back handles, best first.
 *
 * That seam is also what makes an offline mode the same code path as the
 * credentialed one: a unit suite hands the runner an in-memory port over
 * fixed orderings, an operator hands it one closing over a live search and
 * reranker, and the runner cannot tell.
 *
 * `id` names the configuration under test (`"search@rerank-v3.5"`) and is
 * the task id in the result cache key — bump it when the port's behaviour
 * changes, as with any {@link TaskDefinition}.
 *
 * @since 0.1.0
 */
export interface RetrievalPort<
  E = never,
  RIn = never,
  Golden extends RetrievalGolden = RetrievalGolden,
> {
  readonly id: string;
  /**
   * Handles for one query, best first, at most `limit` of them. `golden` is
   * the case the query came from, for per-case narrowing a query string
   * cannot carry (two cases may share a query and differ in filter).
   */
  readonly retrieve: (
    query: string,
    options: { readonly limit: number; readonly golden: Golden },
  ) => Effect.Effect<ReadonlyArray<string>, E, RIn>;
}

/**
 * A retrieval suite: a dataset of {@link RetrievalGolden}s (or a richer golden
 * extending it), the port under test, and the cutoff.
 *
 * @since 0.1.0
 */
export interface RetrievalSuite<
  GoldenE = never,
  GoldenR = never,
  PortE = never,
  PortR = never,
  Golden extends RetrievalGolden = RetrievalGolden,
> {
  readonly name: string;
  readonly dataset: Dataset.Dataset<Golden, GoldenE, GoldenR>;
  readonly port: RetrievalPort<PortE, PortR, Golden>;
  /** Page size, and the `k` every cutoff metric uses. */
  readonly k: number;
  /** Which ranking metrics to score, and any pass/fail thresholds. Default: all four, never failing. */
  readonly metrics?: Ranking.MetricsAtKOptions;
}

/**
 * A {@link Result.SuiteResult} over retrieval goldens plus its cross-query
 * aggregate. Each case's `taskOutputs` holds, per trial, the ranked page the
 * port returned (truncated to `k`) and how long the retrieval took.
 *
 * @since 0.1.0
 */
export interface RetrievalSuiteResult<
  Golden extends RetrievalGolden = RetrievalGolden,
> extends Result.SuiteResult<Golden, ReadonlyArray<string>> {
  /** Per-metric means across the queries that scored; see {@link Result.aggregate}. */
  readonly aggregate: Result.Aggregate;
}

/**
 * Runs a retrieval-ranking suite: every golden's query goes through the
 * port, with the golden itself for per-case narrowing (truncated to `k` — a
 * port that over-returns must not inflate recall), and the ranked handles are scored against the golden's graded
 * relevance by the requested {@link Ranking} metrics at `k`. Built on
 * {@link runSuite}, so trials, retry on retryable `AiError`s, caching (keyed
 * on the port's `id`) and reporters all apply; the result is the ordinary
 * per-case {@link Result.SuiteResult} — each case keeping its ranked page and
 * retrieval duration per trial in `taskOutputs` — plus a cross-query
 * {@link Result.aggregate}. The cache key hashes the whole golden, so two
 * cases sharing a query but differing in narrowing never share a cached page.
 *
 * A query whose retrieval fails is recorded as that case's `taskFailures`,
 * is excluded from every mean, and is counted in `aggregate.failedCases` —
 * never scored as a zero. A suite in which every query failed has an empty
 * `aggregate.metrics` and `passed: false`.
 *
 * Cases run **sequentially by default** (`caseConcurrency: 1`): a
 * retrieval suite is usually run against a live search plane, and
 * measuring it under a load pattern no user produces makes any latency the
 * port records meaningless. Pass `caseConcurrency` to change that.
 *
 * @since 0.1.0
 */
export const runRetrievalSuite = <
  GoldenE,
  GoldenR,
  PortE,
  PortR,
  ReporterR = never,
  Golden extends RetrievalGolden = RetrievalGolden,
>(
  suite: RetrievalSuite<GoldenE, GoldenR, PortE, PortR, Golden>,
  options: RunnerOptions<ReporterR> = {},
): Effect.Effect<
  RetrievalSuiteResult<Golden>,
  GoldenE,
  GoldenR | PortR | ReporterR | Cache.KeyValueStore.KeyValueStore
> =>
  runSuite(
    makeSuite({
      name: suite.name,
      dataset: suite.dataset,
      task: makeTask<Golden, ReadonlyArray<string>, PortE, PortR>({
        id: `${suite.port.id}@k=${suite.k}`,
        run: (golden) =>
          suite.port
            .retrieve(golden.query, { limit: suite.k, golden })
            .pipe(Effect.map((ranked) => ranked.slice(0, suite.k))),
      }),
      metrics: Ranking.metricsAtK(suite.k, suite.metrics ?? {}),
    }),
    { caseConcurrency: 1, ...options },
  ).pipe(Effect.map((result) => ({ ...result, aggregate: Result.aggregate(result) })));
