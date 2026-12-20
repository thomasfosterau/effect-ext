/**
 * Cohere `EmbeddingModel` and `RerankerModel` providers routed through the
 * Cloudflare AI Gateway, BYOK. The provider key is configured once on the
 * caller's gateway (Cloudflare dashboard, provider keys) — never an env var,
 * so this module never takes or reads an API key.
 *
 * Like `Anthropic.ts`, this module repoints a first-party provider client at
 * the gateway rather than re-implementing the provider's wire format: the
 * `CohereClient` from `@thomasfosterau/effect-ai-cohere`, through its
 * `apiUrl` override — the contract a routing layer uses for BYOK. The pinned
 * models, request bodies and response decoding all stay in that package; this
 * module only resolves the gateway route URL (from the Worker binding or from
 * config) and hands it to the client.
 *
 * `makeEmbeddingModelFromUrl` and `makeRerankerFromUrl` are the
 * binding-free siblings — `Url.ts`'s config-resolved public HTTPS endpoint
 * instead of the Worker binding, for callers (a local CLI, a plain Node
 * process, CI) with no `AI` binding to ask.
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
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type * as RerankerModel from "@thomasfosterau/effect-ext/RerankerModel";
import { gatewayUrl, type GatewayBinding, type GatewayProvider } from "./Binding";
import * as Url from "./Url";

/** The AI Gateway provider slug for Cohere (a {@link GatewayProvider}). */
const COHERE_PROVIDER: GatewayProvider = "cohere";

/**
 * Cohere's embedding model. Re-exported from `@thomasfosterau/effect-ai-cohere`
 * so rotation is one edit in one place.
 */
export const EMBEDDING_MODEL = CohereEmbeddingModel.EMBEDDING_MODEL;

/**
 * Cohere's reranker model. Re-exported from `@thomasfosterau/effect-ai-cohere`
 * so rotation is one edit in one place.
 */
export const RERANK_MODEL = CohereRerankerModel.RERANK_MODEL;

/**
 * The embedding output dimension, pinned explicitly on every request rather
 * than trusting the model's default. Re-exported from
 * `@thomasfosterau/effect-ai-cohere` so rotation is one edit in one place.
 */
export const EMBEDDING_DIMENSIONS = CohereEmbeddingModel.EMBEDDING_DIMENSIONS;

/** Caller options shared by both embedding transports. */
export interface EmbeddingOptions {
  /**
   * Cohere's retrieval-aware input type — embed stored documents with
   * `"search_document"` and search queries with `"search_query"`.
   */
  readonly inputType: "search_document" | "search_query";
}

/**
 * Builds the `CohereClient` layer for the gateway route at `apiUrl`, with no
 * provider API key (BYOK: the gateway injects it upstream, so omitting
 * `apiKey` sends no `authorization` header), riding `FetchHttpClient`.
 */
const cohereClientLayer = (apiUrl: string) =>
  CohereClient.layer({ apiUrl }).pipe(Layer.provide(FetchHttpClient.layer));

/**
 * Builds the `CohereClient` layer for the gateway's public HTTPS endpoint,
 * with the `cf-aig-authorization` header added to every request and no
 * provider API key (BYOK: the gateway injects it upstream).
 */
const cohereClientLayerFromUrl = (gatewayConfig: Url.GatewayUrlConfig) => {
  const authHeader = Url.cfAigAuthorizationHeader(gatewayConfig);
  return CohereClient.layer({
    apiUrl: Url.gatewayBaseUrl(gatewayConfig, COHERE_PROVIDER),
    transformClient: (client) =>
      Url.redactGatewayToken(
        HttpClient.mapRequest(client, (request) =>
          HttpClientRequest.setHeaders(request, authHeader),
        ),
      ),
  }).pipe(Layer.provide(FetchHttpClient.layer));
};

/**
 * Builds an `EmbeddingModel` service backed by Cohere `embed-v5.0-pro` over the
 * gateway. `inputType` sets Cohere's retrieval-aware input type — embed
 * stored documents with `"search_document"` and search queries with
 * `"search_query"`.
 */
export const makeEmbeddingModel = (
  binding: GatewayBinding,
  options: EmbeddingOptions,
): Effect.Effect<EmbeddingModel.EmbeddingModel> =>
  Effect.gen(function* () {
    const apiUrl = yield* gatewayUrl(binding, COHERE_PROVIDER);
    return yield* CohereEmbeddingModel.make(options).pipe(
      Effect.provide(cohereClientLayer(apiUrl)),
    );
  });

/**
 * Builds an `EmbeddingModel` service backed by Cohere `embed-v5.0-pro` over the
 * AI Gateway's **public HTTPS endpoint** — the binding-free sibling of
 * {@link makeEmbeddingModel}, usable from a plain Node process, a
 * local CLI, or CI. `inputType` sets Cohere's retrieval-aware input type,
 * same as the binding-based variant.
 *
 * Config (`CF_ACCOUNT_ID`, `CF_AIG_GATEWAY_ID`, `CF_AIG_TOKEN`) is loaded
 * via `Url.gatewayUrlConfig`; a missing required value fails with a typed
 * `Config.ConfigError`. Provides `FetchHttpClient` internally, so the
 * returned effect carries no `HttpClient` (or Worker binding) requirement.
 */
export const makeEmbeddingModelFromUrl = (
  options: EmbeddingOptions,
): Effect.Effect<EmbeddingModel.EmbeddingModel, Config.ConfigError> =>
  Effect.gen(function* () {
    const gatewayConfig = yield* Url.gatewayUrlConfig;
    return yield* CohereEmbeddingModel.make(options).pipe(
      Effect.provide(cohereClientLayerFromUrl(gatewayConfig)),
    );
  });

/** Builds a `RerankerModel.Service` backed by Cohere `rerank-v5.0-pro` over the gateway. */
export const makeReranker = (binding: GatewayBinding): Effect.Effect<RerankerModel.Service> =>
  Effect.gen(function* () {
    const apiUrl = yield* gatewayUrl(binding, COHERE_PROVIDER);
    return yield* CohereRerankerModel.make().pipe(Effect.provide(cohereClientLayer(apiUrl)));
  });

/**
 * Builds a `RerankerModel.Service` backed by Cohere `rerank-v5.0-pro` over the
 * AI Gateway's **public HTTPS endpoint** — the binding-free sibling of
 * {@link makeReranker}, usable from a plain Node process, a local
 * CLI, or CI (an offline evaluation harness, say).
 *
 * Config (`CF_ACCOUNT_ID`, `CF_AIG_GATEWAY_ID`, `CF_AIG_TOKEN`) is resolved
 * **once at construction**, not per request — the base URL and the auth
 * header are pure string work over values that cannot change mid-run, and
 * re-deriving them per case of a two-hundred-case evaluation would be a
 * config read in a loop. A missing required value fails with a typed
 * `Config.ConfigError`. Provides `FetchHttpClient` internally, so the effect
 * carries no `HttpClient` (or Worker binding) requirement. Takes no options,
 * so it is a plain (lazy) Effect value rather than a zero-argument
 * constructor: `const reranker = yield* makeRerankerFromUrl`.
 */
export const makeRerankerFromUrl: Effect.Effect<RerankerModel.Service, Config.ConfigError> =
  Effect.gen(function* () {
    const gatewayConfig = yield* Url.gatewayUrlConfig;
    return cohereClientLayerFromUrl(gatewayConfig);
  }).pipe(
    Effect.flatMap((clientLayer) => CohereRerankerModel.make().pipe(Effect.provide(clientLayer))),
  );
