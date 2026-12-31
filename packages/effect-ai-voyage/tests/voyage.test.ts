/**
 * Unit tests for the first-party Voyage AI Effect AI provider
 * (`src/VoyageClient.ts`, `src/VoyageEmbeddingModel.ts`,
 * `src/VoyageRerankerModel.ts`).
 *
 * The network is stubbed at `FetchHttpClient.Fetch` — the same technique the
 * Mistral package's tests use. Each stub captures the outgoing request (URL,
 * `authorization` header, JSON body) and returns a canned Voyage response, so
 * the tests exercise request construction and response decoding without
 * reaching the network. No live key or live network is involved.
 *
 * @module tests/voyage
 */

import { describe, expect, it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Tracer from "effect/Tracer";
import { AiError, EmbeddingModel } from "effect/ai";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { MultimodalEmbeddingModel, RerankerModel } from "@thomasfosterau/effect-ext";
import {
  VoyageClient,
  VoyageEmbeddingModel,
  VoyageMultimodalEmbeddingModel,
  VoyageRerankerModel,
} from "@thomasfosterau/effect-ai-voyage";
import { expectFailureInstanceOf, recordingTracer } from "./helpers/effect";
import { MediaType } from "@thomasfosterau/effect-ext/Mime";

// ── Fetch stubbing ────────────────────────────────────────────────────

interface CapturedRequest {
  readonly url: string;
  readonly authorization: Option.Option<string>;
  readonly headers: Record<string, string>;
  readonly body: Record<string, Schema.Json>;
}

/** A captured body: the decoded JSON object, or `{}` for a request without one. */
const decodeBody = (text: string): Record<string, Schema.Json> =>
  Option.getOrElse(
    Schema.decodeOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)))(text),
    () => ({}),
  );

const makeFetch = (respond: (captured: CapturedRequest) => Response) => {
  const calls: Array<CapturedRequest> = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const body = decodeBody(await request.clone().text());
    const captured: CapturedRequest = {
      url: request.url,
      authorization: Option.fromNullishOr(request.headers.get("authorization")),
      headers: Record.fromEntries(request.headers),
      body,
    };
    calls.push(captured);
    return respond(captured);
  };
  return { calls, fetch };
};

const jsonResponse = (body: Schema.Json, status = 200): Response => Response.json(body, { status });

const embeddingBody = (
  vectors: ReadonlyArray<ReadonlyArray<number>>,
  over?: Record<string, Schema.Json>,
) => ({
  object: "list",
  data: vectors.map((embedding, index) => ({ object: "embedding", embedding, index })),
  model: "voyage-3-large",
  usage: { total_tokens: 10 },
  ...over,
});

const rerankBody = (
  results: ReadonlyArray<{ index: number; relevance_score: number }>,
  over?: Record<string, Schema.Json>,
) => ({
  object: "list",
  data: results.map((result) => ({ index: result.index, relevance_score: result.relevance_score })),
  model: "rerank-2.5",
  usage: { total_tokens: 26 },
  ...over,
});

// ── Layers ────────────────────────────────────────────────────────────

const embeddingLayer = (options?: {
  readonly apiKey?: Redacted.Redacted;
  readonly model?: VoyageEmbeddingModel.Options;
}) =>
  VoyageEmbeddingModel.layer(options?.model ?? { model: "voyage-3-large" }).pipe(
    Layer.provide(VoyageClient.layer({ apiKey: options?.apiKey ?? Redacted.make("test-key") })),
    Layer.provide(FetchHttpClient.layer),
  );

const rerankerLayer = (options?: {
  readonly apiKey?: Redacted.Redacted;
  readonly model?: VoyageRerankerModel.Options;
}) =>
  VoyageRerankerModel.layer(options?.model ?? { model: "rerank-2.5" }).pipe(
    Layer.provide(VoyageClient.layer({ apiKey: options?.apiKey ?? Redacted.make("test-key") })),
    Layer.provide(FetchHttpClient.layer),
  );

const embedMany = (inputs: ReadonlyArray<string>) =>
  Effect.flatMap(EmbeddingModel.EmbeddingModel, (model) => model.embedMany(inputs));

const embed = (input: string) =>
  Effect.flatMap(EmbeddingModel.EmbeddingModel, (model) => model.embed(input));

const rerank = (options: RerankerModel.RerankOptions) =>
  Effect.flatMap(RerankerModel.RerankerModel, (model) => model.rerank(options));

// ── Embeddings ────────────────────────────────────────────────────────

describe("VoyageEmbeddingModel", () => {
  layer(embeddingLayer())((test) => {
    test.effect("posts to the embeddings endpoint with a bearer token and decodes vectors", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() =>
          jsonResponse(
            embeddingBody([
              [0.1, 0.2],
              [0.3, 0.4],
            ]),
          ),
        );

        const response = yield* embedMany(["a", "b"]).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls).toHaveLength(1);
        expect(calls[0]?.url).toBe("https://api.voyageai.com/v1/embeddings");
        expect(calls[0]?.authorization).toEqual(Option.some("Bearer test-key"));
        expect(calls[0]?.body.model).toBe("voyage-3-large");
        expect(calls[0]?.body.input).toEqual(["a", "b"]);
        expect(response.embeddings.map((embedding) => embedding.vector)).toEqual([
          [0.1, 0.2],
          [0.3, 0.4],
        ]);
        expect(response.usage.inputTokens).toBe(10);
      }),
    );
  });

  layer(
    embeddingLayer({
      model: {
        model: "voyage-3-large",
        inputType: "document",
        outputDimension: 256,
        truncation: false,
      },
    }),
  )((test) => {
    test.effect("threads inputType and outputDimension into the request", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(embeddingBody([[0.1]])));

        yield* embedMany(["doc"]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.body.input_type).toBe("document");
        expect(calls[0]?.body.output_dimension).toBe(256);
        expect(calls[0]?.body.truncation).toBe(false);
      }),
    );
  });

  layer(embeddingLayer())((test) => {
    test.effect("omits input_type and output_dimension when unset", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(embeddingBody([[0.1]])));

        yield* embedMany(["x"]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.body).not.toHaveProperty("input_type");
        expect(calls[0]?.body).not.toHaveProperty("output_dimension");
      }),
    );

    test.effect("reorders decoded vectors by their reported index", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          jsonResponse({
            object: "list",
            data: [
              { object: "embedding", embedding: [0.2], index: 1 },
              { object: "embedding", embedding: [0.1], index: 0 },
            ],
            model: "voyage-3-large",
            usage: { total_tokens: 4 },
          }),
        );

        const response = yield* embedMany(["a", "b"]).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(response.embeddings.map((embedding) => embedding.vector)).toEqual([[0.1], [0.2]]);
      }),
    );

    test.effect("embeds a single input via the request resolver", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(embeddingBody([[0.5, 0.6]])));

        const response = yield* embed("solo").pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(response.vector).toEqual([0.5, 0.6]);
        expect(calls[0]?.body.input).toEqual(["solo"]);
      }),
    );

    test.effect("returns an empty response for embedMany([]) without calling Voyage", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(embeddingBody([])));

        const response = yield* embedMany([]).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(response.embeddings).toHaveLength(0);
        expect(calls).toHaveLength(0);
      }),
    );
  });

  layer(
    VoyageEmbeddingModel.layer({ model: "voyage-3.5" }).pipe(
      Layer.provide(VoyageClient.layer({})),
      Layer.provide(FetchHttpClient.layer),
    ),
  )((test) => {
    test.effect("omits the authorization header when constructed without an API key", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(embeddingBody([[0.1]])));

        yield* embedMany(["x"]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.authorization).toEqual(Option.none());
      }),
    );
  });

  layer(embeddingLayer())((test) => {
    test.effect("maps a 429 to a RateLimitError with its Retry-After delay", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          Response.json(
            { detail: "rate limited" },
            { status: 429, headers: { "retry-after": "7" } },
          ),
        );

        const failure = yield* expectFailureInstanceOf(
          embedMany(["x"]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
          AiError.AiError,
        );
        expect(failure.reason._tag).toBe("RateLimitError");
        expect(failure.retryAfter && Duration.toSeconds(failure.retryAfter)).toBe(7);
      }),
    );

    test.effect("maps an undecodable success body to an AiError", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => jsonResponse({ not: "an embeddings response" }));

        yield* expectFailureInstanceOf(
          embedMany(["x"]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
          AiError.AiError,
        );
      }),
    );

    test.effect("maps a success body that is not JSON at all to an InvalidOutputError", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(
          () =>
            new Response("not json", {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
        );

        const error = yield* expectFailureInstanceOf(
          embedMany(["x"]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
          AiError.AiError,
        );
        expect(error.reason._tag).toBe("InvalidOutputError");
      }),
    );
  });
});

// ── apiUrl override (BYOK routing contract) ───────────────────────────

describe("VoyageClient apiUrl override", () => {
  layer(
    VoyageEmbeddingModel.layer({ model: "voyage-3-large" }).pipe(
      Layer.provide(
        VoyageClient.layer({
          apiKey: Redacted.make("gw-key"),
          apiUrl: "https://gateway.example/voyage",
        }),
      ),
      Layer.provide(FetchHttpClient.layer),
    ),
  )((test) => {
    test.effect("routes requests through the overridden base URL", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(embeddingBody([[0.1]])));

        yield* embedMany(["x"]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.url).toBe("https://gateway.example/voyage/v1/embeddings");
        expect(calls[0]?.authorization).toEqual(Option.some("Bearer gw-key"));
      }),
    );
  });

  layer(
    VoyageRerankerModel.layer({ model: "rerank-2.5" }).pipe(
      Layer.provide(
        VoyageClient.layerConfig({
          apiKey: Config.succeed(Redacted.make("cfg-key")),
          apiUrl: Config.succeed("https://proxy.example"),
        }),
      ),
      Layer.provide(FetchHttpClient.layer),
    ),
  )((test) => {
    test.effect("loads apiUrl and apiKey through a Config-driven client layer", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() =>
          jsonResponse(rerankBody([{ index: 0, relevance_score: 0.9 }])),
        );

        yield* rerank({ query: "q", documents: ["d"] }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.url).toBe("https://proxy.example/v1/rerank");
        expect(calls[0]?.authorization).toEqual(Option.some("Bearer cfg-key"));
      }),
    );
  });
});

// ── Reranking ─────────────────────────────────────────────────────────

layer(rerankerLayer())("VoyageRerankerModel", (test) => {
  test.effect("posts to the rerank endpoint, maps topN to top_k, and sorts by relevance", () =>
    Effect.gen(function* () {
      const { calls, fetch } = makeFetch(() =>
        jsonResponse(
          rerankBody([
            { index: 0, relevance_score: 0.2 },
            { index: 2, relevance_score: 0.9 },
          ]),
        ),
      );

      const response = yield* rerank({
        query: "what is effect?",
        documents: ["a", "b", "c"],
        topN: 2,
      }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

      expect(calls[0]?.url).toBe("https://api.voyageai.com/v1/rerank");
      expect(calls[0]?.body.model).toBe("rerank-2.5");
      expect(calls[0]?.body.query).toBe("what is effect?");
      expect(calls[0]?.body.documents).toEqual(["a", "b", "c"]);
      expect(calls[0]?.body.top_k).toBe(2);
      expect(response.results.map((result) => result.index)).toEqual([2, 0]);
      expect(response.results[0]?.relevanceScore).toBe(0.9);
      expect(response.usage.inputTokens).toStrictEqual(26);
    }),
  );

  test.effect("omits top_k when topN is unset", () =>
    Effect.gen(function* () {
      const { calls, fetch } = makeFetch(() =>
        jsonResponse(rerankBody([{ index: 0, relevance_score: 0.5 }])),
      );

      yield* rerank({ query: "q", documents: ["a"] }).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls[0]?.body).not.toHaveProperty("top_k");
    }),
  );

  test.effect("short-circuits an empty documents array without calling Voyage", () =>
    Effect.gen(function* () {
      const { calls, fetch } = makeFetch(() => jsonResponse(rerankBody([])));

      const response = yield* rerank({ query: "q", documents: [] }).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(response.results).toHaveLength(0);
      expect(calls).toHaveLength(0);
    }),
  );

  test.effect("fails with an AiError when the provider returns an out-of-range index", () =>
    Effect.gen(function* () {
      const { fetch } = makeFetch(() =>
        jsonResponse(rerankBody([{ index: 5, relevance_score: 0.5 }])),
      );

      yield* expectFailureInstanceOf(
        rerank({ query: "q", documents: ["a", "b"] }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );
    }),
  );

  test.effect("maps a non-2xx status to an AiError", () =>
    Effect.gen(function* () {
      const { fetch } = makeFetch(() => jsonResponse({ detail: "bad request" }, 400));

      yield* expectFailureInstanceOf(
        rerank({ query: "q", documents: ["a"] }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );
    }),
  );

  test.effect("maps an undecodable success body to an InvalidOutputError", () =>
    Effect.gen(function* () {
      const { fetch } = makeFetch(() => jsonResponse({ not: "a rerank response" }));

      const error = yield* expectFailureInstanceOf(
        rerank({ query: "q", documents: ["a"] }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );
      expect(error.reason._tag).toBe("InvalidOutputError");
    }),
  );
});

// ── Client-level behaviour ────────────────────────────────────────────

/** A fetch stub that rejects, simulating a transport-level failure. */
const networkDownFetch: typeof globalThis.fetch = async () => {
  throw new TypeError("network down");
};

describe("VoyageClient", () => {
  layer(embeddingLayer())((test) => {
    test.effect("maps a transport failure to an AiError", () =>
      expectFailureInstanceOf(
        embedMany(["x"]).pipe(Effect.provideService(FetchHttpClient.Fetch, networkDownFetch)),
        AiError.AiError,
      ),
    );
  });

  layer(
    VoyageEmbeddingModel.layer({ model: "voyage-3-large" }).pipe(
      Layer.provide(
        VoyageClient.layer({
          apiKey: Redacted.make("k"),
          transformClient: (client) =>
            HttpClient.mapRequest(client, HttpClientRequest.setHeader("x-test", "1")),
        }),
      ),
      Layer.provide(FetchHttpClient.layer),
    ),
  )((test) => {
    test.effect("applies a transformClient to outgoing requests", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(embeddingBody([[0.1]])));

        yield* embedMany(["x"]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.headers["x-test"]).toBe("1");
      }),
    );
  });
});

// ── Model / dimension matrix ──────────────────────────────────────────

describe("VoyageEmbeddingModel.EMBEDDING_MODELS", () => {
  it.each(["voyage-3-large", "voyage-3.5", "voyage-3.5-lite", "voyage-code-3"] as const)(
    "documents the Matryoshka model %s with four selectable dimensions and a 1024 default",
    (id) => {
      const info = VoyageEmbeddingModel.EMBEDDING_MODELS[id];
      expect(info.defaultDimension).toBe(1024);
      expect(info.dimensions).toEqual([256, 512, 1024, 2048]);
    },
  );

  it("documents fixed-dimension models with a single dimension entry", async () => {
    expect(VoyageEmbeddingModel.EMBEDDING_MODELS["voyage-code-2"].defaultDimension).toBe(1536);
    expect(VoyageEmbeddingModel.EMBEDDING_MODELS["voyage-3-lite"].defaultDimension).toBe(512);
  });

  it.each(Record.toEntries(VoyageEmbeddingModel.EMBEDDING_MODELS))(
    "lists the %s model's default dimension among its dimensions",
    (_id, info) => {
      expect(info.dimensions).toContain(info.defaultDimension);
    },
  );

  it("resolves a known model's default dimension and none for an unknown id", async () => {
    expect(VoyageEmbeddingModel.defaultDimension("voyage-3-large")).toEqual(Option.some(1024));
    expect(VoyageEmbeddingModel.defaultDimension("nonexistent-model")).toEqual(Option.none());
  });
});

describe("VoyageEmbeddingModel.model", () => {
  const descriptor = VoyageEmbeddingModel.model({ model: "voyage-3.5" });
  layer(
    descriptor.pipe(
      Layer.provide(VoyageClient.layer({ apiKey: Redacted.make("test-key") })),
      Layer.provide(FetchHttpClient.layer),
    ),
  )((test) => {
    test.effect("builds an AiModel descriptor that provides the embedding model", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(embeddingBody([[0.5]])));

        expect(descriptor.provider).toBe("voyage");
        yield* embed("x").pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.body.model).toBe("voyage-3.5");
      }),
    );
  });
});

// ── Telemetry ─────────────────────────────────────────────────────────

const genAIAttributes = (
  spans: ReadonlyArray<{ readonly attributes: Map<string, unknown> }>,
  operation: string,
) =>
  Record.fromEntries(
    spans.find((span) => span.attributes.get("gen_ai.operation.name") === operation)?.attributes ??
      [],
  );

describe("Voyage telemetry", () => {
  layer(embeddingLayer())((test) => {
    test.effect("writes the embeddings attributes and token usage", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => jsonResponse(embeddingBody([[0.1, 0.2]])));
        const { tracer, spans } = recordingTracer();

        yield* embedMany(["a"]).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
          Effect.provideService(Tracer.Tracer, tracer),
        );

        expect(genAIAttributes(spans, "embeddings")).toMatchObject({
          "gen_ai.provider.name": "voyage",
          "gen_ai.request.model": "voyage-3-large",
          "gen_ai.response.model": "voyage-3-large",
          "gen_ai.usage.input_tokens": 10,
        });
      }),
    );
  });

  layer(rerankerLayer())((test) => {
    test.effect("writes the rerank attributes and token usage", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          jsonResponse(rerankBody([{ index: 0, relevance_score: 0.5 }])),
        );
        const { tracer, spans } = recordingTracer();

        yield* rerank({ query: "q", documents: ["a"] }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
          Effect.provideService(Tracer.Tracer, tracer),
        );

        expect(genAIAttributes(spans, "rerank")).toMatchObject({
          "gen_ai.provider.name": "voyage",
          "gen_ai.request.model": "rerank-2.5",
          "gen_ai.usage.input_tokens": 26,
        });
      }),
    );
  });
});

// ── Batching, validation and the non-EmbeddingModel helpers ──────────────

/** Answers every embeddings request with one vector per input: `[i]` for the `i`th input. */
const echoFetch = () =>
  makeFetch((captured) => {
    const input = captured.body["input"];
    const count = globalThis.Array.isArray(input) ? input.length : 0;
    return jsonResponse(
      embeddingBody(
        globalThis.Array.from({ length: count }, (_, index) => [index]),
        { model: "voyage-4-large", usage: { total_tokens: count } },
      ),
    );
  });

const clientLayer = VoyageClient.layer({ apiKey: Redacted.make("test-key") }).pipe(
  Layer.provide(FetchHttpClient.layer),
);

describe("VoyageEmbeddingModel batching", () => {
  layer(embeddingLayer({ model: { model: "voyage-4-large" } }))((test) => {
    test.effect("splits past 1000 inputs, keeps input order and sums usage", () =>
      Effect.gen(function* () {
        const { calls, fetch } = echoFetch();
        const inputs = globalThis.Array.from({ length: 1001 }, (_, index) => `text ${index}`);

        const response = yield* Effect.flatMap(EmbeddingModel.EmbeddingModel, (model) =>
          model.embedMany(inputs),
        ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(
          calls.map((call) => {
            const input = call.body["input"];
            return globalThis.Array.isArray(input) ? input.length : 0;
          }),
        ).toEqual([1000, 1]);
        expect(response.embeddings).toHaveLength(1001);
        expect(response.embeddings[999]?.vector).toEqual([999]);
        expect(response.embeddings[1000]?.vector).toEqual([0]);
        expect(response.usage.inputTokens).toBe(1001);
      }),
    );

    test.effect("splits before the model's per-request token limit", () =>
      Effect.gen(function* () {
        const { calls, fetch } = echoFetch();
        const long = "x".repeat(200_000);

        yield* embedMany([long, long]).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls).toHaveLength(2);
      }),
    );
  });

  layer(embeddingLayer({ model: { model: "voyage-4-large", outputDimension: 300 } }))((test) => {
    test.effect("rejects a dimension the model does not offer before any request", () =>
      Effect.gen(function* () {
        const { calls, fetch } = echoFetch();

        const error = yield* expectFailureInstanceOf(
          embed("a").pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
          AiError.AiError,
        );

        expect(error.reason._tag).toBe("InvalidUserInputError");
        expect(calls).toHaveLength(0);
      }),
    );
  });
});

describe("VoyageEmbeddingModel.embedQuantized", () => {
  layer(clientLayer)((test) => {
    test.effect("returns signed and unsigned typed arrays and sends output_dtype", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() =>
          jsonResponse(embeddingBody([[-3, 5]], { model: "voyage-4-large" })),
        );

        const signed = yield* VoyageEmbeddingModel.embedQuantized(["a"], {
          model: "voyage-4-large",
          outputDtype: "binary",
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));
        const unsigned = yield* VoyageEmbeddingModel.embedQuantized(["a"], {
          model: "voyage-4-large",
          outputDtype: "uint8",
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(signed[0]).toBeInstanceOf(Int8Array);
        expect(globalThis.Array.from(signed[0] ?? [])).toEqual([-3, 5]);
        expect(unsigned[0]).toBeInstanceOf(Uint8Array);
        expect(calls.map((call) => call.body["output_dtype"])).toEqual(["binary", "uint8"]);
      }),
    );
  });
});

describe("VoyageEmbeddingModel.embedContextualized", () => {
  layer(clientLayer)((test) => {
    test.effect("keeps one array per document, in order, by the reported indexes", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() =>
          jsonResponse({
            object: "list",
            data: [
              { index: 1, data: [{ embedding: [3], index: 0 }] },
              {
                index: 0,
                data: [
                  { embedding: [2], index: 1 },
                  { embedding: [1], index: 0 },
                ],
              },
            ],
            model: "voyage-context-3",
            usage: { total_tokens: 7 },
          }),
        );

        const result = yield* VoyageEmbeddingModel.embedContextualized([["a1", "a2"], ["b1"]], {
          inputType: "document",
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(result).toEqual([[[1], [2]], [[3]]]);
        expect(calls[0]?.url).toContain("/v1/contextualizedembeddings");
        expect(calls[0]?.body).toEqual({
          model: "voyage-context-3",
          inputs: [["a1", "a2"], ["b1"]],
          input_type: "document",
        });
      }),
    );

    test.effect("keeps arrival order when Voyage reports no index", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          jsonResponse({
            data: [{ data: [{ embedding: [1] }] }, { data: [{ embedding: [2] }] }],
          }),
        );

        const result = yield* VoyageEmbeddingModel.embedContextualized([["a"], ["b"]]).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(result).toEqual([[[1]], [[2]]]);
      }),
    );

    test.effect("maps an HTTP failure and a malformed body to AiError", () =>
      Effect.gen(function* () {
        const failing = makeFetch(() => jsonResponse({ detail: "boom" }, 500));
        const malformed = makeFetch(() => jsonResponse({ data: "nope" }));

        const http = yield* expectFailureInstanceOf(
          VoyageEmbeddingModel.embedContextualized([["a"]]).pipe(
            Effect.provideService(FetchHttpClient.Fetch, failing.fetch),
          ),
          AiError.AiError,
        );
        const decode = yield* expectFailureInstanceOf(
          VoyageEmbeddingModel.embedContextualized([["a"]]).pipe(
            Effect.provideService(FetchHttpClient.Fetch, malformed.fetch),
          ),
          AiError.AiError,
        );

        expect(http.method).toBe("createContextualizedEmbeddings");
        expect(decode.method).toBe("createContextualizedEmbeddings");
      }),
    );
  });
});

// ── Multimodal embeddings ─────────────────────────────────────────────

const multimodalLayer = (options?: VoyageMultimodalEmbeddingModel.Options) =>
  VoyageMultimodalEmbeddingModel.layer(options).pipe(Layer.provide(clientLayer));

const { image, text, video } = MultimodalEmbeddingModel;

const photo = image(new Uint8Array([1, 2, 3]), MediaType.MediaType.make("image/png"));
const linkedPhoto = image(
  new URL("https://example.com/a.jpg"),
  MediaType.MediaType.make("image/jpeg"),
);
const linkedClip = video(
  new URL("https://example.com/a.mp4"),
  MediaType.MediaType.make("video/mp4"),
);

/** Answers each input with the number of parts it has, in reverse order. */
const countParts = (captured: CapturedRequest) => {
  const inputs = Schema.decodeUnknownSync(
    Schema.Array(Schema.Struct({ content: Schema.Array(Schema.Json) })),
  )(captured.body["inputs"]);
  return jsonResponse({
    data: inputs.map(({ content }, index) => ({ embedding: [content.length], index })).toReversed(),
    model: "voyage-multimodal-3.5",
    usage: { text_tokens: 2, image_pixels: 100, total_tokens: 5 },
  });
};

describe("VoyageMultimodalEmbeddingModel", () => {
  layer(multimodalLayer())((test) => {
    test.effect("embeds text, bytes and video, keeping input order", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(countParts);

        const response = yield* MultimodalEmbeddingModel.embed({
          inputType: "document",
          inputs: [
            [text("a harbour")],
            [text("at dawn"), photo],
            [
              video(new Uint8Array([4]), MediaType.MediaType.make("video/mp4")),
              text("x"),
              text("y"),
            ],
          ],
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls).toHaveLength(1);
        expect(calls[0]?.url).toBe("https://api.voyageai.com/v1/multimodalembeddings");
        expect(calls[0]?.body).toEqual({
          model: "voyage-multimodal-3.5",
          input_type: "document",
          inputs: [
            { content: [{ type: "text", text: "a harbour" }] },
            {
              content: [
                { type: "text", text: "at dawn" },
                { type: "image_base64", image_base64: "data:image/png;base64,AQID" },
              ],
            },
            {
              content: [
                { type: "video_base64", video_base64: "data:video/mp4;base64,BA==" },
                { type: "text", text: "x" },
                { type: "text", text: "y" },
              ],
            },
          ],
        });
        expect(response.embeddings.map(({ vector }) => vector)).toEqual([[1], [2], [3]]);
        expect(response.usage.inputTokens).toBe(5);
        expect(response.metadata).toEqual({ voyage: { textTokens: 2, imagePixels: 100 } });
      }),
    );

    test.effect("sends URLs and bytes in separate requests and sums their usage", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(countParts);

        const response = yield* MultimodalEmbeddingModel.embed({
          inputs: [[linkedPhoto], [text("a"), linkedClip], [photo, text("b"), text("c")]],
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls.map(({ body }) => body["inputs"])).toEqual([
          [
            { content: [{ type: "image_url", image_url: "https://example.com/a.jpg" }] },
            {
              content: [
                { type: "text", text: "a" },
                { type: "video_url", video_url: "https://example.com/a.mp4" },
              ],
            },
          ],
          [
            {
              content: [
                { type: "image_base64", image_base64: "data:image/png;base64,AQID" },
                { type: "text", text: "b" },
                { type: "text", text: "c" },
              ],
            },
          ],
        ]);
        expect(response.embeddings.map(({ vector }) => vector)).toEqual([[1], [2], [3]]);
        expect(response.usage.inputTokens).toBe(10);
      }),
    );

    test.effect("splits a batch that may pass 320,000 tokens", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(countParts);

        // A video counts as 32,000 tokens, so ten fill a request.
        yield* MultimodalEmbeddingModel.embed({
          inputs: Array.makeBy(11, () => [linkedClip]),
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls.map(({ body }) => body["inputs"])).toEqual([
          expect.objectContaining({ length: 10 }),
          expect.objectContaining({ length: 1 }),
        ]);
      }),
    );

    test.effect("refuses an input that mixes URLs and bytes, without a request", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(countParts);

        const failure = yield* expectFailureInstanceOf(
          MultimodalEmbeddingModel.embed({ inputs: [[text("a")], [linkedPhoto, photo]] }).pipe(
            Effect.provideService(FetchHttpClient.Fetch, fetch),
          ),
          AiError.AiError,
        );

        expect(failure.reason._tag).toBe("InvalidUserInputError");
        expect(failure.message).toContain("Input 1 mixes URLs and bytes");
        expect(calls).toEqual([]);
      }),
    );

    test.effect("maps an HTTP failure and a malformed body to AiError", () =>
      Effect.gen(function* () {
        const failing = makeFetch(() => jsonResponse({ detail: "boom" }, 500));
        const malformed = makeFetch(() => jsonResponse({ data: "nope" }));
        const embedText = MultimodalEmbeddingModel.embed({ inputs: [[text("a")]] });

        const http = yield* expectFailureInstanceOf(
          embedText.pipe(Effect.provideService(FetchHttpClient.Fetch, failing.fetch)),
          AiError.AiError,
        );
        const decode = yield* expectFailureInstanceOf(
          embedText.pipe(Effect.provideService(FetchHttpClient.Fetch, malformed.fetch)),
          AiError.AiError,
        );

        expect(http.method).toBe("createMultimodalEmbeddings");
        expect(decode.method).toBe("createMultimodalEmbeddings");
      }),
    );
  });

  layer(multimodalLayer({ outputDimension: 256, truncation: false }))((test) => {
    test.effect("sends the dimension and truncation when set", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(countParts);

        yield* MultimodalEmbeddingModel.embed({ inputs: [[text("a")]] }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.body).toMatchObject({ output_dimension: 256, truncation: false });
      }),
    );
  });

  layer(multimodalLayer({ model: "voyage-multimodal-3", outputDimension: 256 }))((test) => {
    test.effect("refuses what the model does not offer, without a request", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(countParts);
        const failureOf = (parts: ReadonlyArray<MultimodalEmbeddingModel.ContentPart>) =>
          expectFailureInstanceOf(
            MultimodalEmbeddingModel.embed({ inputs: [parts] }).pipe(
              Effect.provideService(FetchHttpClient.Fetch, fetch),
            ),
            AiError.AiError,
          );

        expect((yield* failureOf([linkedClip])).message).toContain("does not accept videos");
        expect((yield* failureOf([text("a")])).message).toContain("output dimension 256");
        expect(calls).toEqual([]);
      }),
    );
  });
});
