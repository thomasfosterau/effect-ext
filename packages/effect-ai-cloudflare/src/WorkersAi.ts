/**
 * Workers AI through the Cloudflare AI Gateway, on the official
 * `@effect/ai-cloudflare` package. Its `CloudflareClient`,
 * `CloudflareDecisionModel` and `CloudflareSchema` are re-exported unchanged.
 *
 * The constructors wire that client to the same gateway as the other modules:
 * `gatewayId` routing plus the `cf-aig-authorization` token. Every constructor
 * requires an `HttpClient` from its caller. Config layers accept caller-
 * supplied `Config` values for the gateway, Cloudflare API token and API URL.
 * Workers AI uses REST only; there is no Worker-binding variant.
 *
 * @module WorkersAi
 *
 * @copyright Thomas Foster
 */

import * as CloudflareClient from "@effect/ai-cloudflare/CloudflareClient";
import * as CloudflareDecisionModel from "@effect/ai-cloudflare/CloudflareDecisionModel";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import { DecisionModel } from "effect/ai";
import { HttpClient, HttpClientRequest } from "effect/http";
import { fields } from "@thomasfosterau/effect-ext/OptionalKey";
import type { DefaultRequestOptions } from "./Gateway";
import { gatewayClient } from "./internal/gateway";
import * as Url from "./Url";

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
