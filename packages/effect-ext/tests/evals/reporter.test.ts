/**
 * Unit tests for `Reporter`: the terminal table formatter, `terminal`'s
 * stdout sink, and the `FileSystem`-backed writes of `json`, `junit` and
 * `githubSummary` (stubbed via `FileSystem.makeNoop` — no real disk I/O).
 *
 * @module tests/reporter
 */

import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as FileSystem from "effect/FileSystem";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import { Reporter, Result, Usage } from "../../src/evals/index.ts";

const parseJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const noUsageJson = { inputTokens: 0, outputTokens: 0, models: {} };

const passingSummary = { mean: 0.9, variance: 0.01, stddev: 0.1, min: 0.8, max: 1 };

const passingResult: Result.SuiteResult = {
  suite: "greetings",
  passed: true,
  durationMillis: 42,
  usage: Usage.empty,
  cases: [
    {
      golden: { input: "Bonjour" },
      trials: 2,
      passed: true,
      taskOutputs: [],
      taskFailures: [],
      usage: Usage.empty,
      metrics: [
        {
          metric: "exact-match",
          passed: true,
          errorCount: 0,
          usage: Usage.empty,
          summary: Option.some(passingSummary),
          trials: [
            { _tag: "Scored", trial: 1, cached: false, score: { score: 0.8, reason: "close" } },
            { _tag: "Scored", trial: 2, cached: true, score: { score: 1, reason: "exact" } },
          ],
        },
      ],
    },
  ],
};

describe("Reporter.formatTerminalTable", () => {
  it("renders the suite verdict, each case, and each metric row", () => {
    const table = Reporter.formatTerminalTable(passingResult);
    expect(table).toContain("greetings");
    expect(table).toContain("PASS");
    expect(table).toContain("exact-match");
    expect(table).toContain("exact");
  });

  it("surfaces task failures and errored metric trials", () => {
    const table = Reporter.formatTerminalTable({
      suite: "greetings",
      passed: false,
      durationMillis: 10,
      usage: Usage.empty,
      cases: [
        {
          golden: { input: "Bonjour" },
          trials: 1,
          passed: false,
          taskOutputs: [],
          taskFailures: [{ trial: 1, error: "boom" }],
          usage: Usage.empty,
          metrics: [
            {
              metric: "exact-match",
              passed: false,
              errorCount: 1,
              usage: Usage.empty,
              summary: Option.none(),
              trials: [{ _tag: "Errored", trial: 1, cached: false, error: "judge unavailable" }],
            },
          ],
        },
      ],
    });
    expect(table).toContain("FAIL");
    expect(table).toContain("boom");
    expect(table).toContain("judge unavailable");
  });
});

describe("Reporter.terminal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.live("logs the formatted table to stdout", () =>
    Effect.gen(function* () {
      const spy = vi.spyOn(console, "log").mockImplementation(() => {});
      yield* Reporter.terminal.report(passingResult);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]?.[0]).toContain("greetings");
    }),
  );
});

describe("Reporter.json", () => {
  it.effect("writes the result as JSON to the given path", () =>
    Effect.gen(function* () {
      const written: Array<{ path: string; content: string }> = [];
      const testFs = FileSystem.makeNoop({
        writeFileString: (path, content) =>
          Effect.sync(() => {
            written.push({ path, content });
          }),
      });

      yield* Reporter.json("./results.json")
        .report(passingResult)
        .pipe(Effect.provideService(FileSystem.FileSystem, testFs));

      expect(written.map((file) => file.path)).toEqual(["./results.json"]);
      // The summary is written as the summary itself, not as an `Option` envelope.
      expect(written.map((file) => parseJson(file.content))).toEqual([
        {
          ...passingResult,
          usage: noUsageJson,
          cases: [
            {
              ...passingResult.cases[0],
              usage: noUsageJson,
              metrics: [
                {
                  ...passingResult.cases[0]?.metrics[0],
                  summary: passingSummary,
                  usage: noUsageJson,
                },
              ],
            },
          ],
        },
      ]);
    }),
  );

  it.effect("writes an all-errored metric's summary as null, not an omitted key", () =>
    Effect.gen(function* () {
      const erroredResult: Result.SuiteResult = {
        suite: "greetings",
        passed: false,
        durationMillis: 5,
        usage: Usage.empty,
        cases: [
          {
            golden: { input: "Bonjour" },
            trials: 1,
            passed: false,
            taskOutputs: [],
            taskFailures: [],
            usage: Usage.empty,
            metrics: [
              {
                metric: "exact-match",
                passed: false,
                errorCount: 1,
                usage: Usage.empty,
                summary: Option.none(),
                trials: [{ _tag: "Errored", trial: 1, cached: false, error: "judge unavailable" }],
              },
            ],
          },
        ],
      };

      let written = "";
      const testFs = FileSystem.makeNoop({
        writeFileString: (_path, content) =>
          Effect.sync(() => {
            written = content;
          }),
      });

      yield* Reporter.json("./results.json")
        .report(erroredResult)
        .pipe(Effect.provideService(FileSystem.FileSystem, testFs));

      expect(parseJson(written)).toMatchObject({ cases: [{ metrics: [{ summary: null }] }] });
    }),
  );

  it.effect("logs a warning instead of failing when the write fails", () =>
    Effect.gen(function* () {
      const testFs = FileSystem.makeNoop({
        writeFileString: () =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "Unknown",
              module: "FileSystem",
              method: "writeFileString",
            }),
          ),
      });

      // Should not throw — the reporter's error channel is `never`.
      expect(
        yield* Reporter.json("./results.json")
          .report(passingResult)
          .pipe(Effect.provideService(FileSystem.FileSystem, testFs)),
      ).toBeUndefined();
    }),
  );
});

/** One case that passed, one that missed its threshold, and one whose task failed; all need escaping. */
const mixedResult: Result.SuiteResult = {
  suite: "greetings <beta>",
  passed: false,
  durationMillis: 1500,
  usage: Usage.summarize(
    [
      { model: "small", inputTokens: 1_000_000, outputTokens: 10 },
      { model: "judge", inputTokens: 5, outputTokens: 5 },
    ],
    (model) =>
      model === "small" ? Option.some({ inputPerMTok: 2, outputPerMTok: 0 }) : Option.none(),
  ),
  cases: [
    ...passingResult.cases,
    {
      golden: { name: 'say "hi" & | wave' },
      trials: 1,
      passed: false,
      taskOutputs: [{ trial: 1, output: "", durationMillis: 250, cached: false }],
      taskFailures: [],
      usage: Usage.empty,
      metrics: [
        {
          metric: "tone",
          passed: false,
          errorCount: 0,
          usage: Usage.empty,
          summary: Option.some(Result.summarize([0.2])),
          trials: [
            {
              _tag: "Scored",
              trial: 1,
              cached: false,
              score: { score: 0.2, reason: "too <curt>\u0001 | rude" },
            },
          ],
        },
      ],
    },
    {
      golden: 3,
      trials: 1,
      passed: false,
      taskOutputs: [],
      taskFailures: [{ trial: 1, error: "timeout" }],
      usage: Usage.empty,
      metrics: [],
    },
  ],
};

/** Runs a reporter over a file system that keeps each write, and returns the writes. */
const writesOf = (
  reporter: Reporter.Reporter<FileSystem.FileSystem>,
  env: Readonly<Record<string, string>> = {},
) =>
  Effect.gen(function* () {
    const writes: Array<{ path: string; content: string; flag: string }> = [];
    yield* reporter.report(mixedResult).pipe(
      Effect.provideService(
        FileSystem.FileSystem,
        FileSystem.makeNoop({
          writeFileString: (path, content, options) =>
            Effect.sync(() => {
              writes.push({ path, content, flag: options?.flag ?? "w" });
            }),
        }),
      ),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(env)),
    );

    return writes;
  });

describe("Reporter.junit", () => {
  it.effect("writes a testcase per eval case, telling a failure from an error", () =>
    Effect.gen(function* () {
      const [written] = yield* writesOf(Reporter.junit({ path: "out.xml" }));
      expect(written?.path).toBe("out.xml");
      expect(written?.content).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<testsuites tests="3" failures="1" errors="1" time="1.500">
  <testsuite name="greetings &lt;beta&gt;" tests="3" failures="1" errors="1" skipped="0" time="1.500">
    <testcase name="[0] Bonjour" classname="greetings &lt;beta&gt;" time="0.000">
      <system-out>exact-match: mean=0.900 stddev=0.100 [0.800, 1.000]</system-out>
    </testcase>
    <testcase name="[1] say &quot;hi&quot; &amp; | wave" classname="greetings &lt;beta&gt;" time="0.250">
      <failure message="failed tone">tone: mean=0.200 stddev=0.000 [0.200, 0.200] too &lt;curt&gt; | rude</failure>
      <system-out>tone: mean=0.200 stddev=0.000 [0.200, 0.200]</system-out>
    </testcase>
    <testcase name="[2] 3" classname="greetings &lt;beta&gt;" time="0.000">
      <error message="the task failed">task failed (trial 1): timeout</error>
      <system-out></system-out>
    </testcase>
  </testsuite>
</testsuites>
`);
    }),
  );

  it.effect("logs a warning instead of failing when the write fails", () =>
    Effect.gen(function* () {
      expect(
        yield* Reporter.junit()
          .report(passingResult)
          .pipe(Effect.provideService(FileSystem.FileSystem, FileSystem.makeNoop({}))),
      ).toBeUndefined();
    }),
  );
});

describe("Reporter.githubSummary", () => {
  it.effect("appends Markdown that a reason cannot break out of", () =>
    Effect.gen(function* () {
      const [written] = yield* writesOf(Reporter.githubSummary, {
        GITHUB_STEP_SUMMARY: "/tmp/summary",
      });
      expect(written).toMatchObject({ path: "/tmp/summary", flag: "a" });
      expect(written?.content).toContain("### ❌ greetings &lt;beta&gt;");
      expect(written?.content).toContain("1 of 3 cases passed in 1.5 s.");
      expect(written?.content).toContain("| exact-match | 0.900 | 1 |");
      expect(written?.content).toContain("| tone | 0.200 | too &lt;curt&gt;\u0001 &#124; rude |");
      expect(written?.content).toContain("| 3 | task, trial 1 | none | timeout |");
    }),
  );

  it.effect("logs a warning instead of failing when the write fails", () =>
    Effect.gen(function* () {
      expect(
        yield* Reporter.githubSummary
          .report(passingResult)
          .pipe(
            Effect.provideService(FileSystem.FileSystem, FileSystem.makeNoop({})),
            Effect.provideService(
              ConfigProvider.ConfigProvider,
              ConfigProvider.fromUnknown({ GITHUB_STEP_SUMMARY: "/tmp/summary" }),
            ),
          ),
      ).toBeUndefined();
    }),
  );

  it.effect("does nothing outside GitHub Actions", () =>
    Effect.gen(function* () {
      expect(yield* writesOf(Reporter.githubSummary)).toEqual([]);
    }),
  );
});

describe("reported usage", () => {
  it("names each model, and gives no total cost when one has no price", () => {
    expect(Reporter.formatTerminalTable(mixedResult)).toContain(
      "Tokens: 1000005 in / 15 out (small: 1000000 in / 10 out, cost 2.0000; judge: 5 in / 5 out)",
    );
  });

  it.effect("writes a cost to JSON only where it is known", () =>
    Effect.gen(function* () {
      const [written] = yield* writesOf(Reporter.json("out.json"));
      expect(parseJson(written?.content ?? "")).toHaveProperty("usage", {
        inputTokens: 1_000_005,
        outputTokens: 15,
        models: {
          small: { inputTokens: 1_000_000, outputTokens: 10, cost: 2 },
          judge: { inputTokens: 5, outputTokens: 5 },
        },
      });
    }),
  );
});
