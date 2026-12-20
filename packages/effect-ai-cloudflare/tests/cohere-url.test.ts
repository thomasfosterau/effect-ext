/**
 * Unit tests for the URL-based Cohere layers. The caller supplies custom
 * config names and an HttpClient with middleware; fetch remains stubbed.
 *
 * @module tests/unit/cohere-url
 */

import { assert, describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { AiError, EmbeddingModel } from "effect/ai";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as RerankerModel from "@thomasfosterau/effect-ext/RerankerModel";
import {
  EMBEDDING_MODEL,
  RERANK_MODEL,
  embeddingLayerUrlConfig,
  rerankerLayerUrlConfig,
} from "@thomasfosterau/effect-ai-cloudflare/Cohere";
import { expectFailureInstanceOf } from "./helpers/effect";

interface CapturedRequest {
  readonly url: string;
  readonly cfAigAuthorizationHeader: Option.Option<string>;
  readonly authorizationHeader: Option.Option<string>;
  readonly middlewareHeader: Option.Option<string>;
  readonly body: unknown;
}

const stubFetch = (response: { status: number; body: unknown }) => {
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
    return Response.json(response.body, { status: response.status });
  };
  return { calls, fetch };
};

const malformedBodyFetch: typeof globalThis.fetch = async () =>
  new Response("not valid json", {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const rejectingFetch: typeof globalThis.fetch = async () => {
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

const embedMany = (
  inputs: ReadonlyArray<string>,
  inputType: "search_document" | "search_query" = "search_document",
) =>
  Effect.flatMap(EmbeddingModel.EmbeddingModel, (model) => model.embedMany(inputs)).pipe(
    Effect.provide(
      embeddingLayerUrlConfig({ inputType, gateway: customGateway }).pipe(
        Layer.provide(middlewareHttpClient),
        Layer.provide(stubConfig(CUSTOM_CONFIG)),
      ),
    ),
  );

const rerank = (options: RerankerModel.RerankOptions) =>
  RerankerModel.rerank(options).pipe(
    Effect.provide(
      rerankerLayerUrlConfig({ gateway: customGateway }).pipe(
        Layer.provide(middlewareHttpClient),
        Layer.provide(stubConfig(CUSTOM_CONFIG)),
      ),
    ),
  );

describe("embeddingLayerUrlConfig", () => {
  it.effect("uses the caller's config and HttpClient middleware", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({
        status: 200,
        body: {
          embeddings: {
            float: [
              [0.1, 0.2],
              [0.3, 0.4],
            ],
          },
          meta: { billed_units: { input_tokens: 5 } },
        },
      });

      const response = yield* embedMany(["first", "second"]).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(
        "https://gateway.ai.cloudflare.com/v1/acct/website/cohere/v2/embed",
      );
      expect(calls[0]?.cfAigAuthorizationHeader).toEqual(Option.some("Bearer test-token"));
      expect(calls[0]?.authorizationHeader).toEqual(Option.none());
      expect(calls[0]?.middlewareHeader).toEqual(Option.some("applied"));
      expect(calls[0]?.body).toEqual({
        model: EMBEDDING_MODEL,
        input_type: "search_document",
        texts: ["first", "second"],
        output_dimension: 1024,
        embedding_types: ["float"],
      });
      expect(response.embeddings.map((embedded) => [...embedded.vector])).toEqual([
        [0.1, 0.2],
        [0.3, 0.4],
      ]);
      expect(response.usage.inputTokens).toBe(5);
    }),
  );

  it.effect("forwards search_query as the input type", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({ status: 200, body: { embeddings: { float: [[0.5]] } } });

      yield* embedMany(["query text"], "search_query").pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls[0]?.body).toMatchObject({ input_type: "search_query" });
    }),
  );

  it.effect("fails with AiError on a non-2xx status", () =>
    Effect.gen(function* () {
      const { fetch } = stubFetch({ status: 401, body: { message: "invalid token" } });

      const failure = yield* expectFailureInstanceOf(
        embedMany(["text"]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("AuthenticationError");
    }),
  );

  it.effect("fails with AiError when the response body cannot be parsed as JSON", () =>
    Effect.gen(function* () {
      const failure = yield* expectFailureInstanceOf(
        embedMany(["text"]).pipe(Effect.provideService(FetchHttpClient.Fetch, malformedBodyFetch)),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("InvalidOutputError");
    }),
  );

  it.effect("fails with AiError when the transport call rejects", () =>
    Effect.gen(function* () {
      const failure = yield* expectFailureInstanceOf(
        embedMany(["text"]).pipe(Effect.provideService(FetchHttpClient.Fetch, rejectingFetch)),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("NetworkError");
      expect(failure.isRetryable).toBe(true);
    }),
  );

  it.effect("defaults to CF_ACCOUNT_ID and fails construction when it is missing", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({ status: 200, body: {} });

      const exit = yield* Effect.exit(
        Effect.flatMap(EmbeddingModel.EmbeddingModel, (model) => model.embedMany(["text"])).pipe(
          Effect.provide(
            embeddingLayerUrlConfig({ inputType: "search_document" }).pipe(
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
});

describe("rerankerLayerUrlConfig", () => {
  const rerankResponse = {
    results: [
      { index: 1, relevance_score: 0.2 },
      { index: 0, relevance_score: 0.9 },
    ],
    meta: { billed_units: { search_units: 1 } },
  };

  it.effect("uses the caller's config and HttpClient middleware", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({ status: 200, body: rerankResponse });

      const response = yield* rerank({
        query: "monstera",
        documents: ["a", "b"],
        topN: 2,
      }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(
        "https://gateway.ai.cloudflare.com/v1/acct/website/cohere/v2/rerank",
      );
      expect(calls[0]?.cfAigAuthorizationHeader).toEqual(Option.some("Bearer test-token"));
      expect(calls[0]?.authorizationHeader).toEqual(Option.none());
      expect(calls[0]?.middlewareHeader).toEqual(Option.some("applied"));
      expect(calls[0]?.body).toEqual({
        model: RERANK_MODEL,
        query: "monstera",
        documents: ["a", "b"],
        top_n: 2,
      });
      expect(response.results.map((entry) => [entry.index, entry.relevanceScore])).toEqual([
        [0, 0.9],
        [1, 0.2],
      ]);
      expect(response.usage.inputTokens).toStrictEqual(1);
    }),
  );

  it.effect("omits top_n when the caller gives none", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({ status: 200, body: rerankResponse });

      yield* rerank({ query: "monstera", documents: ["a", "b"] }).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls[0]?.body).toEqual({
        model: RERANK_MODEL,
        query: "monstera",
        documents: ["a", "b"],
      });
    }),
  );

  it.effect("resolves config once when the layer is built", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({ status: 200, body: rerankResponse });

      yield* Effect.gen(function* () {
        const reranker = yield* RerankerModel.RerankerModel;
        yield* reranker.rerank({ query: "one", documents: ["a", "b"] });
        yield* reranker.rerank({ query: "two", documents: ["a", "b"] });
      }).pipe(
        Effect.provide(
          rerankerLayerUrlConfig({ gateway: customGateway }).pipe(
            Layer.provide(middlewareHttpClient),
            Layer.provide(stubConfig(CUSTOM_CONFIG)),
          ),
        ),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls.map((call) => call.url)).toEqual([
        "https://gateway.ai.cloudflare.com/v1/acct/website/cohere/v2/rerank",
        "https://gateway.ai.cloudflare.com/v1/acct/website/cohere/v2/rerank",
      ]);
    }),
  );

  it.effect("fails with AiError on a non-2xx status", () =>
    Effect.gen(function* () {
      const { fetch } = stubFetch({ status: 429, body: { message: "slow down" } });

      const failure = yield* expectFailureInstanceOf(
        rerank({ query: "q", documents: ["a"] }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );

      assert(failure.reason instanceof AiError.RateLimitError);
      expect(failure.reason.http?.response?.status).toBe(429);
      expect(failure.reason.http?.body).toContain("slow down");
    }),
  );

  it.effect("fails with AiError when the response body cannot be parsed as JSON", () =>
    Effect.gen(function* () {
      const failure = yield* expectFailureInstanceOf(
        rerank({ query: "q", documents: ["a"] }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, malformedBodyFetch),
        ),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("InvalidOutputError");
    }),
  );

  it.effect("fails with AiError when the transport call rejects", () =>
    Effect.gen(function* () {
      const failure = yield* expectFailureInstanceOf(
        rerank({ query: "q", documents: ["a"] }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, rejectingFetch),
        ),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("NetworkError");
      expect(failure.isRetryable).toBe(true);
    }),
  );

  it.effect("fails with AiError when the response does not match the rerank shape", () =>
    Effect.gen(function* () {
      const { fetch } = stubFetch({ status: 200, body: { results: "nope" } });

      const failure = yield* expectFailureInstanceOf(
        rerank({ query: "q", documents: ["a"] }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("InvalidOutputError");
    }),
  );

  it.effect("defaults to CF_AIG_TOKEN and fails construction when it is missing", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({ status: 200, body: rerankResponse });

      const exit = yield* Effect.exit(
        RerankerModel.rerank({ query: "q", documents: ["a"] }).pipe(
          Effect.provide(
            rerankerLayerUrlConfig().pipe(
              Layer.provide(FetchHttpClient.layer),
              Layer.provide(stubConfig({ CF_ACCOUNT_ID: "acct" })),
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
});
