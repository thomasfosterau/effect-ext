/**
 * Defines the provider-neutral service for embedding text, images and video
 * into one vector space.
 *
 * `effect/ai`'s `EmbeddingModel` embeds strings. A `MultimodalEmbeddingModel`
 * embeds sequences of parts, so a caption can be searched with a photo, or a
 * page of text and figures indexed as one vector.
 *
 * The shape mirrors `EmbeddingModel`: providers supply one `embed` function
 * and the media they accept through {@link make}, inputs are checked against
 * those limits before the provider is called, and every failure is an
 * `AiError`.
 *
 * **Gotchas**
 *
 * - `embed` with no `inputs` returns an empty response without calling the
 *   provider.
 * - Vectors of different models, or from an `EmbeddingModel`, are not
 *   comparable unless the provider says so.
 *
 * @since 0.15.0
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { AiError, EmbeddingModel, Response } from "effect/ai";
import { imagePixels } from "./internal/image-size.ts";
import { DataUrl } from "./Mime.ts";
import * as MediaType from "./mime/media-type.ts";

/**
 * Brand carried by every `MultimodalEmbeddingModel` service built with {@link make}.
 *
 * @category type IDs
 *
 * @since 0.15.0
 */
export const TypeId = "~@thomasfosterau/effect-ext/MultimodalEmbeddingModel";

/**
 * The type of {@link TypeId}.
 *
 * @category type IDs
 *
 * @since 0.15.0
 */
export type TypeId = typeof TypeId;

/**
 * Service tag for multimodal embedding operations.
 *
 * @see {@link make} for constructing the service from a provider
 *
 * @category services
 *
 * @since 0.15.0
 */
export class MultimodalEmbeddingModel extends Context.Service<MultimodalEmbeddingModel, Service>()(
  "@thomasfosterau/effect-ext/MultimodalEmbeddingModel",
) {}

/**
 * What an embed operation used. Each count is `undefined` when the provider
 * does not report it, or was not called.
 *
 * @category models
 *
 * @since 0.15.0
 */
export class MultimodalEmbeddingUsage extends Schema.Class<
  MultimodalEmbeddingUsage,
  { readonly brand: unique symbol }
>("@thomasfosterau/effect-ext/MultimodalEmbeddingModel/MultimodalEmbeddingUsage")({
  inputTokens: Schema.optional(Schema.Finite),
}) {}

/**
 * Response for one embed request: a vector per input, in input order.
 *
 * @category models
 *
 * @since 0.15.0
 */
export class EmbedResponse extends Schema.Class<EmbedResponse, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/MultimodalEmbeddingModel/EmbedResponse",
)({
  embeddings: Schema.Array(EmbeddingModel.EmbedResponse),
  usage: MultimodalEmbeddingUsage,
  /** Provider-specific response metadata (request ids and the like), keyed by provider. */
  metadata: Schema.optional(Response.ProviderMetadata),
}) {}

/**
 * Text within an input.
 *
 * @category models
 *
 * @since 0.15.0
 */
export interface TextPart {
  readonly _tag: "Text";
  readonly text: string;
}

/**
 * An image's or a video's bytes, or a URL. An `http(s)` URL is for the
 * provider to fetch, and a `data:` URL is read here.
 *
 * @category models
 *
 * @since 0.15.0
 */
export interface Media {
  readonly data: Uint8Array | URL;
  /** The IANA media type, such as `image/png`. */
  readonly mediaType: MediaType.MediaType;
}

/**
 * An image within an input.
 *
 * @category models
 *
 * @since 0.15.0
 */
export interface ImagePart extends Media {
  readonly _tag: "Image";
}

/**
 * A video within an input.
 *
 * @category models
 *
 * @since 0.15.0
 */
export interface VideoPart extends Media {
  readonly _tag: "Video";
}

/**
 * One part of an input.
 *
 * @category models
 *
 * @since 0.15.0
 */
export type ContentPart = TextPart | ImagePart | VideoPart;

/**
 * Text as a {@link ContentPart}.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import { MultimodalEmbeddingModel } from "@thomasfosterau/effect-ext";
 *
 * assert.deepStrictEqual(MultimodalEmbeddingModel.text("a cat"), { _tag: "Text", text: "a cat" });
 * ```
 *
 * @category constructors
 *
 * @since 0.15.0
 */
export const text = (value: string): TextPart => ({ _tag: "Text", text: value });

/**
 * An image as a {@link ContentPart}.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import { Mime, MultimodalEmbeddingModel } from "@thomasfosterau/effect-ext";
 *
 * const photo = MultimodalEmbeddingModel.image(new URL("https://example.com/cat.png"), Mime.MediaType.MediaType.make("image/png"));
 * assert.strictEqual(photo._tag, "Image");
 * ```
 *
 * @category constructors
 *
 * @since 0.15.0
 */
export const image = (data: Uint8Array | URL, mediaType: MediaType.MediaType): ImagePart => ({
  _tag: "Image",
  data,
  mediaType,
});

/**
 * A video as a {@link ContentPart}.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import { Mime, MultimodalEmbeddingModel } from "@thomasfosterau/effect-ext";
 *
 * const clip = MultimodalEmbeddingModel.video(new URL("https://example.com/cat.mp4"), Mime.MediaType.MediaType.make("video/mp4"));
 * assert.strictEqual(clip._tag, "Video");
 * ```
 *
 * @category constructors
 *
 * @since 0.15.0
 */
export const video = (data: Uint8Array | URL, mediaType: MediaType.MediaType): VideoPart => ({
  _tag: "Video",
  data,
  mediaType,
});

/**
 * What an embedding is for. Providers embed the two differently, so embed
 * stored items as `"document"` and what you search with as `"query"`.
 *
 * @category options
 *
 * @since 0.15.0
 */
export type InputType = "query" | "document";

/**
 * Caller-facing input options for an embed request.
 *
 * @category options
 *
 * @since 0.15.0
 */
export interface EmbedOptions {
  /** The inputs, each a sequence of parts that becomes one vector. */
  readonly inputs: ReadonlyArray<ReadonlyArray<ContentPart>>;
  /** The provider's own default applies when omitted. */
  readonly inputType?: InputType;
}

/**
 * An image as a provider receives it.
 *
 * @category options
 *
 * @since 0.15.0
 */
export interface ProviderImagePart extends ImagePart {
  /** How many pixels the image has, when it came as bytes in a format whose header could be read. */
  readonly pixels: Option.Option<number>;
}

/**
 * One part of an input as a provider receives it: any media is within the
 * provider's {@link MediaLimits}, its media type is in lower case and without
 * parameters, and a `URL` is always `http(s)`.
 *
 * @category options
 *
 * @since 0.15.0
 */
export type ProviderPart = TextPart | ProviderImagePart | VideoPart;

/**
 * Provider input options for embed requests: at least one input, each with at
 * least one part.
 *
 * @category options
 *
 * @since 0.15.0
 */
export interface ProviderOptions {
  readonly inputs: ReadonlyArray<ReadonlyArray<ProviderPart>>;
  readonly inputType?: InputType;
}

/**
 * Provider response contract consumed by {@link make}: one vector per input,
 * in input order.
 *
 * @category models
 *
 * @since 0.15.0
 */
export interface ProviderResponse {
  readonly results: ReadonlyArray<ReadonlyArray<number>>;
  readonly usage: { readonly inputTokens: number | undefined };
  readonly metadata?: Response.ProviderMetadata | undefined;
}

/**
 * What a provider accepts of one kind of media.
 *
 * @category options
 *
 * @since 0.15.0
 */
export interface MediaLimits {
  /** Accepted media types, without parameters. */
  readonly mediaTypes: ReadonlyArray<MediaType.MediaType>;
  /** Whether the provider fetches `http(s)` URLs itself. */
  readonly acceptsUrls: boolean;
  /** The largest file, checked when the part has bytes. */
  readonly maxBytes?: number;
  /** The most pixels in an image, checked when the part has bytes whose header can be read. */
  readonly maxPixels?: number;
}

/**
 * The media a provider accepts. A kind it leaves out is refused.
 *
 * @category options
 *
 * @since 0.15.0
 */
export interface Accepts {
  readonly image?: MediaLimits;
  readonly video?: MediaLimits;
}

/**
 * Defines the service interface for multimodal embedding operations.
 *
 * @category models
 *
 * @since 0.15.0
 */
export interface Service {
  readonly [TypeId]: TypeId;
  readonly embed: (options: EmbedOptions) => Effect.Effect<EmbedResponse, AiError.AiError>;
}

const invalidInput = (description: string): AiError.AiError =>
  AiError.make({
    module: "MultimodalEmbeddingModel",
    method: "embed",
    reason: new AiError.InvalidUserInputError({ description }),
  });

/** A `data:` URL's bytes; any other data as it is. */
const inlineData = (part: Media): Option.Option<Uint8Array | URL> =>
  part.data instanceof URL && part.data.protocol === "data:"
    ? Option.map(DataUrl.process(part.data), (decoded) => decoded.body)
    : Option.some(part.data);

/** Media within the limits, with the pixels counted for an image. */
type CheckedMedia = Omit<ProviderImagePart, "_tag">;

/** Checks one image or video against `limits`; `where` names it in the failure. */
const checkMedia = (
  kind: "image" | "video",
  part: Media,
  where: string,
  limits: Option.Option<MediaLimits>,
): Effect.Effect<CheckedMedia, AiError.AiError> =>
  Effect.gen(function* () {
    if (Option.isNone(limits)) {
      return yield* invalidInput(`${where}: this model does not accept ${kind}s`);
    }
    const { acceptsUrls, maxBytes, maxPixels, mediaTypes } = limits.value;
    const mediaType = Option.liftPredicate(MediaType.essence(part.mediaType), (found) =>
      mediaTypes.includes(found),
    );
    if (Option.isNone(mediaType)) {
      return yield* invalidInput(
        `${where}: this model does not accept ${part.mediaType} ${kind}s, only ${mediaTypes.join(", ")}`,
      );
    }
    const data = inlineData(part);
    if (Option.isNone(data)) {
      return yield* invalidInput(`${where}: the ${kind}'s data: URL could not be read`);
    }
    const checked = { mediaType: mediaType.value };
    if (data.value instanceof URL) {
      if (!acceptsUrls) {
        return yield* invalidInput(
          `${where}: this model does not fetch URLs; pass the ${kind}'s bytes`,
        );
      }
      return data.value.protocol === "https:" || data.value.protocol === "http:"
        ? { ...checked, data: data.value, pixels: Option.none() }
        : yield* invalidInput(`${where}: a ${data.value.protocol} URL is not one to fetch`);
    }
    const bytes = data.value;
    if (Predicate.isNotUndefined(maxBytes) && bytes.byteLength > maxBytes) {
      return yield* invalidInput(
        `${where}: the ${kind} is ${bytes.byteLength} bytes, over this model's ${maxBytes}`,
      );
    }
    const pixels = imagePixels(bytes);
    if (
      Predicate.isNotUndefined(maxPixels) &&
      Option.exists(pixels, (count) => count > maxPixels)
    ) {
      return yield* invalidInput(
        `${where}: the ${kind} has more than this model's ${maxPixels} pixels`,
      );
    }

    return { ...checked, data: bytes, pixels };
  });

const checkInput = (
  parts: ReadonlyArray<ContentPart>,
  input: number,
  accepts: Accepts,
): Effect.Effect<ReadonlyArray<ProviderPart>, AiError.AiError> =>
  Array.isReadonlyArrayEmpty(parts)
    ? Effect.fail(invalidInput(`Input ${input} has no parts`))
    : Effect.forEach(
        parts,
        (part, index) => {
          const where = `Input ${input}, part ${index}`;
          return Match.valueTags(part, {
            Text: (value): Effect.Effect<ProviderPart, AiError.AiError> => Effect.succeed(value),
            Image: (value) =>
              Effect.map(
                checkMedia("image", value, where, Option.fromUndefinedOr(accepts.image)),
                (media) => ({ _tag: "Image" as const, ...media }),
              ),
            Video: (value) =>
              Effect.map(
                checkMedia("video", value, where, Option.fromUndefinedOr(accepts.video)),
                ({ data, mediaType }) => ({ _tag: "Video" as const, data, mediaType }),
              ),
          });
        },
        { concurrency: 1 },
      );

const mapProviderResponse = (
  inputCount: number,
  response: ProviderResponse,
): Effect.Effect<EmbedResponse, AiError.AiError> =>
  response.results.length === inputCount
    ? Effect.succeed(
        new EmbedResponse({
          embeddings: Array.map(
            response.results,
            (vector) => new EmbeddingModel.EmbedResponse({ vector }),
          ),
          usage: new MultimodalEmbeddingUsage({ inputTokens: response.usage.inputTokens }),
          metadata: response.metadata,
        }),
      )
    : Effect.fail(
        AiError.make({
          module: "MultimodalEmbeddingModel",
          method: "embed",
          reason: new AiError.InvalidOutputError({
            description: `Provider returned ${response.results.length} embeddings but ${inputCount} were requested`,
          }),
        }),
      );

/**
 * Creates a `MultimodalEmbeddingModel` service from a provider embed
 * implementation — the analogue of `EmbeddingModel.make`.
 *
 * **Details**
 *
 * An input with no parts, or with media outside `accepts`, fails with
 * `AiError.InvalidUserInputError` before the provider is called. The provider
 * must return one vector per input, or the call fails with
 * `AiError.InvalidOutputError`.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import * as Effect from "effect/Effect";
 * import { Mime, MultimodalEmbeddingModel } from "@thomasfosterau/effect-ext";
 *
 * const textOnly = MultimodalEmbeddingModel.make({
 *   accepts: {},
 *   embed: ({ inputs }) =>
 *     Effect.succeed({
 *       results: inputs.map((parts) => [parts.length]),
 *       usage: { inputTokens: undefined },
 *     }),
 * });
 *
 * const refused = Effect.runSync(
 *   MultimodalEmbeddingModel.embed({
 *     inputs: [[MultimodalEmbeddingModel.image(new Uint8Array(), Mime.MediaType.MediaType.make("image/png"))]],
 *   }).pipe(
 *     Effect.provideServiceEffect(MultimodalEmbeddingModel.MultimodalEmbeddingModel, textOnly),
 *     Effect.flip,
 *   ),
 * );
 * assert.strictEqual(refused.reason._tag, "InvalidUserInputError");
 * ```
 *
 * @category constructors
 *
 * @since 0.15.0
 */
export const make = (params: {
  /** The media the provider accepts, checked before `embed` is called. */
  readonly accepts: Accepts;
  readonly embed: (options: ProviderOptions) => Effect.Effect<ProviderResponse, AiError.AiError>;
}): Effect.Effect<Service> =>
  Effect.sync(() =>
    MultimodalEmbeddingModel.of({
      [TypeId]: TypeId,
      embed: (options) =>
        (Array.isReadonlyArrayEmpty(options.inputs)
          ? Effect.succeed(
              new EmbedResponse({ embeddings: [], usage: new MultimodalEmbeddingUsage({}) }),
            )
          : Effect.forEach(
              options.inputs,
              (parts, index) => checkInput(parts, index, params.accepts),
              { concurrency: 1 },
            ).pipe(
              Effect.flatMap((inputs) => params.embed({ ...options, inputs })),
              Effect.flatMap((response) => mapProviderResponse(options.inputs.length, response)),
            )
        ).pipe((effect) =>
          Effect.withSpan(effect, "MultimodalEmbeddingModel.embed", {
            attributes: { "gen_ai.operation.name": "embeddings" },
            captureStackTrace: false,
          }),
        ),
    }),
  );

/**
 * Whether `input` is a `MultimodalEmbeddingModel` service built with {@link make}.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import { MultimodalEmbeddingModel } from "@thomasfosterau/effect-ext";
 *
 * assert.ok(!MultimodalEmbeddingModel.isMultimodalEmbeddingModel({}));
 * ```
 *
 * @category guards
 *
 * @since 0.15.0
 */
export const isMultimodalEmbeddingModel = (input: unknown): input is Service =>
  Predicate.hasProperty(input, TypeId);

/**
 * Embeds inputs with the current `MultimodalEmbeddingModel` service.
 *
 * @example
 * ```ts
 * import { Mime, MultimodalEmbeddingModel } from "@thomasfosterau/effect-ext";
 *
 * const jpeg = Mime.MediaType.MediaType.make("image/jpeg");
 *
 * // Provide a `MultimodalEmbeddingModel` layer (a provider package's) to run it.
 * const program = MultimodalEmbeddingModel.embed({
 *   inputType: "document",
 *   inputs: [
 *     [
 *       MultimodalEmbeddingModel.text("The harbour at dawn"),
 *       MultimodalEmbeddingModel.image(new URL("https://example.com/harbour.jpg"), jpeg),
 *     ],
 *   ],
 * });
 * ```
 *
 * @category accessors
 *
 * @since 0.15.0
 */
export const embed = (
  options: EmbedOptions,
): Effect.Effect<EmbedResponse, AiError.AiError, MultimodalEmbeddingModel> =>
  Effect.flatMap(MultimodalEmbeddingModel, (model) => model.embed(options));
