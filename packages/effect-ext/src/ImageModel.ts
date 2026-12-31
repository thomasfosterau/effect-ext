/**
 * Defines the provider-neutral service for image generation.
 *
 * An `ImageModel` turns a text prompt into one or more images — the sibling of
 * `LanguageModel` and `EmbeddingModel` from `effect/ai` (which has no
 * image module yet). Each image part carries either raw bytes or a base64
 * string plus its media type, and provider failures stay represented as
 * `AiError` values.
 *
 * The shape mirrors `EmbeddingModel`: a provider supplies one `generate`
 * function through {@link make}, and the result is validated (at least one
 * image, no more than the requested `count`) before being returned.
 *
 * @since 0.1.0
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { AiError, Response } from "effect/ai";
import * as MediaType from "./mime/media-type.ts";

/**
 * Brand carried by every `ImageModel` service built with {@link make}.
 *
 * @category type IDs
 *
 * @since 0.11.0
 */
export const TypeId = "~@thomasfosterau/effect-ext/ImageModel";

/**
 * The type of {@link TypeId}.
 *
 * @category type IDs
 *
 * @since 0.11.0
 */
export type TypeId = typeof TypeId;

/**
 * Service tag for image model operations.
 *
 * **When to use**
 *
 * Use to retrieve or provide the image model service for an `Effect` program
 * that generates images from text.
 *
 * @see {@link Service} for the service contract provided by this tag
 * @see {@link make} for constructing an image model service from a provider
 *
 * @category services
 *
 * @since 0.1.0
 */
export class ImageModel extends Context.Service<ImageModel, Service>()(
  "@thomasfosterau/effect-ext/ImageModel",
) {}

/**
 * Represents usage metadata for an image generation operation.
 *
 * **Details**
 *
 * `inputTokens` is `undefined` when the provider does not report usage.
 *
 * @category models
 *
 * @since 0.1.0
 */
export class ImageUsage extends Schema.Class<ImageUsage, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/ImageModel/ImageUsage",
)({
  inputTokens: Schema.optional(Schema.Finite),
}) {}

/**
 * One generated image: its data (raw bytes or a base64 string) and media type.
 *
 * @category models
 *
 * @since 0.1.0
 */
export class ImagePart extends Schema.Class<ImagePart, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/ImageModel/ImagePart",
)({
  /** Image payload: `Uint8Array` for raw bytes, `string` for base64. */
  data: Schema.Union([Schema.Uint8Array, Schema.String]),
  /** IANA media type of the image (e.g. `image/png`). */
  mediaType: MediaType.MediaType,
}) {}

/**
 * Response for an image generation request.
 *
 * @see {@link ImagePart} for individual images
 * @see {@link ImageUsage} for usage metadata
 *
 * @category models
 *
 * @since 0.1.0
 */
export class ImageResponse extends Schema.Class<ImageResponse, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/ImageModel/ImageResponse",
)({
  images: Schema.Array(ImagePart),
  usage: ImageUsage,
  /** Provider-specific response metadata (request ids and the like), keyed by provider. */
  metadata: Schema.optional(Response.ProviderMetadata),
}) {}

/**
 * Caller-facing input options for an image generation request.
 *
 * @category options
 *
 * @since 0.1.0
 */
export interface ImageOptions {
  /** The prompt describing the image to generate. */
  readonly prompt: string;
  /** Desired image size (e.g. `1024x1024`); provider default when omitted. */
  readonly size?: string;
  /** Desired image format (e.g. `png`, `jpeg`, `webp`). */
  readonly format?: string;
  /** Number of images to generate. */
  readonly count?: number;
}

/**
 * Provider input options for image generation requests.
 *
 * @category options
 *
 * @since 0.1.0
 */
export interface ProviderOptions {
  readonly prompt: string;
  readonly size?: string;
  readonly format?: string;
  readonly count?: number;
}

/**
 * Provider response contract consumed by {@link make}.
 *
 * @category models
 *
 * @since 0.1.0
 */
export interface ProviderResponse {
  readonly images: ReadonlyArray<{
    readonly data: Uint8Array | string;
    readonly mediaType: MediaType.MediaType;
  }>;
  readonly usage: { readonly inputTokens: number | undefined };
  readonly metadata?: Response.ProviderMetadata | undefined;
}

/**
 * Defines the service interface for image operations.
 *
 * @category models
 *
 * @since 0.1.0
 */
export interface Service {
  readonly [TypeId]: TypeId;
  readonly generate: (options: ImageOptions) => Effect.Effect<ImageResponse, AiError.AiError>;
}

const invalidProviderResponse = (description: string): AiError.AiError =>
  AiError.make({
    module: "ImageModel",
    method: "generate",
    reason: new AiError.InvalidOutputError({ description }),
  });

const mapProviderResponse = (
  response: ProviderResponse,
  count?: number,
): Effect.Effect<ImageResponse, AiError.AiError> => {
  if (Array.isReadonlyArrayEmpty(response.images)) {
    return Effect.fail(invalidProviderResponse("Provider returned no images"));
  }
  if (count !== undefined && response.images.length > count) {
    return Effect.fail(
      invalidProviderResponse(
        `Provider returned ${response.images.length} images but at most ${count} were requested`,
      ),
    );
  }
  const images = response.images.map(
    (image) => new ImagePart({ data: image.data, mediaType: image.mediaType }),
  );
  return Effect.succeed(
    new ImageResponse({
      images,
      usage: new ImageUsage({ inputTokens: response.usage.inputTokens }),
      metadata: response.metadata,
    }),
  );
};

/**
 * Creates an `ImageModel` service from a provider generate implementation — the
 * analogue of `EmbeddingModel.make`.
 *
 * **Details**
 *
 * The provider must return at least one image and no more than the requested
 * `count` (when set); violations fail with `AiError.InvalidOutputError`.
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
  readonly generate: (options: ProviderOptions) => Effect.Effect<ProviderResponse, AiError.AiError>;
}): Effect.Effect<Service> =>
  Effect.sync(() =>
    ImageModel.of({
      [TypeId]: TypeId,
      generate: (options) =>
        params.generate(options).pipe(
          Effect.flatMap((response) => mapProviderResponse(response, options.count)),
          (effect) =>
            Effect.withSpan(effect, "ImageModel.generate", {
              attributes: { "gen_ai.operation.name": "image_generation" },
              captureStackTrace: false,
            }),
        ),
    }),
  );

/**
 * Whether `input` is a `ImageModel` service built with {@link make}.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import { ImageModel } from "@thomasfosterau/effect-ext";
 *
 * assert.ok(!ImageModel.isImageModel({}));
 * ```
 *
 * @category guards
 *
 * @since 0.11.0
 */
export const isImageModel = (input: unknown): input is Service =>
  Predicate.hasProperty(input, TypeId);

/**
 * Calls `generate` on the current `ImageModel` service.
 *
 * @example
 * ```ts
 * import { ImageModel } from "@thomasfosterau/effect-ext";
 *
 * // Provide a `ImageModel` layer (a provider package's) to run it.
 * const program = ImageModel.generate({ prompt: "a lighthouse at dusk" });
 * ```
 *
 * @category accessors
 *
 * @since 0.11.0
 */
export const generate = (
  options: ImageOptions,
): Effect.Effect<ImageResponse, AiError.AiError, ImageModel> =>
  Effect.flatMap(ImageModel, (model) => model.generate(options));
