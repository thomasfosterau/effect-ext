/**
 * Workers AI through the Cloudflare AI Gateway, on the official
 * `@effect/ai-cloudflare` package. Its `CloudflareClient`,
 * `CloudflareDecisionModel` and `CloudflareSchema` are re-exported unchanged.
 *
 * The constructors wire that client to the same gateway as the other modules:
 * `gatewayId` routing plus the `cf-aig-authorization` token. Every constructor
 * requires an `HttpClient` from its caller. Config layers accept caller-
 * supplied `Config` values for the gateway, Cloudflare API token and API URL.
 *
 * The language and embedding models go through Workers AI's OpenAI-compatible
 * endpoints, on `@effect/ai-openai-compat`, with or without a gateway.
 *
 * This module uses REST only. For `env.AI`, and for reranking, transcription,
 * speech and images, see `WorkersAiRun`.
 *
 * @module WorkersAi
 *
 * @copyright Thomas Foster
 */

import * as CloudflareClient from "@effect/ai-cloudflare/CloudflareClient";
import * as CloudflareDecisionModel from "@effect/ai-cloudflare/CloudflareDecisionModel";
import * as OpenAiClient from "@effect/ai-openai-compat/OpenAiClient";
import * as OpenAiLanguageModel from "@effect/ai-openai-compat/OpenAiLanguageModel";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AiError, DecisionModel, EmbeddingModel, LanguageModel } from "effect/ai";
import { HttpClient, HttpClientRequest } from "effect/http";
import { fields } from "@thomasfosterau/effect-ext/OptionalKey";
import type { DefaultRequestOptions } from "./Gateway";
import { gatewayClient } from "./internal/gateway";
import {
  aiUrl,
  loadRestOptions,
  embeddingsInChunks,
  type RestConfigOptions,
  type RestOptions,
  viaGateway,
  withOpenAiErrors,
} from "./internal/workers-ai";
import * as Url from "./Url";

export type { RestConfigOptions, RestOptions } from "./internal/workers-ai";

export * as CloudflareClient from "@effect/ai-cloudflare/CloudflareClient";
export * as CloudflareDecisionModel from "@effect/ai-cloudflare/CloudflareDecisionModel";
export * as CloudflareSchema from "@effect/ai-cloudflare/CloudflareSchema";

/** Options for {@link makeCloudflareClient} and {@link cloudflareClientLayer}. */
export interface CloudflareClientOptions extends DefaultRequestOptions {
  /** The gateway's account id, gateway id and authenticated-gateway token. */
  readonly gateway: Url.GatewayUrlConfig;
  /** The Cloudflare API token Workers AI REST authenticates with. */
  readonly apiToken: Redacted.Redacted;
  /** Overrides the Workers AI REST base URL. */
  readonly apiUrl?: string;
  /** Customises the HTTP client after the gateway headers are set. */
  readonly transformClient?: (client: HttpClient.HttpClient) => HttpClient.HttpClient;
}

/** Config for {@link cloudflareClientLayerConfig}. */
export type CloudflareClientConfigOptions = Url.ConfigOptions & {
  /** The Cloudflare API token config. Defaults to `Config.Redacted("CF_API_TOKEN")`. */
  readonly apiToken?: Config.Config<Redacted.Redacted>;
  /** The Workers AI REST base URL config. */
  readonly apiUrl?: Config.Config<string>;
  /** Customises the HTTP client after the gateway headers are set. */
  readonly transformClient?: (client: HttpClient.HttpClient) => HttpClient.HttpClient;
};

/** Options for {@link makeDecisionModel} and {@link decisionModelLayer}. */
export type DecisionModelOptions = CloudflareClientOptions & {
  /** The Workers AI decision model id. */
  readonly model: CloudflareDecisionModel.Model;
};

/** Config for {@link decisionModelLayerConfig}. */
export type DecisionModelConfigOptions = CloudflareClientConfigOptions & {
  /** The Workers AI decision model id. */
  readonly model: CloudflareDecisionModel.Model;
};

/**
 * Constructs upstream's `CloudflareClient`, routed through an AI Gateway.
 * Requires an `HttpClient` in context.
 *
 * @example
 * ```ts
 * import { makeCloudflareClient } from "@thomasfosterau/effect-ai-cloudflare/WorkersAi";
 * import * as Effect from "effect/Effect";
 * import * as Redacted from "effect/Redacted";
 * import { FetchHttpClient } from "effect/http";
 *
 * const client = makeCloudflareClient({
 *   gateway: {
 *     accountId: "my-account",
 *     gatewayId: "my-gateway",
 *     token: Redacted.make("gateway-token"),
 *   },
 *   apiToken: Redacted.make("api-token"),
 * }).pipe(Effect.provide(FetchHttpClient.layer));
 * ```
 */
export const makeCloudflareClient = (
  options: CloudflareClientOptions,
): Effect.Effect<CloudflareClient.Service, never, HttpClient.HttpClient> => {
  const authHeader = Url.cfAigAuthorizationHeader(options.gateway);
  const transformClient = options.transformClient;
  return CloudflareClient.make({
    accountId: options.gateway.accountId,
    apiKey: options.apiToken,
    gatewayId: options.gateway.gatewayId,
    apiUrl: options.apiUrl,
    transformClient: (client) => {
      const routed = client.pipe(
        gatewayClient(options.requestOptions),
        HttpClient.mapRequest(HttpClientRequest.setHeaders(authHeader)),
      );
      return Url.redactGatewayToken(
        transformClient === undefined ? routed : transformClient(routed),
      );
    },
  });
};

/** Provides the gateway-routed `CloudflareClient` as a layer. */
export const cloudflareClientLayer = (
  options: CloudflareClientOptions,
): Layer.Layer<CloudflareClient.CloudflareClient, never, HttpClient.HttpClient> =>
  Layer.effect(CloudflareClient.CloudflareClient, makeCloudflareClient(options));

const resolveClientOptions = (
  options?: CloudflareClientConfigOptions,
): Effect.Effect<CloudflareClientOptions, Config.ConfigError> =>
  Effect.gen(function* () {
    const gateway = yield* options?.gateway ?? Url.gatewayUrlConfig;
    const apiToken = yield* options?.apiToken ?? Config.Redacted("CF_API_TOKEN");
    const apiUrl = options?.apiUrl === undefined ? undefined : yield* options.apiUrl;

    return {
      gateway,
      apiToken,
      ...fields({
        apiUrl,
        transformClient: options?.transformClient,
        requestOptions: options?.requestOptions,
      }),
    };
  });

/**
 * Provides a gateway-routed `CloudflareClient` from configuration. The gateway
 * defaults to `Url.gatewayUrlConfig` and the API token to `CF_API_TOKEN`; both
 * can be replaced with caller-supplied `Config` values.
 */
export const cloudflareClientLayerConfig = (
  options?: CloudflareClientConfigOptions,
): Layer.Layer<CloudflareClient.CloudflareClient, Config.ConfigError, HttpClient.HttpClient> =>
  Layer.unwrap(Effect.map(resolveClientOptions(options), cloudflareClientLayer));

/** Constructs a Workers AI `DecisionModel` through the AI Gateway. */
export const makeDecisionModel = (
  options: DecisionModelOptions,
): Effect.Effect<DecisionModel.DecisionModel, never, HttpClient.HttpClient> =>
  CloudflareDecisionModel.make(options).pipe(
    Effect.provideServiceEffect(CloudflareClient.CloudflareClient, makeCloudflareClient(options)),
  );

/** Provides a Workers AI `DecisionModel` through the AI Gateway as a layer. */
export const decisionModelLayer = (
  options: DecisionModelOptions,
): Layer.Layer<DecisionModel.DecisionModel, never, HttpClient.HttpClient> =>
  Layer.effect(DecisionModel.DecisionModel, makeDecisionModel(options));

/**
 * Provides a Workers AI `DecisionModel` from configuration, using the same
 * caller-supplied gateway, API token and API URL configs as
 * {@link cloudflareClientLayerConfig}.
 */
export const decisionModelLayerConfig = (
  options: DecisionModelConfigOptions,
): Layer.Layer<DecisionModel.DecisionModel, Config.ConfigError, HttpClient.HttpClient> =>
  Layer.unwrap(
    Effect.map(resolveClientOptions(options), (clientOptions) =>
      decisionModelLayer({ ...clientOptions, model: options.model }),
    ),
  );

/**
 * A Workers AI text generation model. The ids listed are for autocomplete;
 * any other is accepted, as Cloudflare adds and retires models.
 */
export type TextModel =
  | "@cf/deepseek-ai/deepseek-v4-flash-0731"
  | "@cf/google/gemma-4-26b-a4b-it"
  | "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
  | "@cf/meta/llama-4-scout-17b-16e-instruct"
  | "@cf/moonshotai/kimi-k2.6"
  | "@cf/openai/gpt-oss-120b"
  | "@cf/openai/gpt-oss-20b"
  | "@cf/qwen/qwen3-30b-a3b-fp8"
  | "@cf/zai-org/glm-5.3"
  | "@cf/zai-org/glm-5.3-flash"
  | (string & Record<never, never>);

/** A Workers AI text embedding model. Any other id is accepted. */
export type TextEmbeddingModel =
  | "@cf/baai/bge-base-en-v1.5"
  | "@cf/baai/bge-large-en-v1.5"
  | "@cf/baai/bge-m3"
  | "@cf/baai/bge-small-en-v1.5"
  | "@cf/google/embeddinggemma-300m"
  | "@cf/qwen/qwen3-embedding-0.6b"
  | (string & Record<never, never>);

/** What {@link makeLanguageModel} is told of the model. */
export interface LanguageModelSettings {
  readonly model: TextModel;
  /**
   * Defaults for every request, such as `max_output_tokens` and `temperature`.
   * `OpenAiLanguageModel.withConfigOverride` overrides them for one call.
   */
  readonly config?: Exclude<Parameters<typeof OpenAiLanguageModel.make>[0]["config"], undefined>;
}

/** Options for {@link makeLanguageModel} and {@link languageModelLayer}. */
export interface LanguageModelOptions extends RestOptions, LanguageModelSettings {}

/** Config for {@link languageModelLayerConfig}. */
export interface LanguageModelConfigOptions extends RestConfigOptions, LanguageModelSettings {}

/** Options for {@link makeEmbeddingModel} and {@link embeddingLayer}. */
export interface EmbeddingModelOptions extends RestOptions {
  readonly model: TextEmbeddingModel;
}

/** Config for {@link embeddingLayerConfig}. */
export interface EmbeddingModelConfigOptions extends RestConfigOptions {
  readonly model: TextEmbeddingModel;
}

const openAiClient = (options: RestOptions) =>
  OpenAiClient.make({
    apiKey: options.apiToken,
    apiUrl: `${aiUrl(options)}/v1`,
    transformClient: (client) => withOpenAiErrors(viaGateway(options)(client)),
  });

/**
 * Constructs a Workers AI `LanguageModel` over the OpenAI-compatible chat
 * endpoint. Requires an `HttpClient` in context.
 *
 * An `AiError`'s `metadata["openai-compat"].errorCode` is Workers AI's own
 * error code.
 */
export const makeLanguageModel = ({
  model,
  config,
  ...options
}: LanguageModelOptions): Effect.Effect<
  LanguageModel.LanguageModel,
  never,
  HttpClient.HttpClient
> =>
  OpenAiLanguageModel.make({ model, ...fields({ config }) }).pipe(
    Effect.provideServiceEffect(OpenAiClient.OpenAiClient, openAiClient(options)),
  );

/**
 * Provides a Workers AI `LanguageModel` as a layer.
 *
 * @example
 * ```ts
 * import { languageModelLayer } from "@thomasfosterau/effect-ai-cloudflare/WorkersAi";
 * import * as Layer from "effect/Layer";
 * import * as Redacted from "effect/Redacted";
 * import { FetchHttpClient } from "effect/http";
 *
 * const model = languageModelLayer({
 *   accountId: "my-account",
 *   apiToken: Redacted.make("api-token"),
 *   gatewayId: "my-gateway",
 *   model: "@cf/openai/gpt-oss-120b",
 * }).pipe(Layer.provide(FetchHttpClient.layer));
 * ```
 */
export const languageModelLayer = (
  options: LanguageModelOptions,
): Layer.Layer<LanguageModel.LanguageModel, never, HttpClient.HttpClient> =>
  Layer.effect(LanguageModel.LanguageModel, makeLanguageModel(options));

/**
 * Provides a Workers AI `LanguageModel` from configuration: the account id
 * and API token default to `CF_ACCOUNT_ID` and `CF_API_TOKEN`.
 */
export const languageModelLayerConfig = ({
  model,
  config,
  ...rest
}: LanguageModelConfigOptions): Layer.Layer<
  LanguageModel.LanguageModel,
  Config.ConfigError,
  HttpClient.HttpClient
> =>
  Layer.unwrap(
    Effect.map(loadRestOptions(rest), (options) =>
      languageModelLayer({ ...options, model, ...fields({ config }) }),
    ),
  );

const asVector = Schema.decodeUnknownOption(Schema.mutable(Schema.Array(Schema.Finite)));

const unreadableEmbeddings = AiError.make({
  module: "WorkersAi",
  method: "embedMany",
  reason: new AiError.InvalidOutputError({
    description: "Workers AI returned an embedding that is not a list of numbers",
  }),
});

/**
 * Constructs a Workers AI `EmbeddingModel` over the OpenAI-compatible
 * endpoint. Requires an `HttpClient` in context. Inputs beyond the 100 a
 * request takes are split into several.
 */
export const makeEmbeddingModel = ({
  model,
  ...options
}: EmbeddingModelOptions): Effect.Effect<
  EmbeddingModel.EmbeddingModel,
  never,
  HttpClient.HttpClient
> =>
  Effect.flatMap(openAiClient(options), (client) =>
    embeddingsInChunks(model, (inputs) =>
      Effect.gen(function* () {
        const { data, usage } = yield* client.createEmbedding({ model, input: [...inputs] });
        const results = yield* Effect.fromOption(
          Option.all(
            Array.map(
              Array.sortWith(data, ({ index }) => index, Order.Number),
              ({ embedding }) => asVector(embedding),
            ),
          ),
        ).pipe(Effect.mapError(() => unreadableEmbeddings));

        return { results, usage: { inputTokens: usage?.prompt_tokens } };
      }),
    ),
  );

/** Provides a Workers AI `EmbeddingModel` as a layer. */
export const embeddingLayer = (
  options: EmbeddingModelOptions,
): Layer.Layer<EmbeddingModel.EmbeddingModel, never, HttpClient.HttpClient> =>
  Layer.effect(EmbeddingModel.EmbeddingModel, makeEmbeddingModel(options));

/**
 * Provides a Workers AI `EmbeddingModel` from configuration, with
 * {@link languageModelLayerConfig}'s defaults.
 */
export const embeddingLayerConfig = ({
  model,
  ...rest
}: EmbeddingModelConfigOptions): Layer.Layer<
  EmbeddingModel.EmbeddingModel,
  Config.ConfigError,
  HttpClient.HttpClient
> =>
  Layer.unwrap(
    Effect.map(loadRestOptions(rest), (options) => embeddingLayer({ ...options, model })),
  );
