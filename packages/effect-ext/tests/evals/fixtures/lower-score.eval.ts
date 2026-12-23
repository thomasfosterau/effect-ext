/**
 * @copyright Thomas Foster
 *
 * A passing suite that scores less than `baseline.json` says it once did, for
 * the CLI's `--baseline` tests.
 *
 * @module tests/fixtures/lower-score.eval
 */

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Dataset, EvalFile, Metric, Runner, Scorer, Threshold } from "../../../src/evals/index.ts";

export default {
  suites: [
    Runner.makeSuite({
      name: "fixture-baseline",
      dataset: Dataset.fromArray("greetings", ["Bonjour"]),
      task: Runner.makeTask({
        id: "baseline@fixture",
        run: (golden: string) => Effect.succeed(golden),
      }),
      metrics: [
        Metric.makeMetric({
          name: "tone",
          scorer: Scorer.makeScorer({
            name: "tone",
            evaluate: () => Effect.succeed({ score: 0.5 }),
          }),
          threshold: Threshold.minScore(0.4),
        }),
      ],
    }),
  ],
  layer: Layer.empty,
} satisfies EvalFile.EvalFile;
