/**
 * `VoyageEmbeddingModel` — the Voyage AI implementation of Effect AI's
 * `EmbeddingModel` service. It maps a batch of inputs onto Voyage's
 * `/v1/embeddings` request (via {@link VoyageClient}), then converts the
 * response's per-input vectors back into an `EmbeddingModel.ProviderResponse`.
 *
 * The model is chosen at construction, along with Voyage's retrieval-aware
 * `input_type` (embed stored documents with `"document"`, search queries with
 * `"query"`) and an optional Matryoshka `output_dimension`. The
 * {@link EMBEDDING_MODELS} matrix documents the current Voyage embedding model
 * ids with their native and selectable dimensions, and a known model's
 * `outputDimension` is checked against it before any request. Embeddings are
 * returned in input order, whatever order Voyage reports them in, and a large
 * batch is split into requests within Voyage's per-request limits.
 *
 * {@link embedQuantized} returns Voyage's `int8` / `uint8` / `binary` /
 * `ubinary` embeddings as typed arrays, and {@link embedContextualized} embeds
 * each document's chunks in the context of the whole document
 * (`voyage-context-*`).
 *
 * @module VoyageEmbeddingModel
 *
 * @copyright Thomas Foster
 */

import * as Order from "effect/Order";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as EmbeddingModel from "effect/ai/EmbeddingModel";
import * as AiModel from "effect/ai/Model";
import { annotateCurrentSpan } from "@thomasfosterau/effect-ext/AiProvider";
import { VoyageClient } from "./VoyageClient";
import type * as Wire from "./internal/wire";
import * as AiError from "effect/ai/AiError";

// =============================================================================
// Model / dimension matrix
// =============================================================================

/**
 * Static metadata for a Voyage embedding model.
 *
 * `defaultDimension` is the vector size Voyage returns when `output_dimension`
 * is omitted. `dimensions` lists every size the model accepts — a single
 * entry means the dimension is fixed; multiple entries (a Matryoshka model)
 * means any listed value may be requested via {@link Options.outputDimension}.
 * `contextLength` is the maximum tokens per input, and `maxTotalTokens` the
 * most tokens one request may carry across all its inputs.
 */
export interface EmbeddingModelInfo {
  readonly defaultDimension: number;
  readonly dimensions: ReadonlyArray<number>;
  readonly contextLength: number;
  readonly maxTotalTokens: number;
}

/**
 * The current Voyage embedding models and their dimensions.
 *
 * Matryoshka models (the `voyage-4` family, `voyage-3-large`, `voyage-3.5`,
 * `voyage-3.5-lite`, `voyage-code-3`) accept `output_dimension` ∈ {256, 512,
 * 1024, 2048} and default to 1024. The remaining, domain- and generation-specific models
 * return a single fixed dimension. Values track Voyage's published
 * documentation; a model id absent here still works — the constructors accept
 * any string, and Voyage applies the model's own default when
 * `output_dimension` is omitted.
 */
export const EMBEDDING_MODELS = {
  "voyage-4-large": {
    defaultDimension: 1024,
    dimensions: [256, 512, 1024, 2048],
    contextLength: 32000,
    maxTotalTokens: 120_000,
  },
  "voyage-4": {
    defaultDimension: 1024,
    dimensions: [256, 512, 1024, 2048],
    contextLength: 32000,
    maxTotalTokens: 320_000,
  },
  "voyage-4-lite": {
    defaultDimension: 1024,
    dimensions: [256, 512, 1024, 2048],
    contextLength: 32000,
    maxTotalTokens: 1_000_000,
  },
  "voyage-4-nano": {
    defaultDimension: 1024,
    dimensions: [256, 512, 1024, 2048],
    contextLength: 32000,
    maxTotalTokens: 1_000_000,
  },
  "voyage-code-4": {
    defaultDimension: 1024,
    dimensions: [256, 512, 1024, 2048],
    contextLength: 32000,
    maxTotalTokens: 120_000,
  },
  "voyage-context-3": {
    defaultDimension: 1024,
    dimensions: [256, 512, 1024, 2048],
    contextLength: 32000,
    maxTotalTokens: 120_000,
  },
  "voyage-3-large": {
    defaultDimension: 1024,
    dimensions: [256, 512, 1024, 2048],
    contextLength: 32000,
    maxTotalTokens: 120_000,
  },
  "voyage-3.5": {
    defaultDimension: 1024,
    dimensions: [256, 512, 1024, 2048],
    contextLength: 32000,
    maxTotalTokens: 320_000,
  },
  "voyage-3.5-lite": {
    defaultDimension: 1024,
    dimensions: [256, 512, 1024, 2048],
    contextLength: 32000,
    maxTotalTokens: 1_000_000,
  },
  "voyage-code-3": {
    defaultDimension: 1024,
    dimensions: [256, 512, 1024, 2048],
    contextLength: 32000,
    maxTotalTokens: 120_000,
  },
  "voyage-3": {
    defaultDimension: 1024,
    dimensions: [1024],
    contextLength: 32000,
    maxTotalTokens: 320_000,
  },
  "voyage-3-lite": {
    defaultDimension: 512,
    dimensions: [512],
    contextLength: 32000,
    maxTotalTokens: 1_000_000,
  },
  "voyage-finance-2": {
    defaultDimension: 1024,
    dimensions: [1024],
    contextLength: 32000,
    maxTotalTokens: 120_000,
  },
  "voyage-law-2": {
    defaultDimension: 1024,
    dimensions: [1024],
    contextLength: 16000,
    maxTotalTokens: 120_000,
  },
  "voyage-multilingual-2": {
    defaultDimension: 1024,
    dimensions: [1024],
    contextLength: 32000,
    maxTotalTokens: 120_000,
  },
  "voyage-code-2": {
    defaultDimension: 1536,
    dimensions: [1536],
    contextLength: 16000,
    maxTotalTokens: 120_000,
  },
} as const satisfies Record<string, EmbeddingModelInfo>;

/**
 * A selection of well-known Voyage embedding model ids, offered for
 * autocomplete only — the constructors accept any string.
 */
export type Model = keyof typeof EMBEDDING_MODELS;

/**
 * Returns the default vector dimension for a known model, or `None` for
 * an unrecognised id (Voyage then applies the model's own default).
 */
export const defaultDimension = (model: string): Option.Option<number> =>
  isKnownModel(model) ? Option.some(EMBEDDING_MODELS[model].defaultDimension) : Option.none();

/** Whether `model` is one of the ids in {@link EMBEDDING_MODELS}. */
const isKnownModel = (model: string): model is Model => Object.hasOwn(EMBEDDING_MODELS, model);

// =============================================================================
// Options
// =============================================================================

/** Configuration for constructing a {@link VoyageEmbeddingModel}. */
export interface Options {
  /** The Voyage embedding model id. Any string is accepted. */
  readonly model: (string & Record<never, never>) | Model;
  /**
   * Voyage's retrieval-aware input type. Embed stored documents with
   * `"document"` and search queries with `"query"`; omit to embed as-is.
   */
  readonly inputType?: Wire.InputType;
  /**
   * The Matryoshka output dimension. Only honoured by the models that list
   * more than one entry in {@link EMBEDDING_MODELS}; omit to take the model's
   * native default.
   */
  readonly outputDimension?: number;
  /**
   * Whether Voyage truncates over-length inputs (`true`) instead of failing
   * the request. Voyage defaults to `true`.
   */
  readonly truncation?: boolean;
}

// =============================================================================
// Embedding Model
// =============================================================================

/** The most inputs one Voyage embeddings request may carry. */
const MAX_INPUTS_PER_REQUEST = 1000;

/** The token cap used for a model {@link EMBEDDING_MODELS} does not list: the lowest any model has. */
const DEFAULT_MAX_TOTAL_TOKENS = 120_000;

/**
 * A deliberately high token estimate for one input, so a batch sized by it
 * stays under the model's real per-request token limit: Voyage's tokenizers
 * average about four characters a token on English text, and this counts
 * one token per three characters.
 */
const estimateTokens = (input: string): number => Math.ceil(input.length / 3) + 1;

/**
 * Splits `inputs` into consecutive batches of at most
 * {@link MAX_INPUTS_PER_REQUEST} inputs whose estimated tokens stay within
 * the model's `maxTotalTokens`. An input estimated over the limit on its own
 * goes alone, and Voyage's `truncation` decides what happens to it.
 */
const batchInputs = (
  model: string,
  inputs: ReadonlyArray<string>,
): Array<ReadonlyArray<string>> => {
  const limit = isKnownModel(model)
    ? EMBEDDING_MODELS[model].maxTotalTokens
    : DEFAULT_MAX_TOTAL_TOKENS;
  const batches = Arr.reduce(
    inputs,
    Arr.empty<{ readonly inputs: Array<string>; tokens: number }>(),
    (acc, input) => {
      const estimate = estimateTokens(input);
      const fits = Option.exists(
        Arr.last(acc),
        (last) => last.inputs.length < MAX_INPUTS_PER_REQUEST && last.tokens + estimate <= limit,
      );
      if (fits) {
        const last = acc[acc.length - 1];
        last.inputs.push(input);
        last.tokens += estimate;
      } else {
        acc.push({ inputs: [input], tokens: estimate });
      }
      return acc;
    },
  );
  return batches.map((batch) => batch.inputs);
};

const invalidInput = (method: string, description: string): AiError.AiError =>
  AiError.make({
    module: "VoyageEmbeddingModel",
    method,
    reason: new AiError.InvalidUserInputError({ description }),
  });

/**
 * Fails when `outputDimension` is one a known model does not offer. An
 * unknown model id is passed through for Voyage to judge.
 */
const checkDimension = (
  method: string,
  options: { readonly model: string; readonly outputDimension?: number },
): Effect.Effect<void, AiError.AiError> => {
  const { model, outputDimension } = options;
  if (P.isUndefined(outputDimension) || !isKnownModel(model)) {
    return Effect.void;
  }
  const dimensions: ReadonlyArray<number> = EMBEDDING_MODELS[model].dimensions;
  return dimensions.includes(outputDimension)
    ? Effect.void
    : Effect.fail(
        invalidInput(
          method,
          `${model} does not offer output dimension ${outputDimension}; choose one of ${dimensions.join(", ")}`,
        ),
      );
};

/** The request fields shared by every embeddings call, each sent only when set. */
const commonFields = (options: {
  readonly inputType?: Wire.InputType;
  readonly outputDimension?: number;
}) => ({
  ...(P.isNotUndefined(options.inputType) ? { input_type: options.inputType } : undefined),
  ...(P.isNotUndefined(options.outputDimension)
    ? { output_dimension: options.outputDimension }
    : undefined),
});

/** Embeds `inputs` in as many requests as the limits need, results in input order. */
const embedBatched = (
  client: VoyageClient["Service"],
  method: string,
  options: Options & { readonly outputDtype?: Wire.OutputDtype },
  inputs: ReadonlyArray<string>,
): Effect.Effect<
  { readonly results: Array<Array<number>>; readonly inputTokens: Option.Option<number> },
  AiError.AiError
> =>
  Effect.gen(function* () {
    yield* checkDimension(method, options);
    const responses = yield* Effect.forEach(
      batchInputs(options.model, inputs),
      (batch) =>
        client
          .createEmbeddings({
            model: options.model,
            input: batch,
            ...commonFields(options),
            ...(P.isNotUndefined(options.outputDtype)
              ? { output_dtype: options.outputDtype }
              : undefined),
            ...(P.isNotUndefined(options.truncation)
              ? { truncation: options.truncation }
              : undefined),
          })
          .pipe(Effect.map(([body]) => body)),
      { concurrency: 1 },
    );
    const reported = Arr.getSomes(
      responses.map((body) => Option.fromUndefinedOr(body.usage?.total_tokens)),
    );
    const inputTokens = Arr.isReadonlyArrayNonEmpty(reported)
      ? Option.some(Arr.reduce(reported, 0, (sum, n) => sum + n))
      : Option.none();
    yield* annotateCurrentSpan({
      provider: { name: "voyage" },
      operation: { name: "embeddings" },
      request: {
        model: options.model,
        ...(P.isNotUndefined(options.outputDtype)
          ? { encodingFormats: [options.outputDtype] }
          : undefined),
      },
      ...(Arr.isReadonlyArrayNonEmpty(responses)
        ? { response: { model: responses[0].model } }
        : undefined),
      usage: { inputTokens: Option.getOrUndefined(inputTokens) },
    });
    return { results: Arr.flatMap(responses, inInputOrder), inputTokens };
  });

/**
 * Constructs an `EmbeddingModel` service backed by {@link VoyageClient}.
 *
 * @see {@link layer} for providing the service as a `Layer`
 * @see {@link model} for a providable model descriptor
 */
export const make = Effect.fnUntraced(function* (
  options: Options,
): Effect.fn.Return<EmbeddingModel.EmbeddingModel, never, VoyageClient> {
  const client = yield* VoyageClient;

  return yield* EmbeddingModel.make({
    embedMany: ({ inputs }) =>
      Effect.map(embedBatched(client, "embedMany", options, inputs), (embedded) => ({
        results: embedded.results,
        usage: { inputTokens: Option.getOrUndefined(embedded.inputTokens) },
      })),
  });
});

/**
 * Voyage's compressed embedding types. `int8` and `uint8` hold one value per
 * dimension; `binary` and `ubinary` pack eight dimensions into each value.
 */
export type QuantizedDtype = Exclude<Wire.OutputDtype, "float">;

/**
 * Embeds `inputs` into one of Voyage's compressed representations, which the
 * `EmbeddingModel` service (float vectors only) cannot carry: an `Int8Array`
 * per input for `int8` and `binary`, a `Uint8Array` for `uint8` and
 * `ubinary`. A `binary` or `ubinary` vector is `dimensions / 8` long.
 */
export const embedQuantized = (
  inputs: ReadonlyArray<string>,
  options: Options & { readonly outputDtype: QuantizedDtype },
): Effect.Effect<ReadonlyArray<Int8Array | Uint8Array>, AiError.AiError, VoyageClient> =>
  Effect.gen(function* () {
    const client = yield* VoyageClient;
    const { results } = yield* embedBatched(client, "embedQuantized", options, inputs);
    const signed = options.outputDtype === "int8" || options.outputDtype === "binary";
    return results.map((vector) => (signed ? Int8Array.from(vector) : Uint8Array.from(vector)));
  });

/**
 * Embeds each document's chunks in the context of the whole document, with a
 * `voyage-context-*` model. The result keeps the input's shape: one array per
 * document, one vector per chunk, in order.
 */
export const embedContextualized = (
  documents: ReadonlyArray<ReadonlyArray<string>>,
  options?: {
    /** @default "voyage-context-3" */
    readonly model?: "voyage-context-3" | (string & Record<never, never>);
    readonly inputType?: Wire.InputType;
    readonly outputDimension?: number;
  },
): Effect.Effect<
  ReadonlyArray<ReadonlyArray<ReadonlyArray<number>>>,
  AiError.AiError,
  VoyageClient
> =>
  Effect.gen(function* () {
    const client = yield* VoyageClient;
    const model = options?.model ?? "voyage-context-3";
    yield* checkDimension("embedContextualized", { ...options, model });
    const [body] = yield* client.createContextualizedEmbeddings({
      model,
      inputs: documents,
      ...commonFields(options ?? {}),
    });
    yield* annotateCurrentSpan({
      provider: { name: "voyage" },
      operation: { name: "embeddings" },
      request: { model },
      response: { model: body.model },
      usage: { inputTokens: body.usage?.total_tokens },
    });
    return sortByIndex(body.data, (document) => Option.fromNullishOr(document.index)).map(
      (document) => inInputOrder(document),
    );
  });

/**
 * Provides {@link VoyageEmbeddingModel} as an `EmbeddingModel.EmbeddingModel`
 * layer, drawing {@link VoyageClient} from another layer.
 */
export const layer = (
  options: Options,
): Layer.Layer<EmbeddingModel.EmbeddingModel, never, VoyageClient> =>
  Layer.effect(EmbeddingModel.EmbeddingModel, make(options));

/**
 * Creates a Voyage embedding model descriptor that can be provided with
 * `Effect.provide`, carrying provider and model metadata.
 *
 * @see {@link layer} for an `EmbeddingModel.EmbeddingModel` layer
 * @see {@link make} for the service effect
 */
export const model = (
  options: Options,
): AiModel.Model<"voyage", EmbeddingModel.EmbeddingModel, VoyageClient> =>
  AiModel.make("voyage", options.model, layer(options));

// =============================================================================
// Response Conversion
// =============================================================================

/** Sorts entries by their reported `index`; entries without one keep their arrival order. */
const sortByIndex = <A>(
  entries: ReadonlyArray<A>,
  index: (entry: A) => Option.Option<number>,
): Array<A> =>
  Arr.map(
    Arr.sort(
      entries.map((entry, arrivalOrder) => ({
        entry,
        order: Option.getOrElse(index(entry), () => arrivalOrder),
      })),
      Order.mapInput(Order.Number, (item: { readonly order: number }) => item.order),
    ),
    ({ entry }) => entry,
  );

/**
 * A response's vectors in the request's input order, whatever order Voyage
 * reports them in. `EmbeddingModel.make` validates that exactly one result
 * was returned per input.
 */
const inInputOrder = (body: {
  readonly data: ReadonlyArray<Wire.EmbeddingResponse["data"][number]>;
}): Array<Array<number>> =>
  sortByIndex(body.data, (datum) => Option.fromNullishOr(datum.index)).map((datum) => [
    ...datum.embedding,
  ]);
