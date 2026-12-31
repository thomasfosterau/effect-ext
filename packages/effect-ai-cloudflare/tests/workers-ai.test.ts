/**
 * Unit tests for `src/WorkersAi.ts`: `@effect/ai-cloudflare`'s
 * `CloudflareClient` and `CloudflareDecisionModel`, re-exported and wired to
 * the AI Gateway the other modules route through.
 *
 * Config is supplied through `ConfigProvider.fromUnknown` and the network is
 * stubbed at `FetchHttpClient.Fetch`, so these tests check the Workers AI
 * REST URL, the API token, the `cf-aig-gateway-id` routing header and the
 * gateway's `cf-aig-authorization` token without reaching the network.
 *
 * @module tests/unit/workers-ai
 */

import { assert, describe, expect, it, layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Decision, DecisionModel } from "effect/ai";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import {
  CloudflareDecisionModel,
  cloudflareClientLayer,
  cloudflareClientLayerConfig,
  decisionModelLayerConfig,
} from "@thomasfosterau/effect-ai-cloudflare/WorkersAi";

interface CapturedRequest {
  readonly url: string;
  /** Every request header, keyed by its lower-case name. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

const clefResponse = {
  success: true,
  result: {
    model: "clef-flash",
    answers: { urgent: { type: "noul", noul: 0.75 } },
    usage: { input_tokens: 12, output_tokens: 3 },
  },
};

/** A `FetchHttpClient.Fetch` stub that records each request. */
const stubFetch = () => {
  const calls: CapturedRequest[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push({
      url: request.url,
      headers: Record.fromEntries(request.headers),
      body: await request.json(),
    });
    return Response.json(clefResponse);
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

const Triage = Decision.make({
  input: Schema.String,
  decisions: {
    urgent: Decision.probability({ instructions: "Does this need immediate attention?" }),
  },
});

const decideUrgent = DecisionModel.decide(Triage, { input: "Checkout is down." });

const config = {
  CF_ACCOUNT_ID: "acct",
  CF_AIG_GATEWAY_ID: "my-gateway",
  CF_AIG_TOKEN: "gateway-token",
  CF_API_TOKEN: "api-token",
};

const customGateway = Config.all({
  accountId: Config.String("CLOUDFLARE_ACCOUNT_ID"),
  gatewayId: Config.String("CLOUDFLARE_AI_GATEWAY_ID"),
  token: Config.Redacted("CLOUDFLARE_AIG_TOKEN"),
});

const customConfig = {
  CLOUDFLARE_ACCOUNT_ID: "acct",
  CLOUDFLARE_AI_GATEWAY_ID: "my-gateway",
  CLOUDFLARE_AIG_TOKEN: "gateway-token",
  WORKERS_AI_API_TOKEN: "api-token",
  WORKERS_AI_API_URL: "https://api.cloudflare.com/client/v4",
};

describe("WorkersAi", () => {
  layer(
    decisionModelLayerConfig({
      model: "clef-flash",
      gateway: customGateway,
      apiToken: Config.Redacted("WORKERS_AI_API_TOKEN"),
      apiUrl: Config.String("WORKERS_AI_API_URL"),
    }).pipe(Layer.provide(stubConfig(customConfig)), Layer.provide(middlewareHttpClient)),
  )((test) => {
    test.effect(
      "decisionModelLayerConfig uses the caller's configs and HttpClient middleware",
      () =>
        Effect.gen(function* () {
          const { calls, fetch } = stubFetch();
          const response = yield* decideUrgent.pipe(
            Effect.provideService(FetchHttpClient.Fetch, fetch),
          );

          expect(response.answers.urgent.probability).toBe(0.75);
          expect(response.usage.inputTokens).toBe(12);
          expect(calls).toHaveLength(1);
          expect(calls[0]).toMatchObject({
            url: "https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/cloudflare/clef-flash",
            headers: {
              authorization: "Bearer api-token",
              "cf-aig-gateway-id": "my-gateway",
              "cf-aig-authorization": "Bearer gateway-token",
              "x-middleware": "applied",
            },
          });
          expect(calls[0]?.body).toMatchObject({ model: "clef-flash" });
        }),
    );
  });

  it.effect("decisionModelLayerConfig fails with a ConfigError without CF_API_TOKEN", () =>
    Effect.gen(function* () {
      const { CF_API_TOKEN: _omitted, ...rest } = config;
      const exit = yield* Effect.exit(
        Layer.build(
          decisionModelLayerConfig({ model: "clef" }).pipe(
            Layer.provide(stubConfig(rest)),
            Layer.provide(FetchHttpClient.layer),
          ),
        ),
      );

      assert(Exit.isFailure(exit));
      const error = Cause.squash(exit.cause);
      expect(error).toBeInstanceOf(Config.ConfigError);
    }),
  );

  it.effect("cloudflareClientLayerConfig applies the caller's transformClient", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch();

      yield* decideUrgent.pipe(
        Effect.provide(
          CloudflareDecisionModel.layer({ model: "clef-flash" }).pipe(
            Layer.provide(
              cloudflareClientLayerConfig({
                transformClient: (client) =>
                  HttpClient.mapRequest(
                    client,
                    HttpClientRequest.setHeader("x-config-transform", "yes"),
                  ),
              }).pipe(Layer.provide(stubConfig(config)), Layer.provide(FetchHttpClient.layer)),
            ),
          ),
        ),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls[0]?.headers).toMatchObject({ "x-config-transform": "yes" });
    }),
  );

  const clientLayer = cloudflareClientLayer({
    gateway: {
      accountId: "acct",
      gatewayId: "other-gateway",
      token: Redacted.make("gateway-token"),
    },
    apiToken: Redacted.make("api-token"),
    apiUrl: "https://proxy.example/v4",
    transformClient: (client) =>
      HttpClient.mapRequest(client, HttpClientRequest.setHeader("x-extra", "yes")),
  });
  layer(
    CloudflareDecisionModel.layer({ model: "clef" }).pipe(
      Layer.provide(clientLayer),
      Layer.provide(FetchHttpClient.layer),
    ),
  )((test) => {
    test.effect(
      "cloudflareClientLayer honours apiUrl and applies transformClient after the gateway headers",
      () =>
        Effect.gen(function* () {
          const { calls, fetch } = stubFetch();

          yield* decideUrgent.pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

          expect(calls[0]).toMatchObject({
            url: "https://proxy.example/v4/accounts/acct/ai/run/@cf/cloudflare/clef",
            headers: {
              "cf-aig-gateway-id": "other-gateway",
              "cf-aig-authorization": "Bearer gateway-token",
              "x-extra": "yes",
            },
          });
        }),
    );
  });
});
