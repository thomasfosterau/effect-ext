/**
 * Unit tests for `Usage`: collecting tokens from `LanguageModel` calls, and
 * the totals `Runner.runSuite` puts on metrics, cases and suites.
 *
 * @module tests/usage
 */

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { AiError, LanguageModel, Telemetry } from "effect/ai";
import { Cache, Dataset, Metric, Runner, Scorer, Threshold, Usage } from "../../src/evals/index.ts";
import { describeLayerPerTest } from "./helpers/layerPerTest.ts";

const finish = (input: number, output: number) => ({
  type: "finish" as const,
  reason: "stop" as const,
  usage: { inputTokens: { total: input }, outputTokens: { total: output } },
});

/** A model that answers "ok" and reports 100 tokens in and 10 out, under `modelId` if given. */
const model = (modelId?: string) =>
  LanguageModel.make({
    generateText: () =>
      Effect.succeed([
        ...(modelId === undefined ? [] : [{ type: "response-metadata" as const, modelId }]),
        { type: "text" as const, text: "ok" },
        finish(100, 10),
      ]),
    streamText: () => Stream.make(finish(7, 3)),
  });

const ask = (modelId?: string) =>
  Effect.flatMap(model(modelId), (service) => service.generateText({ prompt: "hi" }));

const tokens = (usage?: Usage.UsageSummary) => [usage?.inputTokens, usage?.outputTokens];

describe("Usage.collect", () => {
  it.effect("collects generated and streamed responses, and what is recorded", () =>
    Effect.gen(function* () {
      const [, records] = yield* Usage.collect(
        Effect.gen(function* () {
          yield* ask("big");
          const service = yield* model();
          yield* Stream.runDrain(service.streamText({ prompt: "hi" }));
          yield* Usage.record({ model: "embed", inputTokens: 5 });
        }),
      );
      expect(records).toEqual([
        { model: "big", inputTokens: 100, outputTokens: 10 },
        { inputTokens: 7, outputTokens: 3 },
        { model: "embed", inputTokens: 5 },
      ]);
    }),
  );

  it.effect("shows an outer collect, and the transformer in context, each call once", () =>
    Effect.gen(function* () {
      let transformed = 0;
      const [[, inner], outer] = yield* Usage.collect(
        Usage.collect(Effect.andThen(ask("big"), Usage.record({ inputTokens: 1 }))),
      ).pipe(
        Effect.provideService(Telemetry.CurrentSpanTransformer, () => {
          transformed += 1;
        }),
      );
      expect(inner).toHaveLength(2);
      expect(outer).toEqual(inner);
      expect(transformed).toBe(1);
    }),
  );
});

describe("Usage.summarize", () => {
  it("counts what a provider left out as zero, and unnamed models together", () => {
    const summary = Usage.summarize([{ inputTokens: 2 }, { outputTokens: 3 }], Option.none);
    expect(summary.models).toEqual({
      [Usage.UNKNOWN_MODEL]: { inputTokens: 2, outputTokens: 3, cost: Option.none() },
    });
  });

  it("formats no usage, and one model without repeating its share", () => {
    expect(Usage.format(Usage.empty)).toBe("0 in / 0 out");
    expect(
      Usage.format(
        Usage.summarize([{ model: "a", inputTokens: 1_000_000 }], () =>
          Option.some({ inputPerMTok: 0.5, outputPerMTok: 1 }),
        ),
      ),
    ).toBe("1000000 in / 0 out, cost 0.5000 (a)");
  });

  it.effect("counts the uncached tokens when a provider gives no total, else zero", () =>
    Effect.gen(function* () {
      const service = yield* LanguageModel.make({
        generateText: () =>
          Effect.succeed([
            { ...finish(0, 0), usage: { inputTokens: { uncached: 4 }, outputTokens: {} } },
            { ...finish(0, 0), usage: { inputTokens: {}, outputTokens: {} } },
          ]),
        streamText: () => Stream.empty,
      });
      const [, records] = yield* Usage.collect(service.generateText({ prompt: "hi" }));
      expect(records).toEqual([
        { inputTokens: 4, outputTokens: 0 },
        { inputTokens: 0, outputTokens: 0 },
      ]);
    }),
  );
});

const suite = Runner.makeSuite({
  name: "usage",
  dataset: Dataset.fromArray("goldens", ["a", "b"]),
  task: Runner.makeTask({ id: "ask", run: () => Effect.as(ask("task-model"), "ok") }),
  metrics: [
    Metric.makeMetric({
      name: "judged",
      scorer: Scorer.makeScorer({
        name: "judged",
        evaluate: () => Effect.as(ask("judge-model"), { score: 1 }),
      }),
      threshold: Threshold.strict,
    }),
  ],
});

const prices = (model_: string): Option.Option<Usage.Price> =>
  model_ === "task-model"
    ? Option.some({ inputPerMTok: 10_000, outputPerMTok: 100_000 })
    : Option.some({ inputPerMTok: 0, outputPerMTok: 0 });

describeLayerPerTest(Cache.layerMemory)("Runner.runSuite — usage", (test) => {
  test.effect("totals a metric, a case and the suite, by model, over every trial", () =>
    Effect.gen(function* () {
      const result = yield* Runner.runSuite(suite, { trials: 3 });
      expect(tokens(result.cases[0]?.metrics[0]?.usage)).toEqual([300, 30]);
      expect(tokens(result.cases[0]?.usage)).toEqual([600, 60]);
      expect(tokens(result.usage)).toEqual([1200, 120]);
      expect(result.usage.models["judge-model"]?.inputTokens).toBe(600);
      expect(result.usage.cost).toEqual(Option.none());
    }),
  );

  test.effect("prices the run when Pricing is provided", () =>
    Effect.gen(function* () {
      const result = yield* Runner.runSuite(suite).pipe(
        Effect.provideService(Usage.Pricing, prices),
      );
      expect(result.cases[0]?.usage.cost).toEqual(Option.some(2));
      expect(result.usage.cost).toEqual(Option.some(4));
    }),
  );

  test.effect("counts nothing for a cached run", () =>
    Effect.gen(function* () {
      yield* Runner.runSuite(suite);
      const cached = yield* Runner.runSuite(suite);
      expect(cached.usage).toEqual(Usage.empty);
    }),
  );

  test.effect("counts the calls of failed attempts", () =>
    Effect.gen(function* () {
      const overloaded = AiError.make({
        module: "test",
        method: "run",
        reason: new AiError.InternalProviderError({ description: "overloaded" }),
      });
      const failing = Runner.makeSuite({
        ...suite,
        dataset: Dataset.fromArray("one", ["a"]),
        task: Runner.makeTask({
          id: "fails",
          run: () => Effect.andThen(ask("task-model"), Effect.fail(overloaded)),
        }),
      });
      const result = yield* Runner.runSuite(failing, { taskRetrySchedule: Schedule.recurs(2) });
      expect(result.cases[0]?.taskFailures).toHaveLength(1);
      expect(tokens(result.usage)).toEqual([300, 30]);
    }),
  );
});
