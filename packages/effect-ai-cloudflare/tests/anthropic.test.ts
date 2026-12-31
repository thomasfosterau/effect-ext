/**
 * Unit tests for the gateway-routed Anthropic `LanguageModel` provider
 * (`src/Anthropic.ts`).
 *
 * The `AI` binding's `gateway(id).getUrl("anthropic")` is stubbed to
 * return a fixed base URL, and the network is stubbed at
 * `FetchHttpClient.Fetch` (the same technique `packages/ai`'s Voyage
 * tests use) — the stub captures the outgoing Request and returns a
 * canned Anthropic Messages API response, so the tests exercise request
 * routing (gateway URL + `/v1/messages`), the BYOK no-`x-api-key`
 * contract, and response decoding without reaching the network.
 *
 * @module tests/unit/anthropic
 */

import { describe, expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { LanguageModel } from "effect/ai";
import { FetchHttpClient } from "effect/http";
import { languageModelLayer } from "@thomasfosterau/effect-ai-cloudflare/Anthropic";
import { type WorkersAiBinding } from "@thomasfosterau/effect-ai-cloudflare/Binding";
import { stubAiBinding } from "./helpers/ai";

const GATEWAY_URL = "https://gateway.ai.cloudflare.com/v1/acct/website/anthropic";

/** Builds a stub binding whose `gateway(id).getUrl(provider)` is canned. */
const stubAi = (url: string): WorkersAiBinding =>
  stubAiBinding(() => ({
    getUrl: async (_provider?: string) => url,
  }));

interface CapturedRequest {
  readonly url: string;
  readonly apiKeyHeader: Option.Option<string>;
  readonly versionHeader: Option.Option<string>;
  readonly body: unknown;
}

/** A `FetchHttpClient.Fetch` stub that records each request. */
const stubFetch = (response: { status: number; body: unknown }) => {
  const calls: CapturedRequest[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push({
      url: request.url,
      apiKeyHeader: Option.fromNullishOr(request.headers.get("x-api-key")),
      versionHeader: Option.fromNullishOr(request.headers.get("anthropic-version")),
      body: await request.json(),
    });
    return Response.json(response.body, { status: response.status });
  };
  return { calls, fetch };
};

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

describe("languageModelLayer", () => {
  const ai = stubAi(GATEWAY_URL);

  layer(
    languageModelLayer({
      binding: { ai, gatewayId: "website" },
      model: "claude-sonnet-4-6",
    }).pipe(Layer.provide(FetchHttpClient.layer)),
  )((test) => {
    test.effect("routes generateText through the resolved gateway URL with no x-api-key", () =>
      Effect.gen(function* () {
        const { calls, fetch } = stubFetch({
          status: 200,
          body: anthropicMessageResponse("hello from the gateway"),
        });

        const response = yield* LanguageModel.generateText({ prompt: "say hello" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls).toHaveLength(1);
        expect(calls[0]?.url).toBe(`${GATEWAY_URL}/v1/messages?beta=true`);
        expect(calls[0]?.apiKeyHeader).toEqual(Option.none());
        expect(calls[0]?.versionHeader).toEqual(Option.some("2023-06-01"));
        expect(calls[0]?.body).toMatchObject({ model: "claude-sonnet-4-6" });
        expect(response.text).toBe("hello from the gateway");
      }),
    );

    test.effect("fails with AiError when the gateway responds with an error status", () =>
      Effect.gen(function* () {
        const { fetch } = stubFetch({
          status: 401,
          body: {
            type: "error",
            error: { type: "authentication_error", message: "no BYOK key configured" },
          },
        });

        const exit = yield* Effect.exit(
          LanguageModel.generateText({ prompt: "say hello" }).pipe(
            Effect.provideService(FetchHttpClient.Fetch, fetch),
          ),
        );

        expect(exit._tag).toBe("Failure");
      }),
    );
  });
});
