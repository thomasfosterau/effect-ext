/**
 * Anthropic `LanguageModel` routed through a Cloudflare AI Gateway, by Worker
 * binding or public HTTPS endpoint. The provider key is BYOK, configured on
 * the gateway, so this module never takes or reads an Anthropic API key.
 *
 * Every HTTP-backed constructor requires an `HttpClient` from its caller.
 * URL layers take an explicit gateway value, or load one through the
 * caller-supplied `Config` accepted by their `…LayerUrlConfig` variant.
 *
 * @module Anthropic
 *
 * @copyright Thomas Foster
 */

import { AnthropicClient, AnthropicLanguageModel } from "@effect/ai-anthropic";
import type * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { LanguageModel } from "effect/ai";
import { HttpClient, HttpClientRequest } from "effect/http";
import { gatewayUrl, type Options as BindingOptions } from "./Binding";
import { gatewayClient } from "./internal/gateway";
import * as Url from "./Url";

/** The AI Gateway provider slug for Anthropic (a `GatewayProvider`). */
const ANTHROPIC_PROVIDER = "anthropic";

/** Options for an Anthropic language model. */
export interface Options {
  /** The Anthropic model id. */
  readonly model: AnthropicLanguageModel.Model | (string & Record<never, never>);
}

const makeWithClient = (
  options: Options,
  client: Effect.Effect<AnthropicClient.Service, never, HttpClient.HttpClient>,
): Effect.Effect<LanguageModel.LanguageModel, never, HttpClient.HttpClient> =>
  AnthropicLanguageModel.make(options).pipe(
    Effect.provideServiceEffect(AnthropicClient.AnthropicClient, client),
  );

/**
 * Constructs a `LanguageModel` through the gateway route resolved by a Worker
 * `AI` binding. Requires an `HttpClient` in context.
 */
export const makeLanguageModel = (
  options: Options & BindingOptions,
): Effect.Effect<LanguageModel.LanguageModel, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const apiUrl = yield* gatewayUrl(options.binding, ANTHROPIC_PROVIDER);
    return yield* makeWithClient(
      options,
      AnthropicClient.make({
        apiUrl,
        apiKey: undefined,
        transformClient: gatewayClient(options.requestOptions),
      }),
    );
  });

/** Provides the binding-routed `LanguageModel` as a layer. */
export const languageModelLayer = (
  options: Options & BindingOptions,
): Layer.Layer<LanguageModel.LanguageModel, never, HttpClient.HttpClient> =>
  Layer.effect(LanguageModel.LanguageModel, makeLanguageModel(options));

const makeLanguageModelUrl = (
  options: Options & Url.Options,
): Effect.Effect<LanguageModel.LanguageModel, never, HttpClient.HttpClient> => {
  const authHeader = Url.cfAigAuthorizationHeader(options.gateway);
  return makeWithClient(
    options,
    AnthropicClient.make({
      apiUrl: Url.gatewayBaseUrl(options.gateway, ANTHROPIC_PROVIDER),
      apiKey: undefined,
      transformClient: (client) =>
        client.pipe(
          gatewayClient(options.requestOptions),
          HttpClient.mapRequest(HttpClientRequest.setHeaders(authHeader)),
          Url.redactGatewayToken,
        ),
    }),
  );
};

/**
 * Provides a `LanguageModel` over the gateway's public HTTPS endpoint from an
 * explicit gateway value. Requires an `HttpClient` in context.
 */
export const languageModelLayerUrl = (
  options: Options & Url.Options,
): Layer.Layer<LanguageModel.LanguageModel, never, HttpClient.HttpClient> =>
  Layer.effect(LanguageModel.LanguageModel, makeLanguageModelUrl(options));

/**
 * Provides a `LanguageModel` over the gateway's public HTTPS endpoint, loading
 * the gateway through `options.gateway` (defaults to `Url.gatewayUrlConfig`).
 * Requires an `HttpClient` in context.
 */
export const languageModelLayerUrlConfig = (
  options: Options & Url.ConfigOptions,
): Layer.Layer<LanguageModel.LanguageModel, Config.ConfigError, HttpClient.HttpClient> =>
  Layer.unwrap(
    Effect.map(options.gateway ?? Url.gatewayUrlConfig, (gateway) =>
      languageModelLayerUrl({ ...options, gateway }),
    ),
  );
