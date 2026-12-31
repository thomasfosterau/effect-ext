/**
 * The `run` command: translates parsed flags into a {@link Run.RunConfig},
 * runs {@link Run.runEvals}, and renders the result — skip/fail lines always
 * printed, the terminal table and/or JSON file gated by `--reporter` (both
 * by default). Sets `process.exitCode` (rather than failing the command
 * effect) when any executed suite misses its threshold, so a normal run
 * that fails still prints its full report instead of NodeRuntime's defect
 * trace.
 *
 * `--baseline` is read before anything runs: a bad path fails before it costs
 * a model call, and the run's own report may then overwrite the file.
 *
 * @module cli/RunCommand
 *
 * @copyright Thomas Foster
 */

import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as EffectResult from "effect/Result";
import { Command } from "effect/cli";
import * as Baseline from "../Baseline.ts";
import * as Reporter from "../Reporter.ts";
import * as Flags from "./Flags.ts";
import * as Report from "./Report.ts";
import * as Run from "./Run.ts";

const DEFAULT_REPORTERS = ["terminal", "json"] as const;

const failRun = Effect.sync(() => {
  process.exitCode = 1;
});

const readBaseline = (path: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.readFileString(path)),
    Effect.flatMap(Baseline.parse),
  );

export const runCommand = Command.make(
  "run",
  {
    globs: Flags.globs,
    trials: Flags.trials,
    concurrency: Flags.concurrency,
    force: Flags.force,
    reporter: Flags.reporter,
    filter: Flags.filter,
    out: Flags.out,
    junitOut: Flags.junitOut,
    baseline: Flags.baseline,
    tolerance: Flags.tolerance,
    failOnRegression: Flags.failOnRegression,
  },
  (config) =>
    Effect.gen(function* () {
      if (config.failOnRegression && Option.isNone(config.baseline)) {
        yield* Console.error("FAIL  --fail-on-regression needs --baseline <file>");
        yield* failRun;
        return;
      }
      const baseline = yield* Effect.result(
        Effect.transposeOption(Option.map(config.baseline, readBaseline)),
      );
      if (EffectResult.isFailure(baseline)) {
        yield* Console.error(`FAIL  could not read the baseline: ${baseline.failure.message}`);
        yield* failRun;
        return;
      }

      // `config` has extra fields (`reporter`, `out`) beyond `Run.RunConfig` —
      // fine to pass as-is since it's a variable, not an object literal
      // (TypeScript only excess-property-checks literals), and keeps this
      // handler from having to restate RunConfig's field list by hand.
      const report = yield* Run.runEvals(config);

      const comparison = Option.map(baseline.success, (run) =>
        Baseline.compare(Baseline.summarize(Report.suiteResults(report)), run, {
          tolerance: config.tolerance,
        }),
      );

      const reporters = Array.isReadonlyArrayNonEmpty(config.reporter)
        ? config.reporter
        : DEFAULT_REPORTERS;

      yield* Effect.forEach(
        report.skipped,
        (skip) => Console.log(`SKIP  ${skip.file} — ${skip.suites.join(", ")} (${skip.reason})`),
        { concurrency: 1, discard: true },
      );
      yield* Effect.forEach(
        report.failed,
        (failure) => Console.log(`FAIL  ${failure.file} — ${failure.error}`),
        { concurrency: 1, discard: true },
      );

      if (reporters.includes("terminal")) {
        yield* Effect.forEach(
          Report.suiteResults(report),
          (suiteResult) => Console.log(Reporter.formatTerminalTable(suiteResult)),
          { concurrency: 1, discard: true },
        );
      }

      if (reporters.includes("json")) {
        yield* Report.writeJsonReport(config.out, report);
      }

      if (reporters.includes("junit")) {
        yield* Report.writeJunitReport(config.junitOut, report);
      }
      if (reporters.includes("github")) {
        yield* Report.writeGithubSummary(report, comparison);
      }

      if (Option.isSome(comparison)) yield* Console.log(Baseline.format(comparison.value));

      const regressed = Option.exists(comparison, (found) => found.regressed);
      if (!report.passed || (config.failOnRegression && regressed)) yield* failRun;
    }),
).pipe(Command.withDescription("Discover and run *.eval.ts suites"));
