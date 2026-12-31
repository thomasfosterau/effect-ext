/**
 * `Reporter` — a named sink for a completed {@link Result.SuiteResult}.
 * {@link Runner.runSuite} invokes every reporter it's given after a suite
 * finishes; a reporter never fails the run — each implementation here
 * catches its own errors and logs a warning instead, so `report`'s error
 * channel is always `never`. A reporter's own dependencies (the JSON
 * reporter's `FileSystem`) are provided via `Layer`/`Effect.provide` at the
 * call site, exactly like a {@link Scorer.Scorer}'s judge model, so the
 * package's core depends on `effect` alone.
 *
 * `json`'s output is the {@link Result.SuiteResult} shape verbatim, `JSON.stringify`d:
 *
 * ```json
 * {
 *   "suite": "string",
 *   "passed": true,
 *   "durationMillis": 1234,
 *   "usage": { "inputTokens": 900, "outputTokens": 120, "models": { "<model id>": { "inputTokens": 900, "outputTokens": 120 } } },
 *   "cases": [
 *     {
 *       "golden": "<the golden, as-is>",
 *       "trials": 3,
 *       "passed": true,
 *       "taskOutputs": [{ "trial": 1, "output": "<the task's output>", "durationMillis": 412, "cached": false }],
 *       "taskFailures": [{ "trial": 2, "error": "<the task's typed error>" }],
 *       "metrics": [
 *         {
 *           "metric": "exact-match",
 *           "passed": true,
 *           "errorCount": 0,
 *           "summary": { "mean": 0.8, "variance": 0.01, "stddev": 0.1, "min": 0.7, "max": 0.9 },
 *           "trials": [
 *             { "_tag": "Scored", "trial": 1, "cached": false, "score": { "score": 0.8, "reason": "..." } },
 *             { "_tag": "Errored", "trial": 2, "cached": false, "error": "<the metric's typed error>" }
 *           ]
 *         }
 *       ]
 *     }
 *   ]
 * }
 * ```
 *
 * `summary` is `null` when every trial errored (no scores to summarize). Each
 * case and each metric also has a `usage` of the suite's shape, and every
 * `usage` and model has a `cost` when {@link Usage.Pricing} gives one.
 *
 * @module Reporter
 *
 * @copyright Thomas Foster
 *
 * @since 0.1.0
 */

import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { renderJunit } from "./internal/junit.ts";
import { renderMarkdown } from "./internal/markdown.ts";
import { appendStepSummary } from "./internal/stepSummary.ts";
import * as Result from "./Result.ts";
import * as Usage from "./Usage.ts";

/**
 * A named sink that consumes a completed suite's result; never fails.
 *
 * @since 0.1.0
 */
export interface Reporter<RIn = never> {
  readonly name: string;
  readonly report: (result: Result.SuiteResult) => Effect.Effect<void, never, RIn>;
}

/**
 * Constructs a {@link Reporter} from its name and report function.
 *
 * @since 0.1.0
 */
export const makeReporter = <RIn = never>(options: Reporter<RIn>): Reporter<RIn> => options;

const passFail = (passed: boolean): string => (passed ? "PASS" : "FAIL");

/**
 * Renders a {@link Result.SuiteResult} as a plain-text table: metric, score,
 * pass/fail, reason, spread, then the tokens used and their cost if known.
 *
 * @since 0.1.0
 */
export const formatTerminalTable = (result: Result.SuiteResult): string => {
  const header = `Suite: ${result.suite} — ${passFail(result.passed)} (${result.durationMillis}ms, ${result.cases.length} case${result.cases.length === 1 ? "" : "s"})`;
  const caseLines = Array.flatMap(result.cases, (caseResult, index) => [
    `  [${index}] ${passFail(caseResult.passed)} (${caseResult.trials} trial${caseResult.trials === 1 ? "" : "s"})`,
    ...Array.map(
      caseResult.taskFailures,
      (taskFailure) =>
        `      task failed (trial ${taskFailure.trial}): ${String(taskFailure.error)}`,
    ),
    ...Array.map(
      caseResult.metrics,
      (metric) =>
        `      ${metric.metric.padEnd(24)} ${passFail(metric.passed).padEnd(4)} ${Result.formatSpread(metric.summary).padEnd(40)} ${Result.lastReason(metric)}`,
    ),
  ]);
  const usageLines = Record.isEmptyReadonlyRecord(result.usage.models)
    ? []
    : [`  Tokens: ${Usage.format(result.usage)}`];
  return [header, ...caseLines, ...usageLines].join("\n");
};

/**
 * Writes {@link formatTerminalTable}'s output to stdout.
 *
 * @since 0.1.0
 */
export const terminal: Reporter = makeReporter({
  name: "terminal",
  report: (result) => Console.log(formatTerminalTable(result)),
});

/**
 * `JSON.stringify` with two-space indentation, as a codec. The replacer writes
 * a metric's `summary` as the summary itself, or `null` when it has none.
 */
const encodeSuiteResultJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Unknown, {
    replacer: Result.summaryReplacer,
    space: 2,
  }),
);

/**
 * Writes the full {@link Result.SuiteResult} as JSON to `path` — see this module's doc comment for the schema.
 *
 * @since 0.1.0
 */
export const json = (path: string): Reporter<FileSystem.FileSystem> =>
  makeReporter({
    name: "json",
    report: (result) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const content = yield* encodeSuiteResultJson(result);
        yield* fs.writeFileString(path, content);
      }).pipe(
        Effect.catch((error) => Effect.logWarning(`json reporter failed to write ${path}`, error)),
      ),
  });

/**
 * Writes the suite as JUnit XML, which most CI systems read, to `path`
 * (default `junit.xml`): one `testcase` per eval case. A case that missed a
 * threshold is a `failure`; one whose task or metric would not run is an
 * `error`.
 *
 * **Example** (Naming the report)
 *
 * ```ts
 * import { Reporter } from "@thomasfosterau/effect-ext/evals"
 *
 * Reporter.junit({ path: "reports/evals.xml" }).name // → "junit"
 * ```
 *
 * @since 0.15.0
 */
export const junit = (
  options: { readonly path?: string } = {},
): Reporter<FileSystem.FileSystem> => {
  const path = options.path ?? "junit.xml";
  return makeReporter({
    name: "junit",
    report: (result) =>
      FileSystem.FileSystem.pipe(
        Effect.flatMap((fs) => fs.writeFileString(path, renderJunit([result]))),
        Effect.catch((error) => Effect.logWarning(`junit reporter failed to write ${path}`, error)),
      ),
  });
};

/**
 * Appends the suite to the GitHub Actions job summary as Markdown: the metric
 * means, the tokens used, and each failure. Does nothing when
 * `GITHUB_STEP_SUMMARY` is not set.
 *
 * @since 0.15.0
 */
export const githubSummary: Reporter<FileSystem.FileSystem> = makeReporter({
  name: "github-summary",
  report: (result) => appendStepSummary(renderMarkdown([result])),
});
