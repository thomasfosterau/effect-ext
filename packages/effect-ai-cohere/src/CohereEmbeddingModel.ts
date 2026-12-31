/**
 * `CohereEmbeddingModel` — the Cohere implementation of Effect AI's
 * `EmbeddingModel` service over Cohere's `/v2/embed` endpoint (via
 * {@link CohereClient}). It embeds a batch of texts into fixed-dimension
 * float vectors, and {@link embedQuantized} embeds into Cohere's compressed
 * `int8` / `uint8` / `binary` / `ubinary` representations.
 *
 * The pinned model (`embed-v5.0-pro`) and output dimension (1024) live here as
 * the single source of truth — one edit rotates the model or dimension. Cohere
 * embeddings are retrieval-aware: `inputType` selects the intent (`search_document` for
 * stored documents, `search_query` for search queries, plus `classification`,
 * `clustering`, and `image`), and the output dimension is pinned explicitly on
 * every request rather than trusting the model default.
 *
 * @module CohereEmbeddingModel
 *
 * @copyright Thomas Foster
 */

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as AiError from "effect/ai/AiError";
import * as EmbeddingModel from "effect/ai/EmbeddingModel";
import { annotateCurrentSpan } from "@thomasfosterau/effect-ext/AiProvider";
import { CohereClient } from "./CohereClient";

/**
 * Cohere's embedding model. A single constant so rotation is one edit.
 * Vectors from different models are not comparable: pass `model` to keep an
 * existing index on the model it was built with.
 */
export const EMBEDDING_MODEL = "embed-v5.0-pro";

/**
 * The output dimension, pinned explicitly on every request rather than
 * trusting the model's default. `embed-v5.0` supports 256 / 512 / 768 / 1024 /
 * 1536 / 2048 (`embed-v4.0` all but 768 and 2048); 1024 is the pinned default.
 */
export const EMBEDDING_DIMENSIONS = 1024;

/** The retrieval-aware input intents Cohere's embed endpoint accepts. */
export type InputType =
  | "search_document"
  | "search_query"
  | "classification"
  | "clustering"
  | "image";

/** Configuration for constructing a {@link CohereEmbeddingModel}. */
export interface Options {
  /**
   * Cohere's retrieval-aware input type — embed stored documents with
   * `"search_document"` and search queries with `"search_query"`.
   */
  readonly inputType: InputType;
  /**
   * The embedding model id.
   *
   * @default "embed-v5.0-pro"
   */
  readonly model?: string;
  /**
   * The output vector dimension, pinned on every request.
   *
   * @default 1024
   */
  readonly outputDimension?: number;
  /**
   * `EmbeddingModel.make`'s `batchKey`: concurrent `embed` calls share a
   * request only when it returns equal keys. Return whatever a
   * `transformClient` reads from the caller's context.
   */
  readonly batchKey?: Exclude<Parameters<typeof EmbeddingModel.make>[0]["batchKey"], undefined>;
}

const missingEmbeddings = (method: string, type: string) =>
  AiError.make({
    module: "CohereEmbeddingModel",
    method,
    reason: new AiError.InvalidOutputError({
      description: `Cohere returned no '${type}' embeddings`,
    }),
  });

/**
 * Constructs an `EmbeddingModel` service backed by {@link CohereClient}.
 *
 * @see {@link layer} for providing the service as a `Layer`
 */
export const make = (
  options: Options,
): Effect.Effect<EmbeddingModel.EmbeddingModel, never, CohereClient> =>
  Effect.gen(function* () {
    const client = yield* CohereClient;
    const model = options.model ?? EMBEDDING_MODEL;
    const outputDimension = options.outputDimension ?? EMBEDDING_DIMENSIONS;
    return yield* EmbeddingModel.make({
      batchKey: options.batchKey,
      embedMany: ({ inputs }) =>
        client
          .embed({
            model,
            input_type: options.inputType,
            texts: inputs,
            output_dimension: outputDimension,
            embedding_types: ["float"],
          })
          .pipe(
            Effect.tap((response) =>
              annotateCurrentSpan({
                provider: { name: "cohere" },
                operation: { name: "embeddings" },
                request: { model, encodingFormats: ["float"] },
                usage: { inputTokens: response.meta?.billed_units?.input_tokens },
              }),
            ),
            Effect.flatMap((response) =>
              Option.match(Option.fromNullishOr(response.embeddings.float), {
                onNone: () => Effect.fail(missingEmbeddings("embedMany", "float")),
                onSome: (vectors) =>
                  Effect.succeed({
                    results: vectors.map((vector) => [...vector]),
                    usage: { inputTokens: response.meta?.billed_units?.input_tokens },
                  }),
              }),
            ),
          ),
    });
  });

/**
 * Provides {@link CohereEmbeddingModel} as an `EmbeddingModel` layer, drawing
 * {@link CohereClient} from another layer.
 */
export const layer = (
  options: Options,
): Layer.Layer<EmbeddingModel.EmbeddingModel, never, CohereClient> =>
  Layer.effect(EmbeddingModel.EmbeddingModel, make(options));

/**
 * Cohere's compressed embedding types. `int8` and `uint8` hold one value per
 * dimension; `binary` and `ubinary` pack eight dimensions into each byte.
 */
export type QuantizedType = "int8" | "uint8" | "binary" | "ubinary";

/**
 * Embeds `texts` into one of Cohere's compressed representations, which the
 * `EmbeddingModel` service (float vectors only) cannot carry: an `Int8Array`
 * per text for `int8` and `binary`, a `Uint8Array` for `uint8` and `ubinary`.
 * A `binary` or `ubinary` vector is `outputDimension / 8` bytes long.
 */
export const embedQuantized = (
  texts: ReadonlyArray<string>,
  options: Options & { readonly embeddingType: QuantizedType },
): Effect.Effect<Array<Int8Array | Uint8Array>, AiError.AiError, CohereClient> =>
  Effect.gen(function* () {
    const client = yield* CohereClient;
    const model = options.model ?? EMBEDDING_MODEL;
    const type = options.embeddingType;
    const response = yield* client.embed({
      model,
      input_type: options.inputType,
      texts,
      output_dimension: options.outputDimension ?? EMBEDDING_DIMENSIONS,
      embedding_types: [type],
    });
    yield* annotateCurrentSpan({
      provider: { name: "cohere" },
      operation: { name: "embeddings" },
      request: { model, encodingFormats: [type] },
      usage: { inputTokens: response.meta?.billed_units?.input_tokens },
    });
    const vectors = response.embeddings[type];
    if (Predicate.isNullish(vectors)) {
      return yield* missingEmbeddings("embedQuantized", type);
    }

    const signed = type === "int8" || type === "binary";
    return vectors.map((vector) => (signed ? Int8Array.from(vector) : Uint8Array.from(vector)));
  });
