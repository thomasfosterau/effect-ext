/**
 * Tests for the per-request gateway controls and log ids (`src/Gateway.ts`),
 * through each kind of route: a repointed client, the raw binding and REST.
 *
 * @module tests/unit/gateway
 */

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AiError, Decision, DecisionModel, EmbeddingModel, LanguageModel } from "effect/ai";
import { FetchHttpClient } from "effect/http";
import * as ModerationModel from "@thomasfosterau/effect-ext/ModerationModel";
import * as RerankerModel from "@thomasfosterau/effect-ext/RerankerModel";
import {
  Anthropic,
  Cohere,
  Gateway,
  OpenAiModeration,
  type Url,
  WorkersAi,
} from "@thomasfosterau/effect-ai-cloudflare";
import { stubAiBinding } from "./helpers/ai";
import { expectFailureInstanceOf } from "./helpers/effect";

const gateway: Url.GatewayUrlConfig = {
  accountId: "acct",
  gatewayId: "website",
  token: Redacted.make("gateway-token"),
};

/** The `cf-aig-*` controls among `headers`, without the gateway's own auth and routing. */
const controlsOf = (headers: Headers) =>
  Record.filter(
    Record.fromEntries(headers),
    (_, name) =>
      name.startsWith("cf-aig-") && name !== "cf-aig-authorization" && name !== "cf-aig-gateway-id",
  );

/** A `fetch` answering `body`, whose nth response has the log id `log-n`. */
const stubFetch = (body: Schema.Json) => {
  const controls: Array<Readonly<Record<string, string>>> = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    controls.push(controlsOf(new Request(input, init).headers));
    return Response.json(body, {
      headers: { "cf-aig-log-id": `log-${controls.length}`, "cf-aig-step": "0" },
    });
  };
  return { controls, layer: Layer.succeed(FetchHttpClient.Fetch, fetch) };
};

const log = (count: number): Gateway.GatewayLog => ({
  logId: Option.some(`log-${count}`),
  requestId: Option.none(),
  step: Option.some("0"),
});

const rerankBody = { results: [{ index: 0, relevance_score: 0.5 }] };
const embedBody = { embeddings: { float: [[0.1, 0.2]] } };

const http = (server: { readonly layer: Layer.Layer<never> }) =>
  FetchHttpClient.layer.pipe(Layer.provideMerge(server.layer));

const makeReranker = (
  server: { readonly layer: Layer.Layer<never> },
  requestOptions: Gateway.GatewayRequestOptions = {},
) =>
  Effect.map(
    Effect.provide(
      Effect.service(RerankerModel.RerankerModel),
      Cohere.rerankerLayerUrl({ gateway, requestOptions }).pipe(Layer.provide(http(server))),
    ),
    (model) => model.rerank({ query: "q", documents: ["d"] }).pipe(Effect.provide(server.layer)),
  );

/** Embeds one text, cached for `cacheTtl`. */
const embedFor = (cacheTtl: "1 minute" | "2 minutes") =>
  EmbeddingModel.EmbeddingModel.pipe(
    Effect.flatMap((model) => model.embed("text")),
    Gateway.withGatewayOptions({ cacheTtl }),
  );

describe("request options", () => {
  it.effect("sends each control as its documented header and value", () =>
    Effect.gen(function* () {
      const server = stubFetch(rerankBody);
      const rerank = yield* makeReranker(server);
      const cases: ReadonlyArray<
        readonly [Gateway.GatewayRequestOptions, Readonly<Record<string, string>>]
      > = [
        [{}, {}],
        [{ skipCache: true }, { "cf-aig-skip-cache": "true" }],
        [{ cacheTtl: "2 hours" }, { "cf-aig-cache-ttl": "7200" }],
        [{ cacheKey: "home page" }, { "cf-aig-cache-key": "home page" }],
        [{ collectLog: false }, { "cf-aig-collect-log": "false" }],
        [{ requestTimeout: "1.5 seconds" }, { "cf-aig-request-timeout": "1500" }],
        [{ maxAttempts: 5 }, { "cf-aig-max-attempts": "5" }],
        [{ retryDelay: "1 minute" }, { "cf-aig-retry-delay": "60000" }],
        [{ backoff: "exponential" }, { "cf-aig-backoff": "exponential" }],
        [
          { metadata: { team: "Zoë 🎧", user: 12, test: true } },
          { "cf-aig-metadata": '{"team":"Zo\\u00eb \\ud83c\\udfa7","user":12,"test":true}' },
        ],
        [{ noWholesale: true }, { "cf-aig-no-wholesale": "true" }],
      ];

      yield* Effect.forEach(cases, ([options]) => Gateway.withGatewayOptions(rerank, options), {
        concurrency: 1,
      });

      expect(server.controls).toStrictEqual(cases.map(([, headers]) => headers));
    }),
  );

  it.effect("override the constructor's defaults, field by field, for one call only", () =>
    Effect.gen(function* () {
      const server = stubFetch(rerankBody);
      const rerank = yield* makeReranker(server, { cacheTtl: "1 minute", collectLog: true });

      yield* rerank.pipe(
        Gateway.withGatewayOptions({ collectLog: false, maxAttempts: 2 }),
        Gateway.withGatewayOptions({ maxAttempts: 3, skipCache: true }),
      );
      yield* rerank;

      expect(server.controls).toStrictEqual([
        {
          "cf-aig-cache-ttl": "60",
          "cf-aig-collect-log": "false",
          "cf-aig-max-attempts": "2",
          "cf-aig-skip-cache": "true",
        },
        { "cf-aig-cache-ttl": "60", "cf-aig-collect-log": "true" },
      ]);
    }),
  );

  it.effect("the gateway cannot take fail as an AiError before any request", () =>
    Effect.gen(function* () {
      const server = stubFetch(rerankBody);
      const rerank = yield* makeReranker(server);
      const invalid: ReadonlyArray<Gateway.GatewayRequestOptions> = [
        { cacheTtl: "59 seconds" },
        { cacheTtl: "Infinity" },
        { cacheKey: "naïve" },
        { cacheKey: "a\r\nb" },
        { maxAttempts: 6 },
        { maxAttempts: 1.5 },
        { retryDelay: "61 seconds" },
        { metadata: { "cf.user_id": "me" } },
        { metadata: { score: Number.NaN } },
        {
          metadata: Record.fromEntries(Array.makeBy(11, (index) => [`k${index}`, index] as const)),
        },
      ];

      const reasons = yield* Effect.forEach(
        invalid,
        (options) =>
          Effect.map(
            expectFailureInstanceOf(Gateway.withGatewayOptions(rerank, options), AiError.AiError),
            (error) => error.reason,
          ),
        { concurrency: 1 },
      );

      reasons.forEach((reason) => {
        expect(reason).toMatchObject({ _tag: "NetworkError", reason: "EncodeError" });
        expect(reason.isRetryable).toBe(false);
      });
      expect(server.controls).toHaveLength(0);
    }),
  );

  it.effect("go to the binding's run() as extraHeaders, not to the provider", () =>
    Effect.gen(function* () {
      const seen: Array<unknown> = [];
      const ai = stubAiBinding(() => ({
        run: async (data, { extraHeaders }) => {
          seen.push([data.headers, extraHeaders]);
          return Response.json(
            { results: [{ flagged: false, category_scores: {} }] },
            { headers: { "cf-aig-log-id": "log-1", "cf-aig-request-id": "r-1" } },
          );
        },
      }));
      const model = yield* OpenAiModeration.makeModel({
        binding: { ai, gatewayId: "website" },
        requestOptions: { collectLog: true },
      });
      const moderate = model.moderate({ inputs: ["hi"] });

      const response = yield* Gateway.withGatewayOptions(moderate, { maxAttempts: 2 });
      const error = yield* expectFailureInstanceOf(
        Gateway.withGatewayOptions(moderate, { maxAttempts: 0 }),
        AiError.AiError,
      );

      const provider = { "content-type": "application/json" };
      expect(seen).toStrictEqual([
        [provider, { "cf-aig-collect-log": "true", "cf-aig-max-attempts": "2" }],
      ]);
      expect(response.metadata).toStrictEqual({
        cloudflare: { gateway: [{ logId: "log-1", requestId: "r-1" }] },
      });
      expect(error.reason).toMatchObject({ _tag: "NetworkError", reason: "EncodeError" });
    }),
  );

  it.effect("keep embeds with different controls out of one batch", () =>
    Effect.gen(function* () {
      const server = stubFetch(embedBody);
      yield* Effect.all([embedFor("1 minute"), embedFor("2 minutes")], {
        concurrency: "unbounded",
      }).pipe(
        Effect.provide(
          Cohere.embeddingLayerUrl({ gateway, inputType: "search_query" }).pipe(
            Layer.provideMerge(http(server)),
          ),
        ),
      );

      expect(server.controls).toStrictEqual([
        { "cf-aig-cache-ttl": "60" },
        { "cf-aig-cache-ttl": "120" },
      ]);
    }),
  );
});

describe("log ids", () => {
  it.effect("are on a reranker's metadata beside the provider's own", () =>
    Effect.gen(function* () {
      const server = stubFetch({ ...rerankBody, id: "cohere-1" });
      const rerank = yield* makeReranker(server);
      expect((yield* rerank).metadata).toStrictEqual({
        cohere: { id: "cohere-1" },
        cloudflare: { gateway: [{ logId: "log-1", step: "0" }] },
      });
    }),
  );

  it.effect("list every request a moderation needed", () =>
    Effect.gen(function* () {
      const server = stubFetch({ results: [{ flagged: false, category_scores: {} }] });
      const response = yield* ModerationModel.moderate({
        inputs: [[{ type: "text", text: "a" }], "b"],
      }).pipe(
        Effect.provide(
          OpenAiModeration.modelLayerUrl({ gateway }).pipe(Layer.provideMerge(http(server))),
        ),
      );
      expect(response.metadata).toStrictEqual({
        cloudflare: {
          gateway: [
            { logId: "log-1", step: "0" },
            { logId: "log-2", step: "0" },
          ],
        },
      });
    }),
  );

  it.effect("are collected from language models, embeddings and decisions, nested included", () =>
    Effect.gen(function* () {
      const message = stubFetch({
        id: "msg_test",
        type: "message",
        role: "assistant",
        content: [{ type: "text", text: "hello" }],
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
      const generate = LanguageModel.generateText({ prompt: "hi" });
      const [[, inner], outer] = yield* Effect.andThen(
        generate,
        Gateway.withGatewayLogs(generate),
      ).pipe(
        Gateway.withGatewayLogs,
        Effect.provide(
          Anthropic.languageModelLayerUrl({ gateway, model: "claude-sonnet-4-6" }).pipe(
            Layer.provideMerge(http(message)),
          ),
        ),
      );
      expect(inner).toStrictEqual([log(2)]);
      expect(outer).toStrictEqual([log(1), log(2)]);

      const embeddings = stubFetch(embedBody);
      const [, embedLogs] = yield* EmbeddingModel.EmbeddingModel.pipe(
        Effect.flatMap((model) => model.embed("text")),
        Gateway.withGatewayLogs,
        Effect.provide(
          Cohere.embeddingLayerUrl({ gateway, inputType: "search_query" }).pipe(
            Layer.provideMerge(http(embeddings)),
          ),
        ),
      );
      expect(embedLogs).toStrictEqual([log(1)]);
    }),
  );

  it.effect("and controls reach Workers AI's REST client", () =>
    Effect.gen(function* () {
      const server = stubFetch({
        success: true,
        result: {
          model: "clef-flash",
          answers: { urgent: { type: "noul", noul: 0.75 } },
          usage: { input_tokens: 12, output_tokens: 3 },
        },
      });
      const Triage = Decision.make({
        input: Schema.String,
        decisions: { urgent: Decision.probability({ instructions: "Is this urgent?" }) },
      });
      const [, logs] = yield* DecisionModel.decide(Triage, { input: "Checkout is down." }).pipe(
        Gateway.withGatewayLogs,
        Effect.provide(
          WorkersAi.decisionModelLayer({
            gateway,
            apiToken: Redacted.make("api-token"),
            model: "clef-flash",
            requestOptions: { skipCache: true },
          }).pipe(Layer.provideMerge(http(server))),
        ),
      );
      expect(server.controls).toStrictEqual([{ "cf-aig-skip-cache": "true" }]);
      expect(logs).toStrictEqual([log(1)]);
    }),
  );
});
