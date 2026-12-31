/**
 * Defines the provider-neutral service for text-to-speech synthesis.
 *
 * A `SpeechModel` turns text into audio — the sibling of `LanguageModel` and
 * `EmbeddingModel` from `effect/ai` (which has no speech module yet).
 * It exposes both a one-shot surface (`generate`, returning the full audio
 * buffer) and a streaming surface (`stream`, emitting audio chunks), and
 * represents provider failures as `AiError` values.
 *
 * The shape mirrors `EmbeddingModel`: a provider supplies `generate` and
 * `stream` functions through {@link make}, and the one-shot result is validated
 * (non-empty audio) before being returned.
 *
 * @since 0.1.0
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { AiError, Response } from "effect/ai";

/**
 * Brand carried by every `SpeechModel` service built with {@link make}.
 *
 * @category type IDs
 *
 * @since 0.11.0
 */
export const TypeId = "~@thomasfosterau/effect-ext/SpeechModel";

/**
 * The type of {@link TypeId}.
 *
 * @category type IDs
 *
 * @since 0.11.0
 */
export type TypeId = typeof TypeId;

/**
 * Service tag for speech (text-to-speech) model operations.
 *
 * **When to use**
 *
 * Use to retrieve or provide the speech model service for an `Effect` program
 * that synthesises audio from text.
 *
 * @see {@link Service} for the service contract provided by this tag
 * @see {@link make} for constructing a speech model service from a provider
 *
 * @category services
 *
 * @since 0.1.0
 */
export class SpeechModel extends Context.Service<SpeechModel, Service>()(
  "@thomasfosterau/effect-ext/SpeechModel",
) {}

/**
 * Represents usage metadata for a speech synthesis operation.
 *
 * **Details**
 *
 * `inputCharacters` is `undefined` when the provider does not report usage.
 *
 * @category models
 *
 * @since 0.1.0
 */
export class SpeechUsage extends Schema.Class<SpeechUsage, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/SpeechModel/SpeechUsage",
)({
  inputCharacters: Schema.optional(Schema.Finite),
}) {}

/**
 * Response for a one-shot speech synthesis request.
 *
 * @see {@link SpeechUsage} for usage metadata
 *
 * @category models
 *
 * @since 0.1.0
 */
export class SpeechResponse extends Schema.Class<SpeechResponse, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/SpeechModel/SpeechResponse",
)({
  /** The synthesised audio bytes. */
  audio: Schema.Uint8Array,
  /** IANA media type of the audio (e.g. `audio/mpeg`). */
  mediaType: Schema.String,
  usage: SpeechUsage,
  /** Provider-specific response metadata (request ids and the like), keyed by provider. */
  metadata: Schema.optional(Response.ProviderMetadata),
}) {}

/**
 * Caller-facing input options for a speech synthesis request.
 *
 * @category options
 *
 * @since 0.1.0
 */
export interface SpeechOptions {
  /** The text to synthesise. */
  readonly text: string;
  /** Provider voice identifier (provider default when omitted). */
  readonly voice?: string;
  /** Desired audio container/codec (e.g. `mp3`, `wav`, `pcm`). */
  readonly format?: string;
  /** Desired sample rate in Hz. */
  readonly sampleRate?: number;
}

/**
 * Provider input options for speech synthesis requests.
 *
 * @category options
 *
 * @since 0.1.0
 */
export interface ProviderOptions {
  readonly text: string;
  readonly voice?: string;
  readonly format?: string;
  readonly sampleRate?: number;
}

/**
 * Provider response contract for the one-shot surface, consumed by {@link make}.
 *
 * @category models
 *
 * @since 0.1.0
 */
export interface ProviderResponse {
  readonly audio: Uint8Array;
  readonly mediaType: string;
  readonly usage: { readonly inputCharacters: number | undefined };
  readonly metadata?: Response.ProviderMetadata | undefined;
}

/**
 * Defines the service interface for speech operations.
 *
 * @category models
 *
 * @since 0.1.0
 */
export interface Service {
  readonly [TypeId]: TypeId;
  readonly generate: (options: SpeechOptions) => Effect.Effect<SpeechResponse, AiError.AiError>;
  readonly stream: (options: SpeechOptions) => Stream.Stream<Uint8Array, AiError.AiError>;
}

const invalidProviderResponse = (description: string): AiError.AiError =>
  AiError.make({
    module: "SpeechModel",
    method: "generate",
    reason: new AiError.InvalidOutputError({ description }),
  });

const mapProviderResponse = (
  response: ProviderResponse,
): Effect.Effect<SpeechResponse, AiError.AiError> => {
  if (response.audio.byteLength === 0) {
    return Effect.fail(invalidProviderResponse("Provider returned an empty audio buffer"));
  }
  return Effect.succeed(
    new SpeechResponse({
      audio: response.audio,
      mediaType: response.mediaType,
      usage: new SpeechUsage({ inputCharacters: response.usage.inputCharacters }),
      metadata: response.metadata,
    }),
  );
};

/**
 * Creates a `SpeechModel` service from provider synthesis implementations — the
 * analogue of `EmbeddingModel.make`.
 *
 * **Details**
 *
 * The `generate` hook backs the one-shot surface; its audio buffer must be
 * non-empty or the call fails with `AiError.InvalidOutputError`. The `stream`
 * hook backs the streaming surface and is passed through unchanged, wrapped in a
 * tracing span.
 *
 * @see {@link Service} for the service shape returned by this constructor
 * @see {@link ProviderOptions} for the input passed to the provider implementations
 * @see {@link ProviderResponse} for the one-shot provider response contract
 *
 * @category constructors
 *
 * @since 0.1.0
 */
export const make = (params: {
  readonly generate: (options: ProviderOptions) => Effect.Effect<ProviderResponse, AiError.AiError>;
  readonly stream: (options: ProviderOptions) => Stream.Stream<Uint8Array, AiError.AiError>;
}): Effect.Effect<Service> =>
  Effect.sync(() =>
    SpeechModel.of({
      [TypeId]: TypeId,
      generate: (options) =>
        params.generate(options).pipe(Effect.flatMap(mapProviderResponse), (effect) =>
          Effect.withSpan(effect, "SpeechModel.generate", {
            attributes: { "gen_ai.operation.name": "text_to_speech" },
            captureStackTrace: false,
          }),
        ),
      stream: (options) =>
        params.stream(options).pipe((stream) =>
          Stream.withSpan(stream, "SpeechModel.stream", {
            attributes: { "gen_ai.operation.name": "text_to_speech" },
            captureStackTrace: false,
          }),
        ),
    }),
  );

/**
 * Whether `input` is a `SpeechModel` service built with {@link make}.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import { SpeechModel } from "@thomasfosterau/effect-ext";
 *
 * assert.ok(!SpeechModel.isSpeechModel({}));
 * ```
 *
 * @category guards
 *
 * @since 0.11.0
 */
export const isSpeechModel = (input: unknown): input is Service =>
  Predicate.hasProperty(input, TypeId);

/**
 * Calls `generate` on the current `SpeechModel` service.
 *
 * @example
 * ```ts
 * import { SpeechModel } from "@thomasfosterau/effect-ext";
 *
 * // Provide a `SpeechModel` layer (a provider package's) to run it.
 * const program = SpeechModel.generate({ text: "Hello" });
 * ```
 *
 * @category accessors
 *
 * @since 0.11.0
 */
export const generate = (
  options: SpeechOptions,
): Effect.Effect<SpeechResponse, AiError.AiError, SpeechModel> =>
  Effect.flatMap(SpeechModel, (model) => model.generate(options));

/**
 * Calls `stream` on the current `SpeechModel` service.
 *
 * @example
 * ```ts
 * import { SpeechModel } from "@thomasfosterau/effect-ext";
 *
 * // Provide a `SpeechModel` layer (a provider package's) to run it.
 * const audio = SpeechModel.stream({ text: "Hello" });
 * ```
 *
 * @category accessors
 *
 * @since 0.11.0
 */
export const stream = (
  options: SpeechOptions,
): Stream.Stream<Uint8Array, AiError.AiError, SpeechModel> =>
  Stream.unwrap(Effect.map(SpeechModel, (model) => model.stream(options)));
