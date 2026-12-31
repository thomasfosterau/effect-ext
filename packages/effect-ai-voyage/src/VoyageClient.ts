/**
 * `VoyageClient` — the low-level Effect service for Voyage AI's
 * `/v1/embeddings`, `/v1/multimodalembeddings` and `/v1/rerank` endpoints. It wraps an `HttpClient` with
 * base-URL prefixing and bearer authentication, then exposes one call per
 * endpoint, each mapping every failure into the unified `AiError` type.
 * `VoyageEmbeddingModel` and `VoyageRerankerModel` are built on top of it.
 *
 * There is no `@effect/ai-voyage` package to repoint, so — like this repo's
 * Mistral client — the wire format is decoded directly here against the
 * schemas in `internal/wire`. The `apiUrl` override is a contract, not a
 * convenience: a routing layer (the Cloudflare AI Gateway) repoints the
 * client through it for BYOK. Responses decode leniently: unknown or missing
 * fields never fail an otherwise-valid response.
 *
 * @module VoyageClient
 *
 * @copyright Thomas Foster
 */

import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Struct from "effect/Struct";
import type * as AiError from "effect/ai/AiError";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Errors from "./internal/errors";
import * as Wire from "./internal/wire";

/** The default Voyage AI API base URL. */
export const defaultApiUrl = "https://api.voyageai.com";

/** The embeddings endpoint path, appended to the base URL. */
const EMBEDDINGS_PATH = "/v1/embeddings";

/** The contextualized chunk embeddings endpoint path, appended to the base URL. */
const CONTEXTUALIZED_EMBEDDINGS_PATH = "/v1/contextualizedembeddings";

/** The multimodal embeddings endpoint path, appended to the base URL. */
const MULTIMODAL_EMBEDDINGS_PATH = "/v1/multimodalembeddings";

/** The rerank endpoint path, appended to the base URL. */
const RERANK_PATH = "/v1/rerank";

// =============================================================================
// Service Interface
// =============================================================================

/**
 * The Voyage client service. Every method surfaces only `AiError` on the
 * error channel, so consumers never handle transport- or schema-level
 * failures directly.
 */
export interface Service {
  /**
   * Requests embeddings for one or more inputs, returning the decoded body
   * paired with the raw HTTP response (the latter carries request details
   * used to annotate response metadata).
   */
  readonly createEmbeddings: (
    request: Wire.EmbeddingRequest,
  ) => Effect.Effect<
    readonly [body: Wire.EmbeddingResponse, response: HttpClientResponse.HttpClientResponse],
    AiError.AiError
  >;

  /**
   * Requests contextualized chunk embeddings, one list of chunks per
   * document, returning the decoded body paired with the raw HTTP response.
   */
  readonly createContextualizedEmbeddings: (
    request: Wire.ContextualizedEmbeddingRequest,
  ) => Effect.Effect<
    readonly [
      body: Wire.ContextualizedEmbeddingResponse,
      response: HttpClientResponse.HttpClientResponse,
    ],
    AiError.AiError
  >;

  /**
   * Requests embeddings of interleaved text, images and video, returning the
   * decoded body paired with the raw HTTP response.
   */
  readonly createMultimodalEmbeddings: (
    request: Wire.MultimodalEmbeddingRequest,
  ) => Effect.Effect<
    readonly [
      body: Wire.MultimodalEmbeddingResponse,
      response: HttpClientResponse.HttpClientResponse,
    ],
    AiError.AiError
  >;

  /**
   * Reranks documents against a query, returning the decoded body paired
   * with the raw HTTP response.
   */
  readonly createRerank: (
    request: Wire.RerankRequest,
  ) => Effect.Effect<
    readonly [body: Wire.RerankResponse, response: HttpClientResponse.HttpClientResponse],
    AiError.AiError
  >;
}

/**
 * Service tag for the Voyage client.
 *
 * @see {@link make} for constructing the client effectfully
 * @see {@link layer} for providing it from explicit options
 * @see {@link layerConfig} for providing it from `Config`
 */
export class VoyageClient extends Context.Service<VoyageClient, Service>()(
  "@thomasfosterau/effect-ai-voyage/VoyageClient",
) {}

// =============================================================================
// Options
// =============================================================================

/** Configuration for constructing a {@link VoyageClient}. */
export interface Options {
  /**
   * The Voyage API key. Sent as a bearer token. Omit for proxied setups
   * (e.g. a gateway that injects the credential) or tests — requests then
   * carry no `authorization` header.
   */
  readonly apiKey?: Redacted.Redacted;
  /**
   * The base URL for the API. Override to target a proxy or a routing layer
   * (the Cloudflare AI Gateway repoints the client here for BYOK).
   *
   * @default "https://api.voyageai.com"
   */
  readonly apiUrl?: string;
  /**
   * Optional transformer for the underlying `HttpClient` (middleware,
   * logging, custom retry, etc.).
   */
  readonly transformClient?: (client: HttpClient.HttpClient) => HttpClient.HttpClient;
}

// =============================================================================
// Constructor
// =============================================================================

/**
 * Constructs a {@link Service} from explicit {@link Options}. Requires an
 * `HttpClient` in context.
 *
 * @see {@link layer} for providing the client as a `Layer`
 * @see {@link layerConfig} for loading settings from `Config`
 */
export const make = Effect.fnUntraced(function* (
  options: Options,
): Effect.fn.Return<Service, never, HttpClient.HttpClient> {
  const baseClient = yield* HttpClient.HttpClient;

  const httpClient = baseClient.pipe(
    HttpClient.mapRequest((request) =>
      request.pipe(
        HttpClientRequest.prependUrl(options.apiUrl ?? defaultApiUrl),
        Predicate.isNotUndefined(options.apiKey)
          ? HttpClientRequest.bearerToken(Redacted.value(options.apiKey))
          : identity,
        HttpClientRequest.acceptJson,
      ),
    ),
    Predicate.isNotUndefined(options.transformClient) ? options.transformClient : identity,
  );

  const httpClientOk = HttpClient.filterStatusOk(httpClient);

  const createEmbeddings: Service["createEmbeddings"] = (request) => {
    const httpRequest = HttpClientRequest.post(EMBEDDINGS_PATH, {
      body: HttpBody.jsonUnsafe(request),
    });
    return httpClientOk.execute(httpRequest).pipe(
      Effect.flatMap((response) =>
        HttpClientResponse.schemaBodyJson(Wire.EmbeddingResponse)(response).pipe(
          Effect.map((body) => [body, response] as const),
        ),
      ),
      Effect.catchTags({
        HttpClientError: (error: HttpClientError.HttpClientError) =>
          Errors.mapHttpClientError(error, "createEmbeddings"),
        SchemaError: (error) => Effect.fail(Errors.mapSchemaError(error, "createEmbeddings")),
      }),
    );
  };

  const createRerank: Service["createRerank"] = (request) => {
    const httpRequest = HttpClientRequest.post(RERANK_PATH, {
      body: HttpBody.jsonUnsafe(request),
    });
    return httpClientOk.execute(httpRequest).pipe(
      Effect.flatMap((response) =>
        HttpClientResponse.schemaBodyJson(Wire.RerankResponse)(response).pipe(
          Effect.map((body) => [body, response] as const),
        ),
      ),
      Effect.catchTags({
        HttpClientError: (error: HttpClientError.HttpClientError) =>
          Errors.mapHttpClientError(error, "createRerank"),
        SchemaError: (error) => Effect.fail(Errors.mapSchemaError(error, "createRerank")),
      }),
    );
  };

  const createContextualizedEmbeddings: Service["createContextualizedEmbeddings"] = (request) => {
    const httpRequest = HttpClientRequest.post(CONTEXTUALIZED_EMBEDDINGS_PATH, {
      body: HttpBody.jsonUnsafe(request),
    });
    return httpClientOk.execute(httpRequest).pipe(
      Effect.flatMap((response) =>
        HttpClientResponse.schemaBodyJson(Wire.ContextualizedEmbeddingResponse)(response).pipe(
          Effect.map((body) => [body, response] as const),
        ),
      ),
      Effect.catchTags({
        HttpClientError: (error: HttpClientError.HttpClientError) =>
          Errors.mapHttpClientError(error, "createContextualizedEmbeddings"),
        SchemaError: (error) =>
          Effect.fail(Errors.mapSchemaError(error, "createContextualizedEmbeddings")),
      }),
    );
  };

  const createMultimodalEmbeddings: Service["createMultimodalEmbeddings"] = (request) => {
    const httpRequest = HttpClientRequest.post(MULTIMODAL_EMBEDDINGS_PATH, {
      body: HttpBody.jsonUnsafe(request),
    });
    return httpClientOk.execute(httpRequest).pipe(
      Effect.flatMap((response) =>
        HttpClientResponse.schemaBodyJson(Wire.MultimodalEmbeddingResponse)(response).pipe(
          Effect.map((body) => [body, response] as const),
        ),
      ),
      Effect.catchTags({
        HttpClientError: (error: HttpClientError.HttpClientError) =>
          Errors.mapHttpClientError(error, "createMultimodalEmbeddings"),
        SchemaError: (error) =>
          Effect.fail(Errors.mapSchemaError(error, "createMultimodalEmbeddings")),
      }),
    );
  };

  return VoyageClient.of({
    createEmbeddings,
    createContextualizedEmbeddings,
    createMultimodalEmbeddings,
    createRerank,
  });
});

// =============================================================================
// Layers
// =============================================================================

/**
 * Provides {@link VoyageClient} as a `Layer` from explicit {@link Options}.
 */
export const layer = (options: Options): Layer.Layer<VoyageClient, never, HttpClient.HttpClient> =>
  Layer.effect(VoyageClient, make(options));

/**
 * Provides {@link VoyageClient} as a `Layer`, loading its settings through
 * Effect's `Config` module (e.g. from environment variables or a secrets
 * provider). Each option is a `Config`; the layer fails with a `ConfigError`
 * when one cannot be read.
 */
export const layerConfig = (options?: {
  readonly apiKey?: Config.Config<Redacted.Redacted>;
  readonly apiUrl?: Config.Config<string>;
  readonly transformClient?: (client: HttpClient.HttpClient) => HttpClient.HttpClient;
}): Layer.Layer<VoyageClient, Config.ConfigError, HttpClient.HttpClient> =>
  Layer.effect(
    VoyageClient,
    Effect.gen(function* () {
      const settings = yield* Config.all(Struct.pick(options ?? {}, ["apiKey", "apiUrl"]));
      return yield* make({ ...settings, ...Struct.pick(options ?? {}, ["transformClient"]) });
    }),
  );
