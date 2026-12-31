/**
 * `CohereMultimodalEmbeddingModel` — the Cohere implementation of
 * `@thomasfosterau/effect-ext`'s `MultimodalEmbeddingModel` service, over
 * `/v2/embed` (via {@link CohereClient}).
 *
 * It embeds text and images, alone or interleaved, into the space
 * {@link CohereEmbeddingModel} uses when both have the same model and
 * dimension. Cohere takes no video and fetches no URLs, so both fail before a
 * request. A large batch is split into requests within Cohere's limits of 96
 * inputs and 20 MB of images.
 *
 * @module CohereMultimodalEmbeddingModel
 *
 * @copyright Thomas Foster
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as AiError from "effect/ai/AiError";
import {
  annotateCurrentSpan,
  batchByWeight,
  fileToImageUrl,
  optionalField,
} from "@thomasfosterau/effect-ext/AiProvider";
import * as MultimodalEmbeddingModel from "@thomasfosterau/effect-ext/MultimodalEmbeddingModel";
import { MediaType } from "@thomasfosterau/effect-ext/Mime";
import { CohereClient } from "./CohereClient";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "./CohereEmbeddingModel";
import type * as Wire from "./internal/wire";

/** Configuration for constructing a {@link CohereMultimodalEmbeddingModel}. */
export interface Options {
  /**
   * The embedding model id: `embed-v4.0` or later, which take mixed inputs.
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
}

/** The most inputs, and the most bytes of images, one request may carry. */
const MAX_INPUTS_PER_REQUEST = 96;
const MAX_IMAGE_BYTES_PER_REQUEST = 20_000_000;

type Part = MultimodalEmbeddingModel.ProviderPart;

const toContent = (part: Part): Wire.EmbedContent =>
  Predicate.isTagged(part, "Text")
    ? { type: "text", text: part.text }
    : { type: "image_url", image_url: { url: fileToImageUrl(part) } };

const imageBytes = (parts: ReadonlyArray<Part>): number =>
  Array.reduce(
    parts,
    0,
    (sum, part) =>
      sum +
      (Predicate.isTagged(part, "Text") || part.data instanceof URL ? 0 : part.data.byteLength),
  );

/** Fails on an input whose images are over the limit together, since no batch can hold it. */
const checkImageBytes = (
  inputs: ReadonlyArray<ReadonlyArray<Part>>,
): Effect.Effect<void, AiError.AiError> =>
  Option.match(
    Array.findFirstIndex(inputs, (parts) => imageBytes(parts) > MAX_IMAGE_BYTES_PER_REQUEST),
    {
      onNone: () => Effect.void,
      onSome: (index) =>
        Effect.fail(
          AiError.make({
            module: "CohereMultimodalEmbeddingModel",
            method: "embed",
            reason: new AiError.InvalidUserInputError({
              description: `Input ${index} has more than ${MAX_IMAGE_BYTES_PER_REQUEST} bytes of images`,
            }),
          }),
        ),
    },
  );

/** Cohere's name for what an embedding is for. It has no default, so stored documents are assumed. */
const inputTypeOf = (
  inputType: Option.Option<MultimodalEmbeddingModel.InputType>,
): "search_query" | "search_document" =>
  Option.contains(inputType, "query") ? "search_query" : "search_document";

const vectorsOf = (
  response: Wire.EmbedResponse,
): Effect.Effect<ReadonlyArray<ReadonlyArray<number>>, AiError.AiError> =>
  Effect.fromOption(Option.fromNullishOr(response.embeddings.float)).pipe(
    Effect.mapError(() =>
      AiError.make({
        module: "CohereMultimodalEmbeddingModel",
        method: "embed",
        reason: new AiError.InvalidOutputError({
          description: "Cohere returned no 'float' embeddings",
        }),
      }),
    ),
  );

/**
 * Constructs a `MultimodalEmbeddingModel` service backed by {@link CohereClient}.
 *
 * @see {@link layer} for providing the service as a `Layer`
 */
export const make = (
  options: Options = {},
): Effect.Effect<MultimodalEmbeddingModel.Service, never, CohereClient> =>
  Effect.gen(function* () {
    const client = yield* CohereClient;
    const model = options.model ?? EMBEDDING_MODEL;
    return yield* MultimodalEmbeddingModel.make({
      accepts: {
        image: {
          mediaTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"].map((type) =>
            MediaType.MediaType.make(type),
          ),
          acceptsUrls: false,
          maxBytes: MAX_IMAGE_BYTES_PER_REQUEST,
        },
      },
      embed: ({ inputs, inputType }) =>
        Effect.gen(function* () {
          yield* checkImageBytes(inputs);
          const responses = yield* Effect.forEach(
            batchByWeight(inputs, {
              maxItems: MAX_INPUTS_PER_REQUEST,
              maxWeight: MAX_IMAGE_BYTES_PER_REQUEST,
              weight: imageBytes,
            }),
            (batch) =>
              client.embed({
                model,
                input_type: inputTypeOf(Option.fromUndefinedOr(inputType)),
                inputs: batch.map((parts) => ({ content: parts.map(toContent) })),
                output_dimension: options.outputDimension ?? EMBEDDING_DIMENSIONS,
                embedding_types: ["float"],
              }),
            { concurrency: 1 },
          );
          const count = (key: "input_tokens" | "images" | "image_tokens") => {
            const reported = Array.getSomes(
              responses.map((body) => Option.fromNullishOr(body.meta?.billed_units?.[key])),
            );
            return Array.isReadonlyArrayEmpty(reported)
              ? Option.none()
              : Option.some(Array.reduce(reported, 0, (sum, total) => sum + total));
          };
          const inputTokens = Option.getOrUndefined(count("input_tokens"));
          yield* annotateCurrentSpan({
            provider: { name: "cohere" },
            operation: { name: "embeddings" },
            request: { model, encodingFormats: ["float"] },
            usage: { inputTokens },
          });
          const vectors = yield* Effect.forEach(responses, vectorsOf, { concurrency: 1 });

          return {
            results: Array.flatten(vectors),
            usage: { inputTokens },
            metadata: {
              cohere: {
                ...optionalField("images", count("images")),
                ...optionalField("imageTokens", count("image_tokens")),
              },
            },
          };
        }),
    });
  });

/**
 * Provides {@link CohereMultimodalEmbeddingModel} as a
 * `MultimodalEmbeddingModel` layer, drawing {@link CohereClient} from another
 * layer.
 */
export const layer = (
  options: Options = {},
): Layer.Layer<MultimodalEmbeddingModel.MultimodalEmbeddingModel, never, CohereClient> =>
  Layer.effect(MultimodalEmbeddingModel.MultimodalEmbeddingModel, make(options));
