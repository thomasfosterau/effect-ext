/**
 * Unit tests for the URL-based Anthropic `LanguageModel` layers. Config and
 * `HttpClient` are supplied by the caller, so these tests use custom variable
 * names and middleware as well as a stubbed `FetchHttpClient.Fetch`.
 *
 * @module tests/unit/anthropic-url
 */

import { assert, describe, expect, it, layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { LanguageModel } from "effect/ai";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { languageModelLayerUrlConfig } from "@thomasfosterau/effect-ai-cloudflare/Anthropic";

interface CapturedRequest {
  readonly url: string;
  readonly apiKeyHeader: Option.Option<string>;
  readonly cfAigAuthorizationHeader: Option.Option<string>;
  readonly middlewareHeader: Option.Option<string>;
  readonly body: unknown;
}

const stubFetch = (response: { status: number; body: unknown }) => {
  const calls: CapturedRequest[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push({
      url: request.url,
      apiKeyHeader: Option.fromNullishOr(request.headers.get("x-api-key")),
      cfAigAuthorizationHeader: Option.fromNullishOr(request.headers.get("cf-aig-authorization")),
      middlewareHeader: Option.fromNullishOr(request.headers.get("x-middleware")),
      body: await request.json(),
    });
    return Response.json(response.body, { status: response.status });
  };
  return { calls, fetch };
};

const stubConfig = (values: Record<string, string>) =>
  ConfigProvider.layer(ConfigProvider.fromUnknown(values));

const middlewareHttpClient = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(HttpClient.HttpClient, (client) =>
    HttpClient.mapRequest(client, (request) =>
      HttpClientRequest.setHeader(request, "x-middleware", "applied"),
    ),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));

const anthropicMessageResponse = (text: string) => ({
  id: "msg_test",
  type: "message",
  role: "assistant",
  content: [{ type: "text", text }],
  model: "claude-sonnet-4-6",
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: {
    cache_creation: null,
    cache_creation_input_tokens: null,
    cache_read_input_tokens: null,
    inference_geo: null,
    input_tokens: 10,
    output_tokens: 5,
    service_tier: null,
  },
});

const customGateway = Config.all({
  accountId: Config.String("CLOUDFLARE_ACCOUNT_ID"),
  gatewayId: Config.String("CLOUDFLARE_AI_GATEWAY_ID"),
  token: Config.Redacted("CLOUDFLARE_AIG_TOKEN"),
});

describe("languageModelLayerUrlConfig", () => {
  layer(
    languageModelLayerUrlConfig({ model: "claude-sonnet-4-6", gateway: customGateway }).pipe(
      Layer.provide(
        stubConfig({
          CLOUDFLARE_ACCOUNT_ID: "acct",
          CLOUDFLARE_AI_GATEWAY_ID: "website",
          CLOUDFLARE_AIG_TOKEN: "test-token",
        }),
      ),
      Layer.provide(middlewareHttpClient),
    ),
  )((test) => {
    test.effect("uses the caller's config names and HttpClient middleware", () =>
      Effect.gen(function* () {
        const { calls, fetch } = stubFetch({
          status: 200,
          body: anthropicMessageResponse("hello from the URL gateway"),
        });

        const response = yield* LanguageModel.generateText({ prompt: "say hello" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls).toHaveLength(1);
        expect(calls[0]?.url).toBe(
          "https://gateway.ai.cloudflare.com/v1/acct/website/anthropic/v1/messages?beta=true",
        );
        expect(calls[0]?.apiKeyHeader).toEqual(Option.none());
        expect(calls[0]?.cfAigAuthorizationHeader).toEqual(Option.some("Bearer test-token"));
        expect(calls[0]?.middlewareHeader).toEqual(Option.some("applied"));
        expect(calls[0]?.body).toMatchObject({ model: "claude-sonnet-4-6" });
        expect(response.text).toBe("hello from the URL gateway");
      }),
    );
  });

  it.effect(
    "defaults to CF_AIG_GATEWAY_ID and fails with a typed ConfigError when it is missing",
    () =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(
          Layer.build(
            languageModelLayerUrlConfig({ model: "claude-sonnet-4-6" }).pipe(
              Layer.provide(FetchHttpClient.layer),
              Layer.provide(stubConfig({ CF_ACCOUNT_ID: "acct", CF_AIG_TOKEN: "test-token" })),
            ),
          ),
        );

        assert(Exit.isFailure(exit), "expected a failure exit");
        const error = Cause.squash(exit.cause);
        expect(error).toBeInstanceOf(Config.ConfigError);
        expect(String(error)).toContain("CF_AIG_GATEWAY_ID");
      }),
  );

  it.effect("defaults to CF_ACCOUNT_ID and fails with a typed ConfigError when it is missing", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        Layer.build(
          languageModelLayerUrlConfig({ model: "claude-sonnet-4-6" }).pipe(
            Layer.provide(FetchHttpClient.layer),
            Layer.provide(stubConfig({ CF_AIG_TOKEN: "test-token" })),
          ),
        ),
      );

      assert(Exit.isFailure(exit), "expected a failure exit");
      const error = Cause.squash(exit.cause);
      expect(error).toBeInstanceOf(Config.ConfigError);
      expect(String(error)).toContain("CF_ACCOUNT_ID");
    }),
  );
});
