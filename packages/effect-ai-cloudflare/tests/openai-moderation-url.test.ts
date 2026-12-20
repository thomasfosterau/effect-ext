/**
 * Unit tests for the URL-based OpenAI moderation layers. The caller supplies
 * custom config names and an HttpClient with middleware; fetch is stubbed.
 *
 * @module tests/unit/openai-moderation-url
 */

import { assert, describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Redacted from "effect/Redacted";
import { AiError } from "effect/ai";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as ModerationModel from "@thomasfosterau/effect-ext/ModerationModel";
import {
  MODEL,
  modelLayerUrlConfig,
  type Call,
  type Options,
} from "@thomasfosterau/effect-ai-cloudflare/OpenAiModeration";
import { expectFailureInstanceOf } from "./helpers/effect";

interface CapturedRequest {
  readonly url: string;
  readonly cfAigAuthorizationHeader: Option.Option<string>;
  readonly authorizationHeader: Option.Option<string>;
  readonly middlewareHeader: Option.Option<string>;
  readonly body: unknown;
}

const stubFetch = (respond: () => Response) => {
  const calls: CapturedRequest[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push({
      url: request.url,
      cfAigAuthorizationHeader: Option.fromNullishOr(request.headers.get("cf-aig-authorization")),
      authorizationHeader: Option.fromNullishOr(request.headers.get("authorization")),
      middlewareHeader: Option.fromNullishOr(request.headers.get("x-middleware")),
      body: await request.json(),
    });
    return respond();
  };
  return { calls, fetch };
};

const jsonResponse = (status: number, body: Schema.Json) => () => Response.json(body, { status });

const networkUnreachable = (): Response => {
  throw new TypeError("network unreachable");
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

const customGateway = Config.all({
  accountId: Config.String("CLOUDFLARE_ACCOUNT_ID"),
  gatewayId: Config.String("CLOUDFLARE_AI_GATEWAY_ID"),
  token: Config.Redacted("CLOUDFLARE_AIG_TOKEN"),
});

const CUSTOM_CONFIG = {
  CLOUDFLARE_ACCOUNT_ID: "acct",
  CLOUDFLARE_AI_GATEWAY_ID: "website",
  CLOUDFLARE_AIG_TOKEN: "test-token",
};

const omniBody = (
  results: ReadonlyArray<Schema.Json>,
  extra: Record<string, Schema.Json> = {},
) => ({
  id: "modr-test",
  model: "omni-moderation-latest",
  results,
  ...extra,
});

const okResult = { flagged: false, categories: { hate: false }, category_scores: { hate: 0.01 } };

const moderate = (inputs: ReadonlyArray<ModerationModel.ModerationInput>, options: Options = {}) =>
  ModerationModel.moderate({ inputs }).pipe(
    Effect.provide(
      modelLayerUrlConfig({ ...options, gateway: customGateway }).pipe(
        Layer.provide(middlewareHttpClient),
        Layer.provide(stubConfig(CUSTOM_CONFIG)),
      ),
    ),
  );

describe("modelLayerUrlConfig", () => {
  it.effect("uses the caller's config and HttpClient middleware", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch(jsonResponse(200, omniBody([okResult])));

      const response = yield* moderate(["hello"]).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(
        "https://gateway.ai.cloudflare.com/v1/acct/website/openai/moderations",
      );
      expect(calls[0]?.cfAigAuthorizationHeader).toEqual(Option.some("Bearer test-token"));
      expect(calls[0]?.authorizationHeader).toEqual(Option.none());
      expect(calls[0]?.middlewareHeader).toEqual(Option.some("applied"));
      expect(calls[0]?.body).toEqual({ model: MODEL, input: ["hello"] });
      expect(response.results[0]).toMatchObject({ isFlagged: false, categories: { hate: 0.01 } });
      expect(response.usage.inputTokens).toStrictEqual(undefined);
    }),
  );

  it.effect("sends the caller's own key alongside the gateway token", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch(jsonResponse(200, omniBody([okResult])));

      yield* moderate(["hello"], { apiKey: Redacted.make("sk-test") }).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls[0]?.cfAigAuthorizationHeader).toEqual(Option.some("Bearer test-token"));
      expect(calls[0]?.authorizationHeader).toEqual(Option.some("Bearer sk-test"));
    }),
  );

  it.effect("ignores vendor fields it does not know", () =>
    Effect.gen(function* () {
      const { fetch } = stubFetch(
        jsonResponse(
          200,
          omniBody(
            [
              {
                ...okResult,
                category_applied_input_types: { hate: ["text"] },
                a_field_added_next_quarter: true,
              },
            ],
            { usage: { total_tokens: 12 } },
          ),
        ),
      );

      const response = yield* moderate(["hello"]).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(response.results[0]?.categories).toEqual({ hate: 0.01 });
    }),
  );

  it.effect("drops null unassessed category scores", () =>
    Effect.gen(function* () {
      const { fetch } = stubFetch(
        jsonResponse(
          200,
          omniBody([
            {
              flagged: false,
              categories: { hate: null, sexual: false },
              category_scores: { hate: null, sexual: 0.2 },
            },
          ]),
        ),
      );

      const response = yield* moderate(["..."]).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(response.results[0]?.categories).toEqual({ sexual: 0.2 });
    }),
  );

  it.effect("fails with AiError on a non-2xx status", () =>
    Effect.gen(function* () {
      const { fetch } = stubFetch(jsonResponse(429, { error: { message: "slow" } }));

      const failure = yield* expectFailureInstanceOf(
        moderate(["..."]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
        AiError.AiError,
      );

      expect(failure.module).toBe("OpenAiModeration");
      expect(failure.reason._tag).toBe("RateLimitError");
    }),
  );

  it.effect("fails with AiError when the response body cannot be parsed as JSON", () =>
    Effect.gen(function* () {
      const { fetch } = stubFetch(
        () =>
          new Response("not valid json", {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      );

      const failure = yield* expectFailureInstanceOf(
        moderate(["..."]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("InvalidOutputError");
      expect(failure.message).toContain("response body");
    }),
  );

  it.effect("fails with AiError when the transport call rejects", () =>
    Effect.gen(function* () {
      const { fetch } = stubFetch(networkUnreachable);

      const failure = yield* expectFailureInstanceOf(
        moderate(["..."]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("NetworkError");
      expect(failure.isRetryable).toBe(true);
    }),
  );

  it.effect("defaults to CF_ACCOUNT_ID and fails construction when it is missing", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch(jsonResponse(200, omniBody([okResult])));

      const exit = yield* Effect.exit(
        ModerationModel.moderate({ inputs: ["hello"] }).pipe(
          Effect.provide(
            modelLayerUrlConfig().pipe(
              Layer.provide(FetchHttpClient.layer),
              Layer.provide(stubConfig({ CF_AIG_TOKEN: "test-token" })),
            ),
          ),
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
      );

      assert(Exit.isFailure(exit));
      expect(Cause.squash(exit.cause)).toBeInstanceOf(Config.ConfigError);
      expect(calls).toHaveLength(0);
    }),
  );

  it.effect("posts an image input and carries flags and the served model", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch(
        jsonResponse(
          200,
          omniBody(
            [
              {
                flagged: true,
                categories: { violence: true },
                category_scores: { violence: 0.8 },
              },
            ],
            { model: "omni-moderation-2024-09-26" },
          ),
        ),
      );

      const response = yield* moderate([
        [{ type: "file", mediaType: "image/jpeg", data: "data:image/jpeg;base64,/9j/" }],
      ]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

      expect(calls[0]?.body).toEqual({
        model: MODEL,
        input: [{ type: "image_url", image_url: { url: "data:image/jpeg;base64,/9j/" } }],
      });
      expect(response.results[0]).toMatchObject({
        isFlagged: true,
        categories: { violence: 0.8 },
        flags: { violence: true },
      });
      expect(response.modelId).toStrictEqual("omni-moderation-2024-09-26");
    }),
  );

  it.effect("reports each HTTP call's status and timing to onCall", () =>
    Effect.gen(function* () {
      const seen: Array<Call> = [];
      const { fetch } = stubFetch(jsonResponse(503, { error: { message: "down" } }));

      const failure = yield* expectFailureInstanceOf(
        moderate(["..."], { onCall: (call) => Effect.sync(() => seen.push(call)) }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );

      expect(seen).toHaveLength(1);
      expect(seen[0]?.status).toEqual(Option.some(503));
      expect(seen[0]?.durationMillis).toBeGreaterThanOrEqual(0);
      expect(seen[0]?.error).toEqual(Option.some(failure));
    }),
  );
});
