/** Suite results as JUnit XML, in the element order Jenkins' schema asks for. Not part of the public API. */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { escapeXml, element, XML_DECLARATION } from "../../internal/xml.ts";
import * as Result from "../Result.ts";
import { caseLabel } from "./label.ts";

/** A test case that did not come from a case result: a file that was skipped, or that would not run. */
export interface FileOutcome {
  readonly file: string;
  readonly outcome: "skipped" | "error";
  readonly message: string;
}

interface Suite {
  readonly name: string;
  readonly tests: number;
  readonly failures: number;
  readonly errors: number;
  readonly skipped: number;
  readonly seconds: number;
  readonly cases: ReadonlyArray<string>;
}

const seconds = (millis: number): string => (millis / 1000).toFixed(3);

const problem = (tag: "failure" | "error", message: string, detail: string): string =>
  `<${tag} message="${escapeXml(message)}">${escapeXml(detail)}</${tag}>`;

/** Why a case failed, or nothing: an `error` when something would not run, else a `failure`. */
const caseProblem = (
  result: Result.CaseResult,
): Option.Option<{ readonly tag: "failure" | "error"; readonly xml: string }> => {
  if (result.passed) return Option.none();
  const missed = Array.filter(result.metrics, (metric) => !metric.passed);
  const lines = [
    ...Array.map(
      result.taskFailures,
      (failure) => `task failed (trial ${failure.trial}): ${String(failure.error)}`,
    ),
    ...Array.map(
      missed,
      (metric) =>
        `${metric.metric}: ${Result.formatSpread(metric.summary)} ${Result.lastReason(metric)}`,
    ),
  ];
  const errored =
    Array.isReadonlyArrayNonEmpty(result.taskFailures) ||
    Array.some(missed, (metric) => metric.errorCount > 0);
  const tag = errored ? "error" : "failure";
  const message = Array.isReadonlyArrayNonEmpty(result.taskFailures)
    ? "the task failed"
    : `failed ${Array.map(missed, (metric) => metric.metric).join(", ")}`;
  return Option.some({ tag, xml: problem(tag, message, lines.join("\n")) });
};

const caseMillis = (result: Result.CaseResult): number =>
  Array.reduce(result.taskOutputs, 0, (total, output) => total + output.durationMillis);

const testCase = (options: {
  readonly name: string;
  readonly suite: string;
  readonly millis: number;
  readonly body: ReadonlyArray<string>;
}): string =>
  [
    `    <testcase name="${escapeXml(options.name)}" classname="${escapeXml(options.suite)}" time="${seconds(options.millis)}">`,
    ...Array.map(options.body, (line) => `      ${line}`),
    "    </testcase>",
  ].join("\n");

const suiteOf = (result: Result.SuiteResult): Suite => {
  const problems = Array.map(result.cases, caseProblem);
  const count = (tag: "failure" | "error"): number =>
    Array.countBy(problems, (found) => Option.exists(found, (entry) => entry.tag === tag));
  return {
    name: result.suite,
    tests: result.cases.length,
    failures: count("failure"),
    errors: count("error"),
    skipped: 0,
    seconds: result.durationMillis / 1000,
    cases: Array.map(Array.zip(result.cases, problems), ([caseResult, found], index) =>
      testCase({
        name: `[${index}] ${caseLabel(caseResult)}`,
        suite: result.suite,
        millis: caseMillis(caseResult),
        body: [
          ...Array.map(Option.toArray(found), (entry) => entry.xml),
          element(
            "system-out",
            Array.map(
              caseResult.metrics,
              (metric) => `${metric.metric}: ${Result.formatSpread(metric.summary)}`,
            ).join("\n"),
          ),
        ],
      }),
    ),
  };
};

const suiteOfFile = ({ file, outcome, message }: FileOutcome): Suite => ({
  name: file,
  tests: 1,
  failures: 0,
  errors: outcome === "error" ? 1 : 0,
  skipped: outcome === "skipped" ? 1 : 0,
  seconds: 0,
  cases: [
    testCase({
      name: file,
      suite: file,
      millis: 0,
      body: [
        outcome === "error"
          ? problem("error", "the file did not run", message)
          : `<skipped message="${escapeXml(message)}"/>`,
      ],
    }),
  ],
});

const renderSuite = (suite: Suite): string =>
  [
    `  <testsuite name="${escapeXml(suite.name)}" tests="${suite.tests}" failures="${suite.failures}" errors="${suite.errors}" skipped="${suite.skipped}" time="${suite.seconds.toFixed(3)}">`,
    ...suite.cases,
    "  </testsuite>",
  ].join("\n");

const total = (
  suites: ReadonlyArray<Suite>,
  key: "tests" | "failures" | "errors" | "seconds",
): number => Array.reduce(suites, 0, (sum, suite) => sum + suite[key]);

export const renderJunit = (
  results: ReadonlyArray<Result.SuiteResult>,
  files: ReadonlyArray<FileOutcome> = [],
): string => {
  const suites = Array.appendAll(Array.map(results, suiteOf), Array.map(files, suiteOfFile));
  return [
    XML_DECLARATION,
    `<testsuites tests="${total(suites, "tests")}" failures="${total(suites, "failures")}" errors="${total(suites, "errors")}" time="${total(suites, "seconds").toFixed(3)}">`,
    ...Array.map(suites, renderSuite),
    "</testsuites>",
    "",
  ].join("\n");
};
