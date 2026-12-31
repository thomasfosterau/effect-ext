/**
 * `Usage` — the tokens a run used and what they cost. {@link Runner.runSuite}
 * collects every `LanguageModel` call a task or a metric makes;
 * {@link record} adds what it cannot see, such as an embedding request.
 *
 * @module Usage
 *
 * @copyright Thomas Foster
 *
 * @since 0.15.0
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { Telemetry } from "effect/ai";

/**
 * The tokens one model request used. A count the provider did not report is
 * left out, and counts as zero.
 *
 * @since 0.15.0
 */
export interface UsageRecord {
  readonly model?: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

/**
 * One model's share of a {@link UsageSummary}. `cost` is `None` when
 * {@link Pricing} has no price for the model.
 *
 * @since 0.15.0
 */
export interface ModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cost: Option.Option<number>;
}

/**
 * Total tokens and cost, and each model's share of them.
 *
 * `cost` is `None` when any of the models used has no price, so that a partial
 * cost is never read as the whole; `models` still has the ones that are known.
 *
 * @since 0.15.0
 */
export interface UsageSummary extends ModelUsage {
  /** Model id → its usage. Usage reported without a model id is under {@link UNKNOWN_MODEL}. */
  readonly models: Readonly<Record<string, ModelUsage>>;
}

/**
 * The {@link UsageSummary} key for usage reported without a model id.
 *
 * @since 0.15.0
 */
export const UNKNOWN_MODEL = "unknown";

/**
 * What a model charges per million tokens, in whichever currency you report.
 *
 * @since 0.15.0
 */
export interface Price {
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
}

/**
 * Looks up a model's {@link Price} by the id its responses carry, which is
 * often a dated one (`gpt-5-2025-08-07`). The default knows none, so a run
 * reports a cost only when you provide this.
 *
 * Every input token is charged at `inputPerMTok`: prompt-cache discounts are
 * not modelled.
 *
 * @since 0.15.0
 */
export const Pricing = Context.Reference<(model: string) => Option.Option<Price>>(
  "@thomasfosterau/effect-ext/evals/Usage/Pricing",
  { defaultValue: () => Option.none },
);

/** Receives what {@link record} is given; the default drops it. */
const Recorder = Context.Reference<(record: UsageRecord) => void>(
  "@thomasfosterau/effect-ext/evals/Usage/Recorder",
  { defaultValue: () => () => {} },
);

/**
 * Adds usage the runner cannot see to the task or metric being run: an
 * embedding, a reranker, or a model called without `effect/ai`. Outside a run
 * it does nothing. `LanguageModel` calls are already counted.
 *
 * **Example** (Counting an embedding request)
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Usage } from "@thomasfosterau/effect-ext/evals"
 *
 * const program = Effect.gen(function* () {
 *   const [, records] = yield* Usage.collect(
 *     Usage.record({ model: "embed-v4", inputTokens: 12 }),
 *   )
 *   return records // → [{ model: "embed-v4", inputTokens: 12 }]
 * })
 *
 * Effect.runSync(program)
 * ```
 *
 * @since 0.15.0
 */
export const record = (usage: UsageRecord): Effect.Effect<void> =>
  Effect.map(Recorder, (add) => {
    add(usage);
  });

type Transformed = Parameters<Telemetry.SpanTransformer>[0]["response"];

/** One record per finished response, under the model id its metadata carries. */
const recordsOf = (response: Transformed): ReadonlyArray<UsageRecord> => {
  const model = Array.findLast(response, (part) =>
    part.type === "response-metadata" ? Option.fromUndefinedOr(part.modelId) : Option.none(),
  );
  return Array.flatMap(response, (part) => {
    if (part.type !== "finish") return [];
    const { inputTokens, outputTokens } = part.usage;
    return [
      {
        ...Option.match(model, { onNone: () => undefined, onSome: (id) => ({ model: id }) }),
        inputTokens: inputTokens.total ?? inputTokens.uncached ?? 0,
        outputTokens: outputTokens.total ?? 0,
      },
    ];
  });
};

/**
 * Runs an effect and returns its result with the usage of every
 * `LanguageModel` call and every {@link record} inside it. An outer `collect`
 * still sees them all. Usage is lost if the effect fails, so apply
 * `Effect.result` first to keep it.
 *
 * It reads responses through `effect/ai`'s `CurrentSpanTransformer`, calling
 * the one already in context as well. A transformer captured when the model
 * was built is not called inside `collect`.
 *
 * **Example** (Collecting usage)
 *
 * ```ts
 * import { Effect, Option } from "effect"
 * import { Usage } from "@thomasfosterau/effect-ext/evals"
 *
 * const program = Usage.collect(
 *   Usage.record({ model: "m", inputTokens: 1_000_000 }).pipe(Effect.as("done")),
 * ).pipe(
 *   Effect.map(([result, records]) => [
 *     result, // → "done"
 *     Usage.summarize(records, () => Option.some({ inputPerMTok: 2, outputPerMTok: 8 })).cost, // → Some(2)
 *   ]),
 * )
 *
 * Effect.runSync(program)
 * ```
 *
 * @since 0.15.0
 */
export const collect = <A, E, RIn>(
  effect: Effect.Effect<A, E, RIn>,
): Effect.Effect<readonly [result: A, records: ReadonlyArray<UsageRecord>], E, RIn> =>
  Effect.gen(function* () {
    const outerRecorder = yield* Recorder;
    const outerTransformer = yield* Effect.serviceOption(Telemetry.CurrentSpanTransformer);
    const records: Array<UsageRecord> = [];
    const result = yield* effect.pipe(
      Effect.provideService(Recorder, (usage) => {
        records.push(usage);
        outerRecorder(usage);
      }),
      Effect.provideService(Telemetry.CurrentSpanTransformer, (options) => {
        records.push(...recordsOf(options.response));
        if (Option.isSome(outerTransformer)) outerTransformer.value(options);
      }),
    );

    return [result, records] as const;
  });

const sum = (values: ReadonlyArray<number>): number =>
  Array.reduce(values, 0, (result, value) => result + value);

/** The total of the models' usage, whose cost is known only if every model's is. */
const total = (models: Readonly<Record<string, ModelUsage>>): UsageSummary => {
  const entries = Record.values(models);
  return {
    inputTokens: sum(Array.map(entries, (entry) => entry.inputTokens)),
    outputTokens: sum(Array.map(entries, (entry) => entry.outputTokens)),
    cost: Array.isReadonlyArrayEmpty(entries)
      ? Option.none()
      : Option.map(Option.all(Array.map(entries, (entry) => entry.cost)), sum),
    models,
  };
};

/**
 * No usage.
 *
 * @since 0.15.0
 */
export const empty: UsageSummary = {
  inputTokens: 0,
  outputTokens: 0,
  cost: Option.none(),
  models: {},
};

/**
 * Adds summaries together, model by model.
 *
 * **Example** (Combining two summaries)
 *
 * ```ts
 * import { Option } from "effect"
 * import { Usage } from "@thomasfosterau/effect-ext/evals"
 *
 * const one = Usage.summarize([{ model: "a", inputTokens: 3 }], Option.none)
 * const two = Usage.summarize([{ model: "b", inputTokens: 4 }], Option.none)
 * Usage.combine([one, two]).inputTokens // → 7
 * ```
 *
 * @since 0.15.0
 */
export const combine = (summaries: ReadonlyArray<UsageSummary>): UsageSummary =>
  total(
    Array.reduce(summaries, Record.empty<string, ModelUsage>(), (models, summary) =>
      Record.union(models, summary.models, (left, right) => ({
        inputTokens: left.inputTokens + right.inputTokens,
        outputTokens: left.outputTokens + right.outputTokens,
        cost: Option.zipWith(left.cost, right.cost, (first, second) => first + second),
      })),
    ),
  );

/**
 * Totals records by model, and prices each with `pricing`.
 *
 * **Example** (Pricing a run)
 *
 * ```ts
 * import { Option } from "effect"
 * import { Usage } from "@thomasfosterau/effect-ext/evals"
 *
 * const summary = Usage.summarize(
 *   [{ model: "small", inputTokens: 500_000, outputTokens: 100_000 }],
 *   (model) =>
 *     model === "small" ? Option.some({ inputPerMTok: 1, outputPerMTok: 5 }) : Option.none(),
 * )
 * summary.cost // → Some(1)
 * ```
 *
 * @since 0.15.0
 */
export const summarize = (
  records: ReadonlyArray<UsageRecord>,
  pricing: (model: string) => Option.Option<Price>,
): UsageSummary =>
  total(
    Record.map(
      Array.groupBy(records, (usage) => usage.model ?? UNKNOWN_MODEL),
      (group, model) => {
        const inputTokens = sum(Array.map(group, (usage) => usage.inputTokens ?? 0));
        const outputTokens = sum(Array.map(group, (usage) => usage.outputTokens ?? 0));
        return {
          inputTokens,
          outputTokens,
          cost: Option.map(
            pricing(model),
            (price) =>
              (inputTokens * price.inputPerMTok + outputTokens * price.outputPerMTok) / 1_000_000,
          ),
        };
      },
    ),
  );

const formatTokens = (usage: ModelUsage): string =>
  `${usage.inputTokens} in / ${usage.outputTokens} out${Option.match(usage.cost, {
    onNone: () => "",
    onSome: (cost) => `, cost ${cost.toFixed(4)}`,
  })}`;

/**
 * A summary on one line: the total, then each model's share when there is
 * more than one.
 *
 * **Example** (Formatting a summary)
 *
 * ```ts
 * import { Option } from "effect"
 * import { Usage } from "@thomasfosterau/effect-ext/evals"
 *
 * Usage.format(Usage.summarize([{ model: "a", inputTokens: 3, outputTokens: 1 }], Option.none))
 * // → "3 in / 1 out (a)"
 * ```
 *
 * @since 0.15.0
 */
export const format = (usage: UsageSummary): string => {
  const models = Record.toEntries(usage.models);
  const [only] = models;
  if (only === undefined) return formatTokens(usage);
  const shares =
    models.length === 1
      ? only[0]
      : Array.map(models, ([model, share]) => `${model}: ${formatTokens(share)}`).join("; ");
  return `${formatTokens(usage)} (${shares})`;
};
