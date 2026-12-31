/**
 * The CLI's own combined report: every executed suite result across every
 * matched file, plus the files skipped for missing credentials and the
 * files that failed to load. Distinct from {@link Reporter.Reporter}
 * (`../Reporter.ts`), which is scoped to a single `Result.SuiteResult` — a
 * `run` invocation spans many files and many suites, so it needs its own
 * aggregate shape and its own JSON writer.
 *
 * @module cli/Report
 *
 * @copyright Thomas Foster
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import * as Schema from "effect/Schema";
import type * as Baseline from "../Baseline.ts";
import { type FileOutcome, renderJunit } from "../internal/junit.ts";
import { renderMarkdown } from "../internal/markdown.ts";
import { appendStepSummary } from "../internal/stepSummary.ts";
import * as Result from "../Result.ts";

/** The default `--out` path, gitignored alongside the filesystem cache (`.effect-evals/`). */
export const DEFAULT_OUT_PATH = ".effect-evals/results.json";

/** The default `--junit-out` path. */
export const DEFAULT_JUNIT_PATH = ".effect-evals/junit.xml";

/** Every suite result from one successfully-loaded and executed eval file. */
export interface FileResult {
  readonly file: string;
  readonly suites: ReadonlyArray<Result.SuiteResult>;
}

/** An eval file whose `layer` failed to build with a `Config.ConfigError` — its suites did not run. */
export interface SkippedFile {
  readonly file: string;
  readonly suites: ReadonlyArray<string>;
  readonly reason: string;
}

/** An eval file that failed to load/validate, or whose suites failed for a reason other than missing config. */
export interface FailedFile {
  readonly file: string;
  readonly error: string;
}

/** The full result of a `run` invocation. */
export interface CliReport {
  readonly ran: ReadonlyArray<FileResult>;
  readonly skipped: ReadonlyArray<SkippedFile>;
  readonly failed: ReadonlyArray<FailedFile>;
  readonly passed: boolean;
}

/**
 * `JSON.stringify` with two-space indentation, as a codec. The replacer writes
 * a metric's `summary` as the summary itself, or `null` when it has none.
 */
const encodeReportJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Unknown, {
    replacer: Result.summaryReplacer,
    space: 2,
  }),
);

const writeReport = (
  path_: string,
  content: string,
): Effect.Effect<void, PlatformError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.dirname(path_);
    // `recursive: true` is already a no-op when `dir` exists — no need to check first.
    if (dir !== "." && dir !== "") yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(path_, content);
  });

const warnUnwritten =
  (path_: string) =>
  (error: PlatformError | Schema.SchemaError): Effect.Effect<void> =>
    Effect.logWarning(`effect-evals: failed to write ${path_}`, error);

/**
 * Writes `report` as JSON to `path_`, creating its parent directory if
 * needed. Never fails the run — mirrors `Reporter.json`'s own "a reporter
 * never fails the run" contract: a write failure logs a warning instead.
 */
export const writeJsonReport = (
  path_: string,
  report: CliReport,
): Effect.Effect<void, never, FileSystem.FileSystem | Path.Path> =>
  encodeReportJson(report).pipe(
    Effect.flatMap((content) => writeReport(path_, content)),
    Effect.catch(warnUnwritten(path_)),
  );

/** The files a report could not run or skipped, as the CI formats list them. */
const fileOutcomes = (report: CliReport): ReadonlyArray<FileOutcome> => [
  ...Array.map(report.failed, ({ file, error }) => ({
    file,
    outcome: "error" as const,
    message: error,
  })),
  ...Array.map(report.skipped, ({ file, reason }) => ({
    file,
    outcome: "skipped" as const,
    message: reason,
  })),
];

/** Every suite result in the report, in file order. */
export const suiteResults = (report: CliReport): ReadonlyArray<Result.SuiteResult> =>
  Array.flatMap(report.ran, (file) => file.suites);

/** Writes `report` as JUnit XML to `path_`, on the same terms as {@link writeJsonReport}. */
export const writeJunitReport = (
  path_: string,
  report: CliReport,
): Effect.Effect<void, never, FileSystem.FileSystem | Path.Path> =>
  writeReport(path_, renderJunit(suiteResults(report), fileOutcomes(report))).pipe(
    Effect.catch(warnUnwritten(path_)),
  );

/** Appends `report`, and its comparison with a baseline, to the GitHub Actions job summary. */
export const writeGithubSummary = (
  report: CliReport,
  comparison: Option.Option<Baseline.Comparison>,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  appendStepSummary(
    renderMarkdown(suiteResults(report), {
      files: fileOutcomes(report),
      ...Option.match(comparison, {
        onNone: () => undefined,
        onSome: (found) => ({ comparison: found }),
      }),
    }),
  );
