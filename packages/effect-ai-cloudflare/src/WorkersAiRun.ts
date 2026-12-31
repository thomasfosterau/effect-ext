/**
 * Models run with `env.AI.run`, or with its REST twin where there is no
 * binding: an `EmbeddingModel`, and `effect-ext`'s `RerankerModel`,
 * `SpeechModel` and `ImageModel`, and a `TranscriptionModel`.
 *
 * The models need a {@link WorkersAiRun}, which says how to reach Workers AI:
 * {@link layer} for a Worker's binding, {@link layerUrl} and
 * {@link layerUrlConfig} for REST. Each goes through an AI Gateway if you
 * name one.
 *
 * Every failure is an `AiError` whose `metadata.cloudflare.errorCode` is
 * Workers AI's own error code, where it gave one.
 *
 * @module WorkersAiRun
 *
 * @copyright Thomas Foster
 */

import * as Array from "effect/Array";
import type * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Random from "effect/Random";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  AiError,
  EmbeddingModel,
  type Response as AiResponse,
  TranscriptionModel,
} from "effect/ai";
import * as Base64 from "effect/encoding/Base64";
import {
  HttpBody,
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import {
  annotateCurrentSpan,
  makeErrorMappers,
  optionalField,
} from "@thomasfosterau/effect-ext/AiProvider";
import * as ImageModel from "@thomasfosterau/effect-ext/ImageModel";
import * as Mime from "@thomasfosterau/effect-ext/Mime";
import { fields } from "@thomasfosterau/effect-ext/OptionalKey";
import * as RerankerModel from "@thomasfosterau/effect-ext/RerankerModel";
import * as SpeechModel from "@thomasfosterau/effect-ext/SpeechModel";
import type { DefaultRequestOptions } from "./Gateway";
import {
  recordLog,
  type RunGatewayOptions,
  runGatewayOptions,
  toMetadata,
} from "./internal/gateway";
import { collectLogs } from "./internal/logs";
import {
  aiUrl,
  loadRestOptions,
  embeddingsInChunks,
  reasonOf,
  type RestConfigOptions,
  type RestOptions,
  viaGateway,
} from "./internal/workers-ai";
import type { TextEmbeddingModel } from "./WorkersAi";

export type { RestConfigOptions, RestOptions } from "./internal/workers-ai";

/** A model's input, as Workers AI documents it for that model. */
export type ModelInput = Readonly<Record<string, Schema.Json>>;

/** The options {@link RunBinding} is called with. */
export interface RunOptions {
  /** Asks for the response as it came, so its status and headers can be read. */
  readonly returnRawResponse: true;
  /** Cancels the call when the calling fiber is interrupted. */
  readonly signal: AbortSignal;
  /** The gateway to route through, and its controls. */
  readonly gateway?: RunGatewayOptions;
}

/**
 * The slice of the Worker's `AI` binding (`env.AI`) this module calls. A
 * binding typed `Ai` by `@cloudflare/workers-types` is assignable to it.
 */
export interface RunBinding {
  run(model: string, input: ModelInput, options: RunOptions): Promise<Response>;
}

/** One model run. */
export interface RunRequest {
  /** The model id, as `"@cf/baai/bge-reranker-base"`. */
  readonly model: string;
  readonly input: ModelInput;
  /** The `AiError.method` a failure carries. */
  readonly method: string;
}

/** Runs models; see {@link WorkersAiRun}. */
export interface Service {
  /** Runs one model, failing with an `AiError` unless it answers with a 2xx status. */
  readonly run: (
    request: RunRequest,
  ) => Effect.Effect<HttpClientResponse.HttpClientResponse, AiError.AiError>;
}

/** How this module's models reach Workers AI. */
export class WorkersAiRun extends Context.Service<WorkersAiRun, Service>()(
  "@thomasfosterau/effect-ai-cloudflare/WorkersAiRun",
) {}

/** Options for {@link layer}. */
export interface BindingOptions extends DefaultRequestOptions {
  /** The Worker's `AI` binding, `env.AI`. */
  readonly ai: RunBinding;
  /** The AI Gateway to route through. `requestOptions` does nothing without one. */
  readonly gatewayId?: string;
}

const MODULE = "WorkersAiRun";

const failure = (method: string, reason: AiError.AiErrorReason): AiError.AiError =>
  AiError.make({ module: MODULE, method, reason });

const Errors = makeErrorMappers({ module: MODULE, provider: "Workers AI" });

/** The response of a run that worked, or the `AiError` its status and body come to. */
const checked =
  (method: string) =>
  (
    response: HttpClientResponse.HttpClientResponse,
  ): Effect.Effect<HttpClientResponse.HttpClientResponse, AiError.AiError> =>
    response.status >= 200 && response.status < 300
      ? Effect.succeed(response)
      : Effect.gen(function* () {
          const body = yield* Effect.orElseSucceed(response.text, () => "");
          return yield* failure(method, yield* reasonOf(response.status, response.headers, body));
        });

const bindingFailure = (
  { model, method }: RunRequest,
  reason: "TransportError" | "EncodeError",
  description: string,
): AiError.AiError =>
  failure(
    method,
    new AiError.NetworkError({ reason, method: "POST", url: `workers-ai://${model}`, description }),
  );

/** Runs models through the Worker's `AI` binding. */
export const layer = ({
  ai,
  gatewayId,
  requestOptions,
}: BindingOptions): Layer.Layer<WorkersAiRun> =>
  Layer.succeed(WorkersAiRun, {
    run: Effect.fnUntraced(function* (request) {
      const gateway = yield* Effect.transposeOption(
        Option.map(Option.fromUndefinedOr(gatewayId), (id) =>
          runGatewayOptions(id, requestOptions),
        ),
      ).pipe(
        Effect.mapError((error) =>
          bindingFailure(
            request,
            "EncodeError",
            `Invalid AI Gateway request options: ${error.message}`,
          ),
        ),
      );
      const response = yield* Effect.tryPromise({
        try: (signal) =>
          ai.run(request.model, request.input, {
            returnRawResponse: true,
            signal,
            ...optionalField("gateway", gateway),
          }),
        catch: (cause) =>
          bindingFailure(
            request,
            "TransportError",
            `Workers AI could not be called: ${String(cause)}`,
          ),
      });
      const read = HttpClientResponse.fromWeb(
        HttpClientRequest.post(`workers-ai://${request.model}`),
        response,
      );
      yield* recordLog(read.headers);
      return yield* checked(request.method)(read);
    }),
  });

/** Runs models over Cloudflare's REST API. Requires an `HttpClient`. */
export const layerUrl = (
  options: RestOptions,
): Layer.Layer<WorkersAiRun, never, HttpClient.HttpClient> =>
  Layer.effect(
    WorkersAiRun,
    Effect.map(HttpClient.HttpClient, (httpClient) => {
      const client = viaGateway(options)(httpClient);
      return {
        run: ({ model, input, method }) =>
          HttpClientRequest.post(`${aiUrl(options)}/run/${model}`, {
            body: HttpBody.jsonUnsafe(input),
          }).pipe(
            HttpClientRequest.bearerToken(Redacted.value(options.apiToken)),
            client.execute,
            Effect.catch((error) => Errors.mapHttpClientError(error, method)),
            Effect.flatMap(checked(method)),
          ),
      };
    }),
  );

/**
 * Runs models over Cloudflare's REST API, loading the account id and API
 * token through `Config` (`CF_ACCOUNT_ID` and `CF_API_TOKEN` by default).
 * Requires an `HttpClient`.
 */
export const layerUrlConfig = (
  options: RestConfigOptions = {},
): Layer.Layer<WorkersAiRun, Config.ConfigError, HttpClient.HttpClient> =>
  Layer.unwrap(Effect.map(loadRestOptions(options), layerUrl));

/** What every model here can be told. */
export interface ModelOptions {
  /**
   * Further fields of the model's input, as Workers AI documents them, such
   * as `{ steps: 8 }`. The fields this module sets win.
   */
  readonly input?: ModelInput;
}

/** Reads a run's JSON answer: the REST API wraps it in an envelope, the binding doesn't. */
const jsonAs =
  <A, I>(schema: Schema.Codec<A, I>, method: string) =>
  (response: HttpClientResponse.HttpClientResponse): Effect.Effect<A, AiError.AiError> =>
    response.json.pipe(
      Effect.flatMap((body) =>
        Schema.decodeUnknownEffect(schema)(
          Predicate.hasProperty(body, "result") ? body.result : body,
        ),
      ),
      Effect.catchTags({
        HttpClientError: (error: HttpClientError.HttpClientError) =>
          Errors.mapHttpClientError(error, method),
        SchemaError: (error) => Effect.fail(Errors.mapSchemaError(error, method)),
      }),
    );

const bytesOf =
  (method: string) =>
  (response: HttpClientResponse.HttpClientResponse): Effect.Effect<Uint8Array, AiError.AiError> =>
    response.arrayBuffer.pipe(
      Effect.map((buffer) => new Uint8Array(buffer)),
      Effect.catch((error) => Errors.mapHttpClientError(error, method)),
    );

const decodeBase64 = (method: string, text: string): Effect.Effect<Uint8Array, AiError.AiError> =>
  Effect.mapError(Effect.fromResult(Base64.decode(text)), () =>
    failure(
      method,
      new AiError.InvalidOutputError({ description: "Workers AI returned invalid base64" }),
    ),
  );

const annotate = (operation: string, model: string) =>
  annotateCurrentSpan({
    provider: { name: "cloudflare" },
    operation: { name: operation },
    request: { model },
  });

/** Pairs a result with the log ids of the gateway requests behind it, as response metadata. */
const withMetadata = <A>(
  self: Effect.Effect<A, AiError.AiError>,
): Effect.Effect<readonly [value: A, metadata: AiResponse.ProviderMetadata], AiError.AiError> =>
  Effect.map(collectLogs(self), ([value, logs]) => [value, toMetadata(logs)]);

/** The media type a response declares, without its parameters. */
const mediaTypeOf = (
  response: HttpClientResponse.HttpClientResponse,
): Option.Option<Mime.MediaType.MediaType> =>
  Option.fromUndefinedOr(response.headers["content-type"]).pipe(
    Option.flatMap(Mime.MediaType.parse),
    Option.map(Mime.MediaType.essence),
  );

/** Options for {@link embeddingLayer}. */
export interface EmbeddingOptions extends ModelOptions {
  readonly model: TextEmbeddingModel;
}

const Embeddings = Schema.Struct({ data: Schema.Array(Schema.Array(Schema.Finite)) });

/**
 * Provides an `EmbeddingModel`. Inputs beyond the 100 a request takes are
 * split into several. Workers AI doesn't report the tokens used.
 */
export const embeddingLayer = ({
  model,
  input,
}: EmbeddingOptions): Layer.Layer<EmbeddingModel.EmbeddingModel, never, WorkersAiRun> =>
  Layer.effect(
    EmbeddingModel.EmbeddingModel,
    Effect.flatMap(WorkersAiRun, ({ run }) =>
      embeddingsInChunks(model, (inputs) =>
        run({ model, input: { ...input, text: inputs }, method: "embedMany" }).pipe(
          Effect.flatMap(jsonAs(Embeddings, "embedMany")),
          Effect.map(({ data }) => ({
            results: Array.map(data, (vector) => [...vector]),
            usage: { inputTokens: undefined },
          })),
        ),
      ),
    ),
  );

/** A Workers AI reranker. Any other id is accepted. */
export type RerankingModel = "@cf/baai/bge-reranker-base" | (string & Record<never, never>);

/** Options for {@link rerankerLayer}. */
export interface RerankerOptions extends ModelOptions {
  /** @default "@cf/baai/bge-reranker-base" */
  readonly model?: RerankingModel;
}

const Usage = Schema.optional(
  Schema.NullOr(Schema.Struct({ prompt_tokens: Schema.optional(Schema.NullOr(Schema.Finite)) })),
);

const Ranking = Schema.Struct({
  response: Schema.Array(Schema.Struct({ id: Schema.Int, score: Schema.Finite })),
  usage: Usage,
});

/** Provides a `RerankerModel`. */
export const rerankerLayer = ({
  model = "@cf/baai/bge-reranker-base",
  input,
}: RerankerOptions = {}): Layer.Layer<RerankerModel.RerankerModel, never, WorkersAiRun> =>
  Layer.effect(
    RerankerModel.RerankerModel,
    Effect.flatMap(WorkersAiRun, ({ run }) =>
      RerankerModel.make({
        rerank: Effect.fnUntraced(function* ({ query, documents, topN }) {
          yield* annotate("rerank", model);
          const [ranking, metadata] = yield* run({
            model,
            input: {
              ...input,
              query,
              contexts: Array.map(documents, (text) => ({ text })),
              ...fields({ top_k: topN }),
            },
            method: "rerank",
          }).pipe(Effect.flatMap(jsonAs(Ranking, "rerank")), withMetadata);

          return {
            results: Array.map(ranking.response, ({ id, score }) => ({
              index: id,
              relevanceScore: score,
            })),
            usage: { inputTokens: ranking.usage?.prompt_tokens ?? undefined },
            metadata,
          };
        }),
      }),
    ),
  );

/**
 * A Workers AI transcription model. Another id is accepted if it takes and
 * gives what `whisper-large-v3-turbo` does.
 */
export type SpeechToTextModel =
  | "@cf/openai/whisper-large-v3-turbo"
  | (string & Record<never, never>);

/** Options for {@link transcriptionLayer}. */
export interface TranscriptionOptions extends ModelOptions {
  /** @default "@cf/openai/whisper-large-v3-turbo" */
  readonly model?: SpeechToTextModel;
}

const Offset = Schema.optional(Schema.NullOr(Schema.Finite));

const Transcript = Schema.Struct({
  text: Schema.String,
  transcription_info: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        language: Schema.optional(Schema.NullOr(Schema.String)),
        duration: Offset,
      }),
    ),
  ),
  segments: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          text: Schema.optional(Schema.NullOr(Schema.String)),
          start: Offset,
          end: Offset,
        }),
      ),
    ),
  ),
});
type Transcript = typeof Transcript.Type;

const toSegments = ({ segments }: Transcript): ReadonlyArray<TranscriptionModel.Segment> =>
  Array.getSomes(
    Array.map(segments ?? [], ({ text, start, end }) =>
      Option.map(
        Option.all({ start: Option.fromNullishOr(start), end: Option.fromNullishOr(end) }),
        (offsets) => ({
          text: text ?? "",
          start: Duration.seconds(offsets.start),
          end: Duration.seconds(offsets.end),
        }),
      ),
    ),
  );

/** The recording as base64, which is how the model takes it. */
const audioOf = ({ data }: TranscriptionModel.Recording): Effect.Effect<string, AiError.AiError> =>
  Match.value(data).pipe(
    Match.when(Predicate.isString, (text) => Effect.succeed(text)),
    Match.when(Predicate.isUint8Array, (bytes) => Effect.succeed(Base64.encode(bytes))),
    Match.orElse(() =>
      Effect.fail(
        failure(
          "transcribe",
          new AiError.InvalidUserInputError({
            description: "Workers AI fetches no URLs: pass the recording's bytes",
          }),
        ),
      ),
    ),
  );

/**
 * Provides a `TranscriptionModel`. It takes a recording's bytes, not a URL,
 * and has no live transcription.
 */
export const transcriptionLayer = ({
  model = "@cf/openai/whisper-large-v3-turbo",
  input,
}: TranscriptionOptions = {}): Layer.Layer<
  TranscriptionModel.TranscriptionModel,
  never,
  WorkersAiRun
> =>
  Layer.effect(
    TranscriptionModel.TranscriptionModel,
    Effect.flatMap(WorkersAiRun, ({ run }) =>
      TranscriptionModel.make({
        transcribe: Effect.fnUntraced(function* (options) {
          yield* annotate("speech_to_text", model);
          const audio = yield* audioOf(options.audio);
          const [transcript, metadata] = yield* run({
            model,
            input: { ...input, audio, ...fields({ language: options.language }) },
            method: "transcribe",
          }).pipe(Effect.flatMap(jsonAs(Transcript, "transcribe")), withMetadata);

          const duration = Option.map(
            Option.fromNullishOr(transcript.transcription_info?.duration),
            Duration.seconds,
          );
          return {
            text: transcript.text,
            ...optionalField(
              "language",
              Option.fromNullishOr(transcript.transcription_info?.language),
            ),
            ...optionalField("duration", duration),
            ...optionalField(
              "segments",
              Option.liftPredicate(toSegments(transcript), Array.isReadonlyArrayNonEmpty),
            ),
            ...optionalField(
              "usage",
              Option.map(duration, (audioDuration) => ({ audioDuration })),
            ),
            metadata,
          };
        }),
      }),
    ),
  );

/**
 * A Workers AI speech model: Deepgram's Aura. Another id is accepted if it
 * takes and gives what `aura-1` does.
 */
export type TextToSpeechModel =
  | "@cf/deepgram/aura-1"
  | "@cf/deepgram/aura-2-en"
  | "@cf/deepgram/aura-2-es"
  | (string & Record<never, never>);

/** Options for {@link speechLayer}. */
export interface SpeechOptions extends ModelOptions {
  /** @default "@cf/deepgram/aura-1" */
  readonly model?: TextToSpeechModel;
  /** The speaker for a call that names no `voice`. */
  readonly voice?: string;
}

/** The encoding and container for a format, and what to call the result. */
interface Format {
  readonly encoding: string;
  readonly container?: string;
  readonly mediaType: string;
}

const formatOf = (format: string): Format =>
  Match.value(format).pipe(
    Match.when("mp3", (encoding) => ({ encoding, mediaType: "audio/mpeg" })),
    Match.when("wav", () => ({
      encoding: "linear16",
      container: "wav",
      mediaType: "audio/wav",
    })),
    Match.when("pcm", () => ({
      encoding: "linear16",
      container: "none",
      mediaType: "audio/pcm",
    })),
    Match.whenOr("opus", "ogg", () => ({
      encoding: "opus",
      container: "ogg",
      mediaType: "audio/ogg",
    })),
    Match.orElse((encoding) => ({ encoding, mediaType: `audio/${encoding}` })),
  );

/**
 * Provides a `SpeechModel`. `format` is `mp3`, `wav`, `pcm`, `opus`, or an
 * `encoding` the model lists, such as `flac`. Workers AI doesn't report the
 * characters used.
 */
export const speechLayer = ({
  model = "@cf/deepgram/aura-1",
  voice,
  input,
}: SpeechOptions = {}): Layer.Layer<SpeechModel.SpeechModel, never, WorkersAiRun> => {
  const speak = (
    run: Service["run"],
    options: SpeechModel.ProviderOptions,
    method: string,
  ): Effect.Effect<HttpClientResponse.HttpClientResponse, AiError.AiError> => {
    const format = Option.map(Option.fromUndefinedOr(options.format), formatOf);
    return Effect.andThen(
      annotate("text_to_speech", model),
      run({
        model,
        input: {
          ...input,
          text: options.text,
          ...fields({ speaker: options.voice ?? voice, sample_rate: options.sampleRate }),
          ...optionalField(
            "encoding",
            Option.map(format, ({ encoding }) => encoding),
          ),
          ...optionalField(
            "container",
            Option.flatMapNullishOr(format, ({ container }) => container),
          ),
        },
        method,
      }),
    );
  };
  return Layer.effect(
    SpeechModel.SpeechModel,
    Effect.flatMap(WorkersAiRun, ({ run }) =>
      SpeechModel.make({
        generate: Effect.fnUntraced(function* (options) {
          const [{ audio, mediaType }, metadata] = yield* speak(run, options, "generate").pipe(
            Effect.flatMap((spoken) =>
              Effect.map(bytesOf("generate")(spoken), (bytes) => ({
                audio: bytes,
                mediaType: mediaTypeOf(spoken),
              })),
            ),
            withMetadata,
          );

          return {
            audio,
            mediaType: Option.getOrElse(
              mediaType,
              () => formatOf(options.format ?? "mp3").mediaType,
            ),
            usage: { inputCharacters: undefined },
            metadata,
          };
        }),
        stream: (options) =>
          Stream.unwrap(
            Effect.map(speak(run, options, "stream"), ({ stream }) =>
              stream.pipe(
                Stream.catch((error) =>
                  Stream.fromEffect(Errors.mapHttpClientError(error, "stream")),
                ),
              ),
            ),
          ),
      }),
    ),
  );
};

const FLUX_SCHNELL = "@cf/black-forest-labs/flux-1-schnell";

/**
 * A Workers AI image model. Another id is accepted if it takes a JSON prompt
 * (`flux-2` takes a form, so it doesn't work here).
 */
export type TextToImageModel =
  | typeof FLUX_SCHNELL
  | "@cf/bytedance/stable-diffusion-xl-lightning"
  | "@cf/leonardo/lucid-origin"
  | "@cf/leonardo/phoenix-1.0"
  | "@cf/lykon/dreamshaper-8-lcm"
  | "@cf/stabilityai/stable-diffusion-xl-base-1.0"
  | (string & Record<never, never>);

/** Options for {@link imageLayer}. */
export interface ImageOptions extends ModelOptions {
  /** @default "@cf/black-forest-labs/flux-1-schnell" */
  readonly model?: TextToImageModel;
}

const Picture = Schema.Struct({ image: Schema.String });

/** An image from either kind of model: base64 in JSON, or the file itself. */
const imageOf = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<ImageModel.ProviderResponse["images"][number], AiError.AiError> =>
  Effect.gen(function* () {
    const data = Option.exists(mediaTypeOf(response), (type) => type === "application/json")
      ? yield* Effect.flatMap(jsonAs(Picture, "generate")(response), ({ image }) =>
          decodeBase64("generate", image),
        )
      : yield* bytesOf("generate")(response);
    const mediaType = yield* Effect.mapError(Effect.fromOption(Mime.Sniff.matchImage(data)), () =>
      failure(
        "generate",
        new AiError.InvalidOutputError({ description: "Workers AI returned no image" }),
      ),
    );

    return { data, mediaType };
  });

const invalidImageRequest = (description: string): AiError.AiError =>
  failure("generate", new AiError.InvalidUserInputError({ description }));

const parseSize = Schema.decodeUnknownOption(
  Schema.TemplateLiteralParser([Schema.Int, "x", Schema.Int]),
);

/** `"1024x768"` as the fields the models take. */
const sizeFields = (
  model: string,
  size: string,
): Effect.Effect<{ readonly width: number; readonly height: number }, AiError.AiError> =>
  model === FLUX_SCHNELL
    ? Effect.fail(invalidImageRequest(`${FLUX_SCHNELL} makes images of one size: omit \`size\``))
    : Effect.fromOption(parseSize(size)).pipe(
        Effect.map(([width, , height]) => ({ width, height })),
        Effect.mapError(() => invalidImageRequest(`A size is like "1024x768", not "${size}"`)),
      );

/**
 * Provides an `ImageModel`. A run makes one image, so `count` of them take as
 * many runs, each with a seed of its own. The models choose the image's
 * format, which its `mediaType` gives, so `format` does nothing.
 */
export const imageLayer = ({ model = FLUX_SCHNELL, input }: ImageOptions = {}): Layer.Layer<
  ImageModel.ImageModel,
  never,
  WorkersAiRun
> =>
  Layer.effect(
    ImageModel.ImageModel,
    Effect.flatMap(WorkersAiRun, ({ run }) =>
      ImageModel.make({
        generate: Effect.fnUntraced(function* ({ prompt, size, count = 1 }) {
          yield* annotate("image_generation", model);
          const dimensions = yield* Effect.transposeOption(
            Option.map(Option.fromUndefinedOr(size), (given) => sizeFields(model, given)),
          );
          const seeds = yield* Effect.replicateEffect(
            Random.nextIntBetween(0, 2 ** 31),
            count > 1 ? count : 0,
          );
          const [images, metadata] = yield* Effect.forEach(
            Array.match(seeds, {
              onEmpty: () => [{}],
              onNonEmpty: (several) => Array.map(several, (seed) => ({ seed })),
            }),
            (seed) =>
              run({
                model,
                input: {
                  ...input,
                  ...seed,
                  prompt,
                  ...Option.getOrElse(dimensions, () => ({})),
                },
                method: "generate",
              }).pipe(Effect.flatMap(imageOf)),
            { concurrency: "unbounded" },
          ).pipe(withMetadata);

          return {
            images,
            usage: { inputTokens: undefined },
            metadata,
          };
        }),
      }),
    ),
  );
