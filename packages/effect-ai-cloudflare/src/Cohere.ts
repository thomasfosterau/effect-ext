/**
 * Cohere `EmbeddingModel` and `RerankerModel` providers routed through a
 * Cloudflare AI Gateway, by Worker binding or public HTTPS endpoint. The
 * provider key is BYOK, configured on the gateway.
 *
 * The routes delegate to `@thomasfosterau/effect-ai-cohere` through its
 * `apiUrl` contract. Every constructor requires an `HttpClient` from its
 * caller; URL layers accept either an explicit gateway value or a caller-
 * supplied `Config`.
 *
 * @module Cohere
 *
 * @copyright Thomas Foster
 */

import {
  CohereClient,
  CohereEmbeddingModel,
  CohereRerankerModel,
} from "@thomasfosterau/effect-ai-cohere";
import type * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { EmbeddingModel } from "effect/ai";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as RerankerModel from "@thomasfosterau/effect-ext/RerankerModel";
import { gatewayUrl, type Options as BindingOptions, type GatewayProvider } from "./Binding";
import type { GatewayRequestOptions } from "./Gateway";
import { embeddingBatchKey, gatewayClient, withLogMetadata } from "./internal/gateway";
import * as Url from "./Url";

/** The AI Gateway provider slug for Cohere (a {@link GatewayProvider}). */
const COHERE_PROVIDER: GatewayProvider = "cohere";

/** Cohere's embedding model, re-exported so rotation is one edit in one place. */
export const EMBEDDING_MODEL = CohereEmbeddingModel.EMBEDDING_MODEL;

/** Cohere's reranker model, re-exported so rotation is one edit in one place. */
export const RERANK_MODEL = CohereRerankerModel.RERANK_MODEL;

/** The embedding output dimension pinned on every request. */
export const EMBEDDING_DIMENSIONS = CohereEmbeddingModel.EMBEDDING_DIMENSIONS;

/** Caller options shared by both embedding transports. */
export interface EmbeddingOptions {
  /**
   * Cohere's retrieval-aware input type — embed stored documents with
   * `"search_document"` and search queries with `"search_query"`.
   */
  readonly inputType: "search_document" | "search_query";
}

const makeWithClient = <A>(
  model: Effect.Effect<A, never, CohereClient.CohereClient>,
  client: Effect.Effect<CohereClient.Service, never, HttpClient.HttpClient>,
): Effect.Effect<A, never, HttpClient.HttpClient> =>
  model.pipe(Effect.provideServiceEffect(CohereClient.CohereClient, client));

const cohereClient = (apiUrl: string, requestOptions?: GatewayRequestOptions) =>
  CohereClient.make({ apiUrl, transformClient: gatewayClient(requestOptions) });

const cohereClientUrl = ({ gateway, requestOptions }: Url.Options) => {
  const authHeader = Url.cfAigAuthorizationHeader(gateway);
  return CohereClient.make({
    apiUrl: Url.gatewayBaseUrl(gateway, COHERE_PROVIDER),
    transformClient: (client) =>
      client.pipe(
        gatewayClient(requestOptions),
        HttpClient.mapRequest(HttpClientRequest.setHeaders(authHeader)),
        Url.redactGatewayToken,
      ),
  });
};

/** Cohere's embedding model, batching only calls the gateway may treat alike. */
const cohereEmbeddings = ({ inputType }: EmbeddingOptions) =>
  CohereEmbeddingModel.make({ inputType, batchKey: embeddingBatchKey });

/** Cohere's reranker, its responses carrying the gateway's log ids. */
const cohereReranker = Effect.map(CohereRerankerModel.make(), (service) =>
  RerankerModel.RerankerModel.of({
    ...service,
    rerank: (request) =>
      withLogMetadata(
        service.rerank(request),
        ({ results, usage }, metadata) =>
          new RerankerModel.RerankResponse({ results, usage, metadata }),
      ),
  }),
);

/**
 * Constructs an `EmbeddingModel` through the gateway route resolved by a
 * Worker `AI` binding. Requires an `HttpClient` in context.
 */
export const makeEmbeddingModel = (
  options: EmbeddingOptions & BindingOptions,
): Effect.Effect<EmbeddingModel.EmbeddingModel, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const apiUrl = yield* gatewayUrl(options.binding, COHERE_PROVIDER);
    return yield* makeWithClient(
      cohereEmbeddings(options),
      cohereClient(apiUrl, options.requestOptions),
    );
  });

/** Provides the binding-routed `EmbeddingModel` as a layer. */
export const embeddingLayer = (
  options: EmbeddingOptions & BindingOptions,
): Layer.Layer<EmbeddingModel.EmbeddingModel, never, HttpClient.HttpClient> =>
  Layer.effect(EmbeddingModel.EmbeddingModel, makeEmbeddingModel(options));

const makeEmbeddingModelUrl = (
  options: EmbeddingOptions & Url.Options,
): Effect.Effect<EmbeddingModel.EmbeddingModel, never, HttpClient.HttpClient> =>
  makeWithClient(cohereEmbeddings(options), cohereClientUrl(options));

/** Provides an `EmbeddingModel` over an explicit public gateway URL. */
export const embeddingLayerUrl = (
  options: EmbeddingOptions & Url.Options,
): Layer.Layer<EmbeddingModel.EmbeddingModel, never, HttpClient.HttpClient> =>
  Layer.effect(EmbeddingModel.EmbeddingModel, makeEmbeddingModelUrl(options));

/**
 * Provides an `EmbeddingModel` over the public gateway URL, loading the gateway
 * through `options.gateway` (defaults to `Url.gatewayUrlConfig`).
 */
export const embeddingLayerUrlConfig = (
  options: EmbeddingOptions & Url.ConfigOptions,
): Layer.Layer<EmbeddingModel.EmbeddingModel, Config.ConfigError, HttpClient.HttpClient> =>
  Layer.unwrap(
    Effect.map(options.gateway ?? Url.gatewayUrlConfig, (gateway) =>
      embeddingLayerUrl({ ...options, gateway }),
    ),
  );

/**
 * Constructs a `RerankerModel.Service` through the gateway route resolved by a
 * Worker `AI` binding. Requires an `HttpClient` in context.
 */
export const makeReranker = (
  options: BindingOptions,
): Effect.Effect<RerankerModel.Service, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const apiUrl = yield* gatewayUrl(options.binding, COHERE_PROVIDER);
    return yield* makeWithClient(cohereReranker, cohereClient(apiUrl, options.requestOptions));
  });

/** Provides the binding-routed `RerankerModel` as a layer. */
export const rerankerLayer = (
  options: BindingOptions,
): Layer.Layer<RerankerModel.RerankerModel, never, HttpClient.HttpClient> =>
  Layer.effect(RerankerModel.RerankerModel, makeReranker(options));

const makeRerankerUrl = (
  options: Url.Options,
): Effect.Effect<RerankerModel.Service, never, HttpClient.HttpClient> =>
  makeWithClient(cohereReranker, cohereClientUrl(options));

/** Provides a `RerankerModel` over an explicit public gateway URL. */
export const rerankerLayerUrl = (
  options: Url.Options,
): Layer.Layer<RerankerModel.RerankerModel, never, HttpClient.HttpClient> =>
  Layer.effect(RerankerModel.RerankerModel, makeRerankerUrl(options));

/**
 * Provides a `RerankerModel` over the public gateway URL, loading the gateway
 * through `options.gateway` (defaults to `Url.gatewayUrlConfig`).
 */
export const rerankerLayerUrlConfig = (
  options?: Url.ConfigOptions,
): Layer.Layer<RerankerModel.RerankerModel, Config.ConfigError, HttpClient.HttpClient> =>
  Layer.unwrap(
    Effect.map(options?.gateway ?? Url.gatewayUrlConfig, (gateway) =>
      rerankerLayerUrl({ ...options, gateway }),
    ),
  );
