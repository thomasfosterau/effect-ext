/**
 * Defines the provider-neutral service for text classification.
 *
 * A `ClassifierModel` assigns one or more labels to each input text with a
 * confidence score — the sibling of `LanguageModel` and `EmbeddingModel` from
 * `effect/ai` (which has no classifier module yet). It supports
 * single- and multi-label classification, optional caller-supplied label sets,
 * and optional example-shot classification, and represents provider failures as
 * `AiError` values.
 *
 * The shape mirrors `EmbeddingModel`: a provider supplies one `classify`
 * function through {@link make}, provider results are validated (one
 * classification per input, finite scores, labels drawn from the caller's set
 * when one was given) and normalised to descending score order.
 * {@link fromLanguageModel} backs the service with any `LanguageModel` through
 * structured-output prompting.
 *
 * **Gotchas**
 *
 * - `classify` with an empty `inputs` array returns an empty response without
 *   invoking the provider.
 * - Each classification's `classes` are returned sorted by descending `score`
 *   regardless of provider ordering.
 *
 * @since 0.1.0
 */

import * as Order from "effect/Order";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { AiError, Decision, DecisionModel, LanguageModel, Response } from "effect/ai";

/**
 * Brand carried by every `ClassifierModel` service built with {@link make}.
 *
 * @category type IDs
 *
 * @since 0.11.0
 */
export const TypeId = "~@thomasfosterau/effect-ext/ClassifierModel";

/**
 * The type of {@link TypeId}.
 *
 * @category type IDs
 *
 * @since 0.11.0
 */
export type TypeId = typeof TypeId;

/**
 * Service tag for classifier model operations.
 *
 * **When to use**
 *
 * Use to retrieve or provide the classifier model service for an `Effect`
 * program that assigns labels to text.
 *
 * @see {@link Service} for the service contract provided by this tag
 * @see {@link make} for constructing a classifier model service from a provider
 * @see {@link fromLanguageModel} for backing the service with a `LanguageModel`
 *
 * @category services
 *
 * @since 0.1.0
 */
export class ClassifierModel extends Context.Service<ClassifierModel, Service>()(
  "@thomasfosterau/effect-ext/ClassifierModel",
) {}

/**
 * Represents token usage metadata for a classify operation.
 *
 * **Details**
 *
 * `inputTokens` is `undefined` when the provider does not report usage or when
 * the empty input short-circuit bypassed the provider.
 *
 * @category models
 *
 * @since 0.1.0
 */
export class ClassifierUsage extends Schema.Class<
  ClassifierUsage,
  { readonly brand: unique symbol }
>("@thomasfosterau/effect-ext/ClassifierModel/ClassifierUsage")({
  inputTokens: Schema.optional(Schema.Finite),
}) {}

/**
 * One candidate label with the confidence the model assigned to it.
 *
 * @category models
 *
 * @since 0.1.0
 */
export class ClassScore extends Schema.Class<ClassScore, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/ClassifierModel/ClassScore",
)({
  /** The candidate label. */
  label: Schema.String,
  /** Confidence that the input belongs to `label`; higher is more confident. */
  score: Schema.Finite,
}) {}

/**
 * Classification of a single input: its candidate classes sorted by descending
 * score.
 *
 * @see {@link ClassScore} for the individual label/score pairs
 *
 * @category models
 *
 * @since 0.1.0
 */
export class Classification extends Schema.Class<Classification, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/ClassifierModel/Classification",
)({
  classes: Schema.Array(ClassScore),
}) {}

/**
 * Response for a batch classify request containing per-input classifications
 * and usage metadata.
 *
 * **Details**
 *
 * `classifications` preserves input order, and `usage` carries token metadata
 * for the operation.
 *
 * @see {@link Classification} for individual classifications
 * @see {@link ClassifierUsage} for token usage metadata
 *
 * @category models
 *
 * @since 0.1.0
 */
export class ClassifyResponse extends Schema.Class<
  ClassifyResponse,
  { readonly brand: unique symbol }
>("@thomasfosterau/effect-ext/ClassifierModel/ClassifyResponse")({
  classifications: Schema.Array(Classification),
  usage: ClassifierUsage,
  /** Provider-specific response metadata (request ids and the like), keyed by provider. */
  metadata: Schema.optional(Response.ProviderMetadata),
}) {}

/**
 * A labelled example used for example-shot classification.
 *
 * @category options
 *
 * @since 0.1.0
 */
export interface ClassifyExample {
  readonly text: string;
  readonly label: string;
}

/**
 * Caller-facing input options for a classify request.
 *
 * @category options
 *
 * @since 0.1.0
 */
export interface ClassifyOptions {
  /** The texts to classify. */
  readonly inputs: ReadonlyArray<string>;
  /** Restrict classification to this label set (open-set when omitted). */
  readonly labels?: ReadonlyArray<string>;
  /** Allow more than one label per input when `true`. */
  readonly multiLabel?: boolean;
  /** Example-shot pairs guiding the classification. */
  readonly examples?: ReadonlyArray<ClassifyExample>;
}

/**
 * Provider input options for classify requests.
 *
 * @category options
 *
 * @since 0.1.0
 */
export interface ProviderOptions {
  readonly inputs: ReadonlyArray<string>;
  readonly labels?: ReadonlyArray<string>;
  readonly multiLabel: boolean;
  readonly examples?: ReadonlyArray<ClassifyExample>;
}

/**
 * Provider response contract consumed by {@link make}.
 *
 * @category models
 *
 * @since 0.1.0
 */
export interface ProviderResponse {
  readonly classifications: ReadonlyArray<{
    readonly classes: ReadonlyArray<{ readonly label: string; readonly score: number }>;
  }>;
  readonly usage: { readonly inputTokens: number | undefined };
  readonly metadata?: Response.ProviderMetadata | undefined;
}

/**
 * Defines the service interface for classifier operations.
 *
 * @category models
 *
 * @since 0.1.0
 */
export interface Service {
  readonly [TypeId]: TypeId;
  readonly classify: (options: ClassifyOptions) => Effect.Effect<ClassifyResponse, AiError.AiError>;
}

const invalidProviderResponse = (description: string): AiError.AiError =>
  AiError.make({
    module: "ClassifierModel",
    method: "classify",
    reason: new AiError.InvalidOutputError({ description }),
  });

const emptyResponse = (): ClassifyResponse =>
  new ClassifyResponse({
    classifications: [],
    usage: new ClassifierUsage({ inputTokens: undefined }),
  });

/** Highest-scoring class first. */
const byScoreDescending: Order.Order<ClassScore> = Order.flip(
  Order.mapInput(Order.Number, (cls: ClassScore) => cls.score),
);

/**
 * Validates a provider response against the request it answered and normalises
 * each classification to descending score order.
 */
const mapProviderResponse = (
  inputCount: number,
  labels: Option.Option<ReadonlyArray<string>>,
  response: ProviderResponse,
): Effect.Effect<ClassifyResponse, AiError.AiError> => {
  if (response.classifications.length !== inputCount) {
    return Effect.fail(
      invalidProviderResponse(
        `Provider returned ${response.classifications.length} classifications but expected ${inputCount}`,
      ),
    );
  }
  const invalid = Array.findFirst(response.classifications, (classification) =>
    Array.findFirst(classification.classes, (cls) =>
      !Number.isFinite(cls.score)
        ? Option.some(`Provider returned a non-finite score ${cls.score} for label '${cls.label}'`)
        : Option.exists(labels, (allowed) => !Array.contains(allowed, cls.label))
          ? Option.some(
              `Provider returned label '${cls.label}' which is not in the requested label set`,
            )
          : Option.none(),
    ),
  );
  if (Option.isSome(invalid)) {
    return Effect.fail(invalidProviderResponse(invalid.value));
  }
  const classifications = Array.map(
    response.classifications,
    (classification) =>
      new Classification({
        classes: Array.sort(
          classification.classes.map(
            (cls) => new ClassScore({ label: cls.label, score: cls.score }),
          ),
          byScoreDescending,
        ),
      }),
  );
  return Effect.succeed(
    new ClassifyResponse({
      classifications,
      usage: new ClassifierUsage({ inputTokens: response.usage.inputTokens }),
      metadata: response.metadata,
    }),
  );
};

/**
 * Creates a `ClassifierModel` service from a provider classify implementation —
 * the analogue of `EmbeddingModel.make`.
 *
 * **Details**
 *
 * Provider responses are interpreted positionally and must contain exactly one
 * classification for each requested input; every score must be finite, and when
 * the caller supplied `labels`, every returned label must belong to that set.
 * Violations fail with `AiError.InvalidOutputError`. `classify` with no inputs
 * returns an empty response without calling the provider.
 *
 * @see {@link Service} for the service shape returned by this constructor
 * @see {@link ProviderOptions} for the input passed to the provider implementation
 * @see {@link ProviderResponse} for the provider response contract consumed by this constructor
 *
 * @category constructors
 *
 * @since 0.1.0
 */
export const make = (params: {
  readonly classify: (options: ProviderOptions) => Effect.Effect<ProviderResponse, AiError.AiError>;
}): Effect.Effect<Service> =>
  Effect.sync(() =>
    ClassifierModel.of({
      [TypeId]: TypeId,
      classify: (options) =>
        (Array.isReadonlyArrayEmpty(options.inputs)
          ? Effect.succeed(emptyResponse())
          : params
              .classify({ ...options, multiLabel: options.multiLabel ?? false })
              .pipe(
                Effect.flatMap((response) =>
                  mapProviderResponse(
                    options.inputs.length,
                    Option.fromUndefinedOr(options.labels),
                    response,
                  ),
                ),
              )
        ).pipe((effect) =>
          Effect.withSpan(effect, "ClassifierModel.classify", {
            attributes: { "gen_ai.operation.name": "classify" },
            captureStackTrace: false,
          }),
        ),
    }),
  );

const StructuredClassification = Schema.Struct({
  classes: Schema.Array(
    Schema.Struct({
      label: Schema.String,
      score: Schema.Finite,
    }),
  ),
});

const StructuredClassifyResult = Schema.Struct({
  classifications: Schema.Array(StructuredClassification),
});

/** Quotes a text for the prompt exactly as `JSON.stringify` would. */
const encodeJsonString = Schema.encodeSync(Schema.fromJsonString(Schema.String));

const buildClassifyPrompt = (options: ProviderOptions): string => {
  const lines: Array<string> = [
    "You are a precise text classifier. Classify each input text.",
    options.multiLabel
      ? "Each input may belong to more than one label."
      : "Assign the single best label to each input.",
  ];
  if (options.labels !== undefined) {
    lines.push(`Choose only from these labels: ${options.labels.join(", ")}.`);
  } else {
    lines.push("Choose concise, descriptive labels.");
  }
  if (options.examples !== undefined && Array.isReadonlyArrayNonEmpty(options.examples)) {
    lines.push(
      "Examples:",
      ...Array.map(
        options.examples,
        (example) => `- ${encodeJsonString(example.text)} => ${example.label}`,
      ),
    );
  }
  lines.push(
    "Return one classification per input, in the same order. Each classification lists candidate labels with a confidence score between 0 and 1.",
  );
  lines.push("Inputs:");
  options.inputs.forEach((input, index) => {
    lines.push(`${index + 1}. ${encodeJsonString(input)}`);
  });
  return lines.join("\n");
};

/**
 * Backs a {@link ClassifierModel} with any `LanguageModel` through
 * structured-output prompting.
 *
 * **When to use**
 *
 * Use when a dedicated classification endpoint is unavailable but a
 * `LanguageModel` is: the model is prompted to classify each input, and its
 * structured output flows through the same {@link make} validation path as a
 * native provider.
 *
 * **Details**
 *
 * The `LanguageModel` is drawn from context at construction time. Each
 * `classify` call issues one `LanguageModel.generateObject` request whose schema
 * is the classification contract; the decoded value is validated and normalised
 * identically to a native classifier.
 *
 * @see {@link make} for the validation path this adapter reuses
 *
 * @category constructors
 *
 * @since 0.1.0
 */
export const fromLanguageModel: Effect.Effect<Service, never, LanguageModel.LanguageModel> =
  LanguageModel.LanguageModel.pipe(
    Effect.flatMap((languageModel) =>
      make({
        classify: (options) =>
          languageModel
            .generateObject({
              prompt: buildClassifyPrompt(options),
              objectName: "classification",
              schema: StructuredClassifyResult,
            })
            .pipe(
              Effect.map((response): ProviderResponse => ({
                classifications: response.value.classifications,
                usage: { inputTokens: undefined },
              })),
            ),
      }),
    ),
  );

const decisionInstructions = (examples: ReadonlyArray<ClassifyExample> | undefined): string =>
  Array.join(
    [
      "Choose the label that best fits the input text.",
      ...(examples === undefined || Array.isReadonlyArrayEmpty(examples)
        ? []
        : [
            "Examples:",
            ...Array.map(
              examples,
              (example) => `- ${encodeJsonString(example.text)} => ${example.label}`,
            ),
          ]),
    ],
    "\n",
  );

const decisionDefinition = (
  labels: ReadonlyArray<string>,
  examples?: ReadonlyArray<ClassifyExample>,
) =>
  Effect.try({
    try: () =>
      Decision.make({
        input: Schema.String,
        decisions: {
          label: Decision.classify({
            instructions: decisionInstructions(examples),
            criteria: Record.fromEntries(Array.map(labels, (label) => [label, null] as const)),
          }),
        },
      }),
    catch: (cause) =>
      AiError.make({
        module: "ClassifierModel",
        method: "classify",
        reason: new AiError.InvalidUserInputError({
          description: `A decision model needs at least two distinct labels: ${String(cause)}`,
        }),
      }),
  });

/**
 * Backs a {@link ClassifierModel} with an `effect/ai` `DecisionModel`.
 *
 * **When to use**
 *
 * Use when the classifier is a `DecisionModel` (a Workers AI decision model,
 * say) and the code that calls it speaks `ClassifierModel`. A `DecisionModel`
 * answers one closed question about one input; `ClassifierModel` classifies a
 * batch of texts against a label set, so this adapter asks one `Classify`
 * decision per input.
 *
 * **Details**
 *
 * `labels` is the default label set; a call's own `labels` replaces it. Each
 * classification lists every label with the decision's probability as its
 * score, so `multiLabel` reads the same scores. `examples` are added to the
 * decision's instructions. Fewer than two distinct labels fail with
 * `AiError.InvalidUserInputError`.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import { DecisionModel } from "effect/ai";
 * import { ClassifierModel } from "@thomasfosterau/effect-ext";
 *
 * const decisions = Layer.effect(
 *   DecisionModel.DecisionModel,
 *   DecisionModel.make({
 *     decide: () =>
 *       Effect.succeed({
 *         answers: {
 *           label: {
 *             _tag: "Classify",
 *             label: "positive",
 *             probabilities: { positive: 0.9, negative: 0.1 },
 *           },
 *         },
 *         usage: { inputTokens: 4, outputTokens: 1 },
 *       }),
 *   }),
 * );
 *
 * const response = Effect.runSync(
 *   ClassifierModel.classify({ inputs: ["Love it"] }).pipe(
 *     Effect.provide(
 *       ClassifierModel.fromDecisionModel(["positive", "negative"]).pipe(Layer.provide(decisions)),
 *     ),
 *   ),
 * );
 * assert.strictEqual(response.classifications[0]?.classes[0]?.label, "positive");
 * ```
 *
 * @see {@link fromLanguageModel} for a `LanguageModel`-backed classifier
 *
 * @category constructors
 *
 * @since 0.11.0
 */
export const fromDecisionModel = (
  labels: ReadonlyArray<string>,
): Layer.Layer<ClassifierModel, never, DecisionModel.DecisionModel> =>
  Layer.effect(
    ClassifierModel,
    Effect.gen(function* () {
      const decisions = yield* DecisionModel.DecisionModel;
      return yield* make({
        classify: Effect.fnUntraced(function* (options) {
          const definition = yield* decisionDefinition(options.labels ?? labels, options.examples);
          const responses = yield* Effect.forEach(
            options.inputs,
            (input) => decisions.decide(definition, { input }),
            { concurrency: 1 },
          );

          const reported = Array.getSomes(
            Array.map(responses, (response) => Option.fromUndefinedOr(response.usage.inputTokens)),
          );
          return {
            classifications: Array.map(responses, (response) => ({
              classes: Array.map(
                Record.toEntries(response.answers.label.probabilities),
                ([label, score]) => ({
                  label,
                  score,
                }),
              ),
            })),
            usage: {
              inputTokens: Array.isReadonlyArrayEmpty(reported)
                ? undefined
                : Array.reduce(reported, 0, (sum, tokens) => sum + tokens),
            },
          };
        }),
      });
    }),
  );

/**
 * Whether `input` is a `ClassifierModel` service built with {@link make}.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import { ClassifierModel } from "@thomasfosterau/effect-ext";
 *
 * assert.ok(!ClassifierModel.isClassifierModel({}));
 * ```
 *
 * @category guards
 *
 * @since 0.11.0
 */
export const isClassifierModel = (input: unknown): input is Service =>
  Predicate.hasProperty(input, TypeId);

/**
 * Calls `classify` on the current `ClassifierModel` service.
 *
 * @example
 * ```ts
 * import { ClassifierModel } from "@thomasfosterau/effect-ext";
 *
 * // Provide a `ClassifierModel` layer (a provider package's) to run it.
 * const program = ClassifierModel.classify({ inputs: ["great product"], labels: ["positive", "negative"] });
 * ```
 *
 * @category accessors
 *
 * @since 0.11.0
 */
export const classify = (
  options: ClassifyOptions,
): Effect.Effect<ClassifyResponse, AiError.AiError, ClassifierModel> =>
  Effect.flatMap(ClassifierModel, (model) => model.classify(options));
