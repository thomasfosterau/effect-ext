/**
 * Unit tests for the gateway-routed Cohere `EmbeddingModel` and
 * `RerankerModel` providers (`src/Cohere.ts`).
 *
 * The `AI` binding's `gateway(id).getUrl("cohere")` is stubbed to return a
 * fixed base URL, and the network is stubbed at `FetchHttpClient.Fetch` (the
 * same technique `anthropic.test.ts` uses) — the stub captures the outgoing
 * Request and returns a canned Cohere v2 response, so the tests exercise
 * request routing (gateway URL + `/v2/embed` / `/v2/rerank`), request shape
 * (model, `output_dimension` pinning), response mapping, and `AiError`
 * failure paths without reaching the network.
 *
 * @module tests/unit/cohere
 */

import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { AiError, EmbeddingModel } from "effect/ai";
import { FetchHttpClient } from "effect/http";
import * as RerankerModel from "@thomasfosterau/effect-ext/RerankerModel";
import { type WorkersAiBinding } from "@thomasfosterau/effect-ai-cloudflare/Binding";
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  RERANK_MODEL,
  embeddingLayer,
  makeEmbeddingModel,
  makeReranker,
  rerankerLayer,
} from "@thomasfosterau/effect-ai-cloudflare/Cohere";
import { stubAiBinding } from "./helpers/ai";
import { expectFailureInstanceOf } from "./helpers/effect";

/** Expected embedding width for the pinned embedding model. */
const EXPECTED_DIMENSIONS = 1024;

const GATEWAY_URL = "https://gateway.ai.cloudflare.com/v1/acct/website/cohere";

/** Builds a stub binding whose `gateway(id).getUrl(provider)` is canned. */
const stubAi = (url: string): WorkersAiBinding =>
  stubAiBinding(() => ({
    getUrl: async (_provider?: string) => url,
  }));

interface CapturedRequest {
  readonly url: string;
  readonly authorizationHeader: Option.Option<string>;
  readonly body: unknown;
}

/** A `FetchHttpClient.Fetch` stub that records each request. */
const stubFetch = (response: { status: number; body: unknown }) => {
  const calls: CapturedRequest[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push({
      url: request.url,
      authorizationHeader: Option.fromNullishOr(request.headers.get("authorization")),
      body: await request.json(),
    });
    return Response.json(response.body, { status: response.status });
  };
  return { calls, fetch };
};

/** A fetch stub that returns a 200 response whose body is not valid JSON. */
const malformedBodyFetch: typeof globalThis.fetch = async () =>
  new Response("not valid json", {
    status: 200,
    headers: { "content-type": "application/json" },
  });

/** A fetch stub that rejects, simulating a transport-level failure. */
const rejectingFetch: typeof globalThis.fetch = async () => {
  throw new TypeError("network unreachable");
};

const binding = (ai: WorkersAiBinding) => ({ ai, gatewayId: "website" });

// ── Embeddings ───────────────────────────────────────────────────────

describe("Cohere embeddings", () => {
  it("pins output_dimension to the database's vector column width", () => {
    expect(EMBEDDING_DIMENSIONS).toBe(EXPECTED_DIMENSIONS);
  });

  it.effect("posts the embed request with output_dimension pinned to 1024", () =>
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

      const response = yield* Effect.gen(function* () {
        const model = yield* makeEmbeddingModel({
          binding: binding(stubAi(GATEWAY_URL)),
          inputType: "search_document",
        });
        return yield* model.embedMany(["first", "second"]);
      }).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(`${GATEWAY_URL}/v2/embed`);
      expect(calls[0]?.authorizationHeader).toEqual(Option.none());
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

  it.effect("forwards search_query as the input type for query-time embeddings", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({
        status: 200,
        body: { embeddings: { float: [[0.5]] } },
      });

      yield* Effect.gen(function* () {
        const model = yield* makeEmbeddingModel({
          binding: binding(stubAi(GATEWAY_URL)),
          inputType: "search_query",
        });
        return yield* model.embedMany(["query text"]);
      }).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls[0]?.body).toMatchObject({ input_type: "search_query" });
    }),
  );

  it.effect("does not call the provider for an empty input array", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({ status: 200, body: { embeddings: { float: [] } } });

      yield* Effect.gen(function* () {
        const model = yield* makeEmbeddingModel({
          binding: binding(stubAi(GATEWAY_URL)),
          inputType: "search_document",
        });
        return yield* model.embedMany([]);
      }).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls).toHaveLength(0);
    }),
  );

  it.effect("fails with AiError on a non-2xx status", () =>
    Effect.gen(function* () {
      const { fetch } = stubFetch({ status: 401, body: { message: "invalid api key" } });

      const failure = yield* expectFailureInstanceOf(
        Effect.gen(function* () {
          const model = yield* makeEmbeddingModel({
            binding: binding(stubAi(GATEWAY_URL)),
            inputType: "search_document",
          });
          return yield* model.embedMany(["text"]);
        }).pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("AuthenticationError");
    }),
  );

  it.effect("fails with AiError when the response body has the wrong shape", () =>
    Effect.gen(function* () {
      const { fetch } = stubFetch({ status: 200, body: { unexpected: "shape" } });

      const failure = yield* expectFailureInstanceOf(
        Effect.gen(function* () {
          const model = yield* makeEmbeddingModel({
            binding: binding(stubAi(GATEWAY_URL)),
            inputType: "search_document",
          });
          return yield* model.embedMany(["text"]);
        }).pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("InvalidOutputError");
    }),
  );

  it.effect("fails with AiError when the response body cannot be parsed as JSON", () =>
    Effect.gen(function* () {
      const failure = yield* expectFailureInstanceOf(
        Effect.gen(function* () {
          const model = yield* makeEmbeddingModel({
            binding: binding(stubAi(GATEWAY_URL)),
            inputType: "search_document",
          });
          return yield* model.embedMany(["text"]);
        }).pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, malformedBodyFetch),
        ),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("InvalidOutputError");
    }),
  );

  it.effect("fails with AiError (not a defect) when the transport call rejects", () =>
    Effect.gen(function* () {
      const failure = yield* expectFailureInstanceOf(
        Effect.gen(function* () {
          const model = yield* makeEmbeddingModel({
            binding: binding(stubAi(GATEWAY_URL)),
            inputType: "search_document",
          });
          return yield* model.embedMany(["text"]);
        }).pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, rejectingFetch),
        ),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("NetworkError");
      expect(failure.isRetryable).toBe(true);
    }),
  );

  it.effect("provides embeddingLayer with the caller's HttpClient", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({
        status: 200,
        body: { embeddings: { float: [[0.1]] } },
      });

      const response = yield* Effect.flatMap(EmbeddingModel.EmbeddingModel, (model) =>
        model.embedMany(["text"]),
      ).pipe(
        Effect.provide(
          embeddingLayer({
            binding: binding(stubAi(GATEWAY_URL)),
            inputType: "search_document",
          }).pipe(Layer.provide(FetchHttpClient.layer)),
        ),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls).toHaveLength(1);
      expect(response.embeddings).toHaveLength(1);
    }),
  );
});

// ── Reranking ────────────────────────────────────────────────────────

describe("Cohere reranker", () => {
  it.effect("posts the rerank request and maps results by descending relevance", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({
        status: 200,
        body: {
          results: [
            { index: 1, relevance_score: 0.9 },
            { index: 0, relevance_score: 0.2 },
          ],
          meta: { billed_units: { search_units: 1 } },
        },
      });

      const response = yield* Effect.gen(function* () {
        const reranker = yield* makeReranker({ binding: binding(stubAi(GATEWAY_URL)) });
        return yield* reranker.rerank({
          query: "needle",
          documents: ["hay", "needle-adjacent"],
          topN: 2,
        });
      }).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(`${GATEWAY_URL}/v2/rerank`);
      expect(calls[0]?.authorizationHeader).toEqual(Option.none());
      expect(calls[0]?.body).toEqual({
        model: RERANK_MODEL,
        query: "needle",
        documents: ["hay", "needle-adjacent"],
        top_n: 2,
      });
      // `RerankerModel.make` normalises to descending relevance regardless of
      // the provider's ordering.
      expect(response.results.map((result) => result.index)).toEqual([1, 0]);
      expect(response.results[0]?.relevanceScore).toBe(0.9);
      expect(response.usage.inputTokens).toStrictEqual(1);
    }),
  );

  it.effect("omits top_n when topN is not given", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({
        status: 200,
        body: { results: [{ index: 0, relevance_score: 1 }] },
      });

      yield* Effect.gen(function* () {
        const reranker = yield* makeReranker({ binding: binding(stubAi(GATEWAY_URL)) });
        return yield* reranker.rerank({ query: "q", documents: ["only"] });
      }).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls[0]?.body).not.toHaveProperty("top_n");
    }),
  );

  it.effect("fails with AiError on a non-2xx status", () =>
    Effect.gen(function* () {
      const { fetch } = stubFetch({ status: 429, body: { message: "rate limited" } });

      const failure = yield* expectFailureInstanceOf(
        Effect.gen(function* () {
          const reranker = yield* makeReranker({ binding: binding(stubAi(GATEWAY_URL)) });
          return yield* reranker.rerank({ query: "q", documents: ["a", "b"] });
        }).pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );

      assert(failure.reason instanceof AiError.RateLimitError);
      expect(failure.reason.http?.response?.status).toBe(429);
    }),
  );

  it.effect("fails with AiError (not a defect) when the transport call rejects", () =>
    Effect.gen(function* () {
      const failure = yield* expectFailureInstanceOf(
        Effect.gen(function* () {
          const reranker = yield* makeReranker({ binding: binding(stubAi(GATEWAY_URL)) });
          return yield* reranker.rerank({ query: "q", documents: ["a", "b"] });
        }).pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.Fetch, rejectingFetch),
        ),
        AiError.AiError,
      );

      expect(failure.reason._tag).toBe("NetworkError");
      expect(failure.isRetryable).toBe(true);
    }),
  );

  it.effect("provides rerankerLayer with the caller's HttpClient", () =>
    Effect.gen(function* () {
      const { calls, fetch } = stubFetch({
        status: 200,
        body: { results: [{ index: 0, relevance_score: 1 }] },
      });

      const response = yield* RerankerModel.rerank({ query: "q", documents: ["a"] }).pipe(
        Effect.provide(
          rerankerLayer({ binding: binding(stubAi(GATEWAY_URL)) }).pipe(
            Layer.provide(FetchHttpClient.layer),
          ),
        ),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls).toHaveLength(1);
      expect(response.results).toHaveLength(1);
    }),
  );
});
