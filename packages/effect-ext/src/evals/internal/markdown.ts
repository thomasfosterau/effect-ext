/** Suite results and a baseline comparison as GitHub-flavoured Markdown. Not part of the public API. */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import type * as Baseline from "../Baseline.ts";
import * as Result from "../Result.ts";
import * as Usage from "../Usage.ts";
import type { FileOutcome } from "./junit.ts";
import { caseLabel } from "./label.ts";

/** Text on one line that neither Markdown nor HTML can read as anything else. */
const escapeMarkdown = (text: string): string =>
  text
    .replace(/\s+/gu, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[\\`*_[\]|~#@]/gu, (character) => `&#${character.charCodeAt(0)};`);

const row = (cells: ReadonlyArray<string>): string => `| ${cells.join(" | ")} |`;

const table = (
  head: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): ReadonlyArray<string> =>
  Array.isReadonlyArrayEmpty(rows)
    ? []
    : ["", row(head), row(Array.map(head, () => "---")), ...Array.map(rows, row)];

const icon = (passed: boolean): string => (passed ? "✅" : "❌");

const score = (value: Option.Option<number>): string =>
  Option.match(value, { onNone: () => "none", onSome: (found) => found.toFixed(3) });

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

const failedCases = (result: Result.SuiteResult): ReadonlyArray<string> => {
  const rows = Array.flatMap(
    Array.filter(result.cases, (caseResult) => !caseResult.passed),
    (caseResult: Result.CaseResult): ReadonlyArray<ReadonlyArray<string>> => {
      const label = escapeMarkdown(caseLabel(caseResult));
      return [
        ...Array.map(caseResult.taskFailures, (failure) => [
          label,
          `task, trial ${failure.trial}`,
          "none",
          escapeMarkdown(String(failure.error)),
        ]),
        ...Array.map(
          Array.filter(caseResult.metrics, (metric) => !metric.passed),
          (metric) => [
            label,
            escapeMarkdown(metric.metric),
            score(Option.map(metric.summary, (summary) => summary.mean)),
            escapeMarkdown(Result.lastReason(metric)),
          ],
        ),
      ];
    },
  );
  return Array.isReadonlyArrayEmpty(rows)
    ? []
    : [
        "",
        "<details><summary>Failures</summary>",
        ...table(["Case", "Failed", "Score", "Reason"], rows),
        "",
        "</details>",
      ];
};

const renderSuite = (result: Result.SuiteResult): ReadonlyArray<string> => {
  const passed = Array.countBy(result.cases, (caseResult) => caseResult.passed);
  return [
    "",
    `### ${icon(result.passed)} ${escapeMarkdown(result.suite)}`,
    "",
    `${passed} of ${plural(result.cases.length, "case")} passed in ${(result.durationMillis / 1000).toFixed(1)} s.${
      Record.isEmptyReadonlyRecord(result.usage.models)
        ? ""
        : ` Tokens: ${escapeMarkdown(Usage.format(result.usage))}.`
    }`,
    ...table(
      ["Metric", "Mean", "Cases"],
      Array.map(Record.toEntries(Result.aggregate(result).metrics), ([metric, aggregate]) => [
        escapeMarkdown(metric),
        aggregate.mean.toFixed(3),
        String(aggregate.cases),
      ]),
    ),
    ...failedCases(result),
  ];
};

const renderComparison = (comparison: Baseline.Comparison): ReadonlyArray<string> => [
  "",
  `### ${icon(!comparison.regressed)} Compared with the baseline`,
  "",
  `${plural(comparison.comparedCases, "case")} compared, ${comparison.newCases} new, ${comparison.missingCases} missing.`,
  ...table(
    ["Suite", "Metric", "Baseline", "Now", "Change"],
    Array.map(comparison.metrics, (metric) => [
      escapeMarkdown(metric.suite),
      escapeMarkdown(metric.metric),
      score(metric.baseline),
      score(metric.current),
      metric.change,
    ]),
  ),
  ...table(
    ["Regressed case", "Metric", "Baseline", "Now", "Newly failing"],
    Array.flatMap(comparison.metrics, (metric) =>
      Array.map(metric.regressions, (regression) => [
        escapeMarkdown(regression.label),
        escapeMarkdown(metric.metric),
        score(regression.baseline),
        score(regression.current),
        regression.newlyFailing ? "yes" : "no",
      ]),
    ),
  ),
  ...table(
    ["Suite", "Case whose task newly fails"],
    Array.map(comparison.taskRegressions, (found) => [
      escapeMarkdown(found.suite),
      escapeMarkdown(found.label),
    ]),
  ),
];

export const renderMarkdown = (
  results: ReadonlyArray<Result.SuiteResult>,
  options: {
    readonly files?: ReadonlyArray<FileOutcome>;
    readonly comparison?: Baseline.Comparison;
  } = {},
): string =>
  [
    "## Evals",
    ...Array.flatMap(results, renderSuite),
    ...table(
      ["File", "Outcome", "Reason"],
      Array.map(options.files ?? [], (file) => [
        escapeMarkdown(file.file),
        file.outcome === "error" ? "did not run" : "skipped",
        escapeMarkdown(file.message),
      ]),
    ),
    ...(options.comparison === undefined ? [] : renderComparison(options.comparison)),
    "",
  ].join("\n");
