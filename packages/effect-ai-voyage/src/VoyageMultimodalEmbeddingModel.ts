/**
 * `VoyageMultimodalEmbeddingModel` — the Voyage AI implementation of
 * `@thomasfosterau/effect-ext`'s `MultimodalEmbeddingModel` service, over
 * `/v1/multimodalembeddings` (via {@link VoyageClient}).
 *
 * Voyage's limits are checked before any request: the media types, 20 MB a
 * file and 16 million pixels an image. A large batch is split into requests
 * within its limits of 1000 inputs and 320,000 tokens, and so that no request
 * mixes URLs with bytes, which Voyage refuses.
 *
 * @module VoyageMultimodalEmbeddingModel
 *
 * @copyright Thomas Foster
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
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
import { VoyageClient } from "./VoyageClient";
import { estimateTokens, inInputOrder, MAX_INPUTS_PER_REQUEST, totalOf } from "./internal/batch";
import type * as Wire from "./internal/wire";

/** Static metadata for a Voyage multimodal embedding model. */
export interface MultimodalModelInfo {
  readonly defaultDimension: number;
  readonly dimensions: ReadonlyArray<number>;
  readonly acceptsVideo: boolean;
}

/** The current Voyage multimodal embedding models. */
export const MULTIMODAL_MODELS = {
  "voyage-multimodal-3.5": {
    defaultDimension: 1024,
    dimensions: [256, 512, 1024, 2048],
    acceptsVideo: true,
  },
  "voyage-multimodal-3": { defaultDimension: 1024, dimensions: [1024], acceptsVideo: false },
} as const satisfies Record<string, MultimodalModelInfo>;

/** A well-known Voyage multimodal model id, for autocomplete: the constructors accept any string. */
export type Model = keyof typeof MULTIMODAL_MODELS;

/** The model used when none is given. */
export const DEFAULT_MODEL = "voyage-multimodal-3.5";

const modelInfo = (model: string): Option.Option<MultimodalModelInfo> =>
  isKnownModel(model) ? Option.some(MULTIMODAL_MODELS[model]) : Option.none();

const isKnownModel = (model: string): model is Model => Object.hasOwn(MULTIMODAL_MODELS, model);

/** Configuration for constructing a {@link VoyageMultimodalEmbeddingModel}. */
export interface Options {
  /**
   * The model id. Any string is accepted.
   *
   * @default "voyage-multimodal-3.5"
   */
  readonly model?: (string & Record<never, never>) | Model;
  /** The vector size, one the model lists in {@link MULTIMODAL_MODELS}; omit for its default. */
  readonly outputDimension?: number;
  /**
   * Whether Voyage truncates over-length inputs (`true`) instead of failing
   * the request. Voyage defaults to `true`.
   */
  readonly truncation?: boolean;
}

/** The most tokens one request may carry, and one input. */
const MAX_TOTAL_TOKENS = 320_000;
const MAX_INPUT_TOKENS = 32_000;

const MAX_BYTES = 20_000_000;
const MAX_IMAGE_PIXELS = 16_000_000;
const PIXELS_PER_TOKEN = 560;

const acceptsOf = (model: string): MultimodalEmbeddingModel.Accepts => ({
  image: {
    mediaTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"].map((type) =>
      MediaType.MediaType.make(type),
    ),
    acceptsUrls: true,
    maxBytes: MAX_BYTES,
    maxPixels: MAX_IMAGE_PIXELS,
  },
  ...optionalField(
    "video",
    Option.liftPredicate(
      {
        mediaTypes: ["video/mp4"].map((type) => MediaType.MediaType.make(type)),
        acceptsUrls: true,
        maxBytes: MAX_BYTES,
      },
      () => Option.getOrElse(modelInfo(model), () => ({ acceptsVideo: true })).acceptsVideo,
    ),
  ),
});

type Part = MultimodalEmbeddingModel.ProviderPart;

const toContent = (part: Part): Wire.MultimodalContent =>
  Match.valueTags(part, {
    Text: ({ text }) => ({ type: "text", text }) as const,
    Image: ({ data, mediaType }) => {
      const url = fileToImageUrl({ data, mediaType });
      return data instanceof URL
        ? ({ type: "image_url", image_url: url } as const)
        : ({ type: "image_base64", image_base64: url } as const);
    },
    Video: ({ data, mediaType }) => {
      const url = fileToImageUrl({ data, mediaType });
      return data instanceof URL
        ? ({ type: "video_url", video_url: url } as const)
        : ({ type: "video_base64", video_base64: url } as const);
    },
  });

/** A part's tokens, at most: an image of unknown size counts as the largest, and a video as a whole input. */
const partTokens = (part: Part): number =>
  Match.valueTags(part, {
    Text: ({ text }) => estimateTokens(text),
    Image: ({ pixels }) =>
      Math.ceil(Option.getOrElse(pixels, () => MAX_IMAGE_PIXELS) / PIXELS_PER_TOKEN) + 1,
    Video: () => MAX_INPUT_TOKENS,
  });

/** An input's tokens, at most. Voyage truncates or refuses one over its limit, so none counts for more. */
const inputTokensOf = (parts: ReadonlyArray<Part>): number =>
  Math.min(
    MAX_INPUT_TOKENS,
    Array.reduce(parts, 0, (sum, part) => sum + partTokens(part)),
  );

const isUrlPart = (part: Part): boolean =>
  !Predicate.isTagged(part, "Text") && part.data instanceof URL;
const isBytesPart = (part: Part): boolean => !Predicate.isTagged(part, "Text") && !isUrlPart(part);

const invalidInput = (description: string): AiError.AiError =>
  AiError.make({
    module: "VoyageMultimodalEmbeddingModel",
    method: "embed",
    reason: new AiError.InvalidUserInputError({ description }),
  });

/** Fails on what Voyage would refuse, which `make` does not know to check. */
const check = (
  model: string,
  options: Options,
  inputs: MultimodalEmbeddingModel.ProviderOptions["inputs"],
): Effect.Effect<void, AiError.AiError> => {
  const { outputDimension } = options;
  const info = modelInfo(model);
  if (
    Predicate.isNotUndefined(outputDimension) &&
    Option.exists(info, ({ dimensions }) => !dimensions.includes(outputDimension))
  ) {
    return Effect.fail(invalidInput(`${model} does not offer output dimension ${outputDimension}`));
  }
  return Option.match(
    Array.findFirstIndex(inputs, (parts) => parts.some(isUrlPart) && parts.some(isBytesPart)),
    {
      onNone: () => Effect.void,
      onSome: (index) =>
        Effect.fail(
          invalidInput(`Input ${index} mixes URLs and bytes, which Voyage does not accept`),
        ),
    },
  );
};

/**
 * Constructs a `MultimodalEmbeddingModel` service backed by {@link VoyageClient}.
 *
 * @see {@link layer} for providing the service as a `Layer`
 */
export const make = (
  options: Options = {},
): Effect.Effect<MultimodalEmbeddingModel.Service, never, VoyageClient> =>
  Effect.gen(function* () {
    const client = yield* VoyageClient;
    const model = options.model ?? DEFAULT_MODEL;
    return yield* MultimodalEmbeddingModel.make({
      accepts: acceptsOf(model),
      embed: ({ inputs, inputType }) =>
        Effect.gen(function* () {
          yield* check(model, options, inputs);
          const batches = batchByWeight(inputs, {
            maxItems: MAX_INPUTS_PER_REQUEST,
            maxWeight: MAX_TOTAL_TOKENS,
            weight: inputTokensOf,
            group: (parts) => (parts.some(isUrlPart) ? "url" : "bytes"),
          });
          const responses = yield* Effect.forEach(
            batches,
            (batch) =>
              Effect.map(
                client.createMultimodalEmbeddings({
                  model,
                  inputs: batch.map((parts) => ({ content: parts.map(toContent) })),
                  ...optionalField("input_type", Option.fromUndefinedOr(inputType)),
                  ...optionalField(
                    "output_dimension",
                    Option.fromUndefinedOr(options.outputDimension),
                  ),
                  ...optionalField("truncation", Option.fromUndefinedOr(options.truncation)),
                }),
                ([body]) => body,
              ),
            { concurrency: 1 },
          );
          const usage = responses.map((body) => Option.fromNullishOr(body.usage));
          const count = (key: "text_tokens" | "image_pixels" | "video_pixels" | "total_tokens") =>
            totalOf(usage.map(Option.flatMap((reported) => Option.fromNullishOr(reported[key]))));
          const inputTokens = Option.getOrUndefined(count("total_tokens"));
          yield* annotateCurrentSpan({
            provider: { name: "voyage" },
            operation: { name: "embeddings" },
            request: { model },
            usage: { inputTokens },
          });

          return {
            results: Array.flatMap(responses, inInputOrder),
            usage: { inputTokens },
            metadata: {
              voyage: {
                ...optionalField("textTokens", count("text_tokens")),
                ...optionalField("imagePixels", count("image_pixels")),
                ...optionalField("videoPixels", count("video_pixels")),
              },
            },
          };
        }),
    });
  });

/**
 * Provides {@link VoyageMultimodalEmbeddingModel} as a
 * `MultimodalEmbeddingModel` layer, drawing {@link VoyageClient} from another
 * layer.
 */
export const layer = (
  options: Options = {},
): Layer.Layer<MultimodalEmbeddingModel.MultimodalEmbeddingModel, never, VoyageClient> =>
  Layer.effect(MultimodalEmbeddingModel.MultimodalEmbeddingModel, make(options));
