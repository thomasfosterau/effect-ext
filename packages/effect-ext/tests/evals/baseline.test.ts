/**
 * Unit tests for `Baseline`: what counts as a regression, how cases are paired
 * across runs, and that a report read back compares equal to the run it came
 * from.
 *
 * @module tests/baseline
 */

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import {
  Baseline,
  Cache,
  Dataset,
  Metric,
  Runner,
  Scorer,
  Threshold,
  Usage,
} from "../../src/evals/index.ts";
import * as Reporting from "../../src/evals/cli/Report.ts";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Record from "effect/Record";

const caseOf = (
  golden: Schema.Json,
  scores: Readonly<Record<string, number>>,
  failing: ReadonlyArray<string> = [],
): Baseline.CaseSummary => ({
  golden,
  isPassed: Array.isReadonlyArrayEmpty(failing),
  metrics: Record.toEntries(scores).map(([metric, mean]) => ({
    metric,
    isPassed: !failing.includes(metric),
    summary: Option.some({ mean }),
  })),
});

const run = (...cases: ReadonlyArray<Baseline.CaseSummary>): Baseline.RunSummary => [
  { suite: "s", cases },
];

const changes = (comparison: Baseline.Comparison) =>
  Record.fromEntries(comparison.metrics.map((metric) => [metric.metric, metric.change] as const));

/** What a drop from 0.8 to 0.7 is, at a tolerance. */
const dropAt = (tolerance: number) =>
  changes(
    Baseline.compare(run(caseOf("a", { m: 0.7 })), run(caseOf("a", { m: 0.8 })), { tolerance }),
  );

describe("Baseline.compare", () => {
  it("tells an improved, a regressed and an unchanged metric apart, and lists the cases", () => {
    const comparison = Baseline.compare(
      run(
        caseOf("a", { up: 0.9, down: 0.5, same: 1 }),
        caseOf("b", { up: 0.9, down: 0.9, same: 1 }),
      ),
      run(
        caseOf("a", { up: 0.5, down: 0.9, same: 1 }),
        caseOf("b", { up: 0.9, down: 0.8, same: 1 }),
      ),
    );
    expect(changes(comparison)).toEqual({ up: "Improved", down: "Regressed", same: "Unchanged" });
    expect(comparison.regressed).toBe(true);
    expect(comparison.metrics[1]?.regressions).toEqual([
      {
        label: "a",
        golden: "a",
        baseline: Option.some(0.9),
        current: Option.some(0.5),
        newlyFailing: false,
      },
    ]);
    expect(Baseline.format(comparison)).toBe(
      [
        "Baseline: REGRESSED (2 compared, 0 new, 0 missing)",
        "  Improved  s / up: 0.700 → 0.900",
        "  Regressed s / down: 0.850 → 0.700",
        "      scored lower: a (0.900 → 0.500)",
        "  Unchanged s / same: 1.000 → 1.000",
      ].join("\n"),
    );
  });

  it("allows a drop of exactly the tolerance", () => {
    expect(dropAt(0.1)).toEqual({ m: "Unchanged" });
    expect(dropAt(0.09)).toEqual({ m: "Regressed" });
  });

  it("is a regression when a case newly fails, though the mean rose", () => {
    const comparison = Baseline.compare(
      run(caseOf("a", { m: 0.4 }, ["m"]), caseOf("b", { m: 1 })),
      run(caseOf("a", { m: 0.6 }), caseOf("b", { m: 0.6 })),
    );
    expect(changes(comparison)).toEqual({ m: "Regressed" });
    expect(comparison.metrics[0]?.regressions.map((found) => found.newlyFailing)).toEqual([true]);
  });

  it("lists a metric that no longer scores as newly failing, outside the means", () => {
    const errored: Baseline.CaseSummary = {
      golden: "a",
      isPassed: false,
      metrics: [{ metric: "m", isPassed: false, summary: Option.none() }],
    };
    const comparison = Baseline.compare(run(errored), run(caseOf("a", { m: 0.6 })));
    expect(comparison.metrics[0]).toMatchObject({ change: "Regressed", current: Option.none() });
    expect(Baseline.format(comparison)).toContain("newly failing: a (0.600 → none)");
  });

  it("reports a case that fails for its task alone", () => {
    const comparison = Baseline.compare(
      run({ ...caseOf("a", { m: 1 }), isPassed: false }),
      run(caseOf("a", { m: 1 })),
    );
    expect(changes(comparison)).toEqual({ m: "Unchanged" });
    expect(comparison.regressed).toBe(true);
    expect(Baseline.format(comparison)).toContain("Regressed s: the task newly fails: a");
  });

  it("compares only the cases both runs have, whatever their order or key order", () => {
    const comparison = Baseline.compare(
      run(caseOf("new", { m: 0 }), caseOf({ id: "x", n: [1] }, { m: 1 })),
      run(caseOf("gone", { m: 1 }), caseOf({ n: [1], id: "x" }, { m: 1 })),
    );
    expect(comparison).toMatchObject({
      regressed: false,
      comparedCases: 1,
      newCases: 1,
      missingCases: 1,
    });
  });

  it("pairs repeated goldens in order", () => {
    const repeated = run(caseOf("a", { m: 0.2 }), caseOf("a", { m: 0.9 }));
    expect(Baseline.compare(repeated, repeated)).toMatchObject({
      regressed: false,
      comparedCases: 2,
    });
  });
});

/** How a regression names the case with this golden. */
const labelOf = (golden: Schema.Json) =>
  Baseline.compare(run(caseOf(golden, { m: 0 }, ["m"])), run(caseOf(golden, { m: 1 }))).metrics[0]
    ?.regressions[0]?.label;

describe("a case's label", () => {
  it("is the golden's name, id or input, else its JSON", () => {
    expect(labelOf({ name: "", id: "greeting-1", input: "Bonjour" })).toBe("greeting-1");
    expect(labelOf({ input: { text: "Bonjour" } })).toBe('{"input":{"text":"Bonjour"}}');
  });

  it("is one line of at most 80 characters", () => {
    expect(labelOf("two\n  lines")).toBe("two lines");
    expect(labelOf("é".repeat(81))).toBe(`${"é".repeat(79)}…`);
  });
});

describe("Baseline.parse", () => {
  it.effect("reads one suite's report, and refuses JSON that is not a report", () =>
    Effect.gen(function* () {
      const suite = '{ "suite": "s", "passed": true, "durationMillis": 1, "cases": [] }';
      expect(yield* Baseline.parse(suite)).toEqual([{ suite: "s", cases: [] }]);
      expect((yield* Effect.flip(Baseline.parse('{ "results": [] }')))._tag).toBe("SchemaError");
    }),
  );

  it("summarizes a golden JSON cannot hold by its text", () => {
    const [suite] = Baseline.summarize([
      {
        suite: "s",
        passed: true,
        durationMillis: 0,
        usage: Usage.empty,
        cases: [
          {
            golden: 10n,
            trials: 1,
            taskOutputs: [],
            taskFailures: [],
            metrics: [],
            passed: true,
            usage: Usage.empty,
          },
        ],
      },
    ]);
    expect(suite?.cases[0]?.golden).toBe("10");
  });

  it.effect("reads the CLI's report back as the run it came from", () =>
    Effect.gen(function* () {
      const result = yield* Runner.runSuite(
        Runner.makeSuite({
          name: "dates",
          dataset: Dataset.fromArray("dates", [{ when: DateTime.makeUnsafe(0), skip: undefined }]),
          task: Runner.makeTask({ id: "noop", run: () => Effect.succeed("") }),
          metrics: [
            Metric.makeMetric({
              name: "half",
              scorer: Scorer.makeScorer({
                name: "half",
                evaluate: () => Effect.succeed({ score: 0.5 }),
              }),
              threshold: Threshold.minScore(0),
            }),
          ],
        }),
      );
      let written = "";
      yield* Reporting.writeJsonReport("r.json", {
        ran: [{ file: "f", suites: [result] }],
        skipped: [],
        failed: [],
        passed: true,
      }).pipe(
        Effect.provideService(
          FileSystem.FileSystem,
          FileSystem.makeNoop({
            writeFileString: (_path, content) =>
              Effect.sync(() => {
                written = content;
              }),
          }),
        ),
      );
      const comparison = Baseline.compare(
        Baseline.summarize([result]),
        yield* Baseline.parse(written),
      );
      expect(comparison).toMatchObject({ regressed: false, comparedCases: 1, missingCases: 0 });
      expect(comparison.metrics[0]?.baseline).toEqual(Option.some(0.5));
    }).pipe(Effect.provide([Cache.layerMemory, Path.layer])),
  );
});
