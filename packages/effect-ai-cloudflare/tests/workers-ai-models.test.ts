/**
 * The Workers AI language and embedding models over the OpenAI-compatible
 * REST endpoints, straight to the account and through a gateway.
 *
 * @module tests/unit/workers-ai-models
 */

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { EmbeddingModel, LanguageModel } from "effect/ai";
import { fields } from "@thomasfosterau/effect-ext/OptionalKey";
import { withGatewayLogs, withGatewayOptions } from "@thomasfosterau/effect-ai-cloudflare/Gateway";
import {
  embeddingLayer,
  embeddingLayerConfig,
  languageModelLayer,
  languageModelLayerConfig,
} from "@thomasfosterau/effect-ai-cloudflare/WorkersAi";
import { account, stubHttp } from "./helpers/workers-ai";

const LLAMA = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const BGE = "@cf/baai/bge-base-en-v1.5";
const BASE = "https://api.cloudflare.com/client/v4/accounts/acct/ai/v1";

const completion = {
  id: "chatcmpl-1",
  object: "chat.completion",
  created: 1_765_000_000,
  model: LLAMA,
  choices: [{ index: 0, message: { role: "assistant", content: "Hello!" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
};

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const chunk = (content: string, finishReason?: string) =>
  `data: ${encodeJson({
    id: "chatcmpl-1",
    object: "chat.completion.chunk",
    created: 1_765_000_000,
    model: LLAMA,
    choices: [
      {
        index: 0,
        delta: { role: "assistant", content },
        ...fields({ finish_reason: finishReason }),
      },
    ],
  })}\n\n`;

const vectors = (count: number, from = 0) =>
  Response.json({
    object: "list",
    model: BGE,
    // Out of order, as nothing promises otherwise.
    data: Array.reverse(
      Array.makeBy(count, (index) => ({ object: "embedding", index, embedding: [from + index] })),
    ),
    usage: { prompt_tokens: count, total_tokens: count },
  });

const refusal = (status: number, code: number, message: string) =>
  Response.json(
    { result: null, success: false, errors: [{ code, message }], messages: [] },
    { status },
  );

const embed = (text: string) => EmbeddingModel.EmbeddingModel.use((model) => model.embed(text));
const embedMany = (texts: ReadonlyArray<string>) =>
  EmbeddingModel.EmbeddingModel.use((model) => model.embedMany(texts));

const hello = LanguageModel.generateText({ prompt: "Hello" });

describe("WorkersAi.languageModelLayer", () => {
  it.effect("asks the account's chat endpoint, with no gateway", () => {
    const { layer, sent } = stubHttp(() => Response.json(completion));
    return Effect.gen(function* () {
      const response = yield* hello;
      expect(response.text).toBe("Hello!");
      expect(response.usage.inputTokens.total).toBe(11);
      expect(sent).toMatchObject([
        {
          url: `${BASE}/chat/completions`,
          headers: { authorization: "Bearer api-token" },
          body: { model: LLAMA, temperature: 0 },
        },
      ]);
      expect(sent[0]?.headers).not.toHaveProperty("cf-aig-gateway-id");
    }).pipe(
      Effect.provide(
        Layer.provide(
          languageModelLayer({ ...account, model: LLAMA, config: { temperature: 0 } }),
          layer,
        ),
      ),
    );
  });

  it.effect("goes through a gateway with the caller's controls, and reports its log", () => {
    const { layer, sent } = stubHttp(() =>
      Response.json(completion, { headers: { "cf-aig-log-id": "log-1" } }),
    );
    return Effect.gen(function* () {
      const [, logs] = yield* withGatewayLogs(withGatewayOptions(hello, { cacheTtl: "5 minutes" }));
      expect(logs).toMatchObject([{ logId: Option.some("log-1") }]);
      expect(sent).toMatchObject([
        {
          url: `${BASE}/chat/completions`,
          headers: {
            "cf-aig-gateway-id": "website",
            "cf-aig-authorization": "Bearer gateway-token",
            "cf-aig-cache-ttl": "300",
            "cf-aig-collect-log": "true",
          },
        },
      ]);
    }).pipe(
      Effect.provide(
        Layer.provide(
          languageModelLayer({
            ...account,
            gatewayId: "website",
            gatewayToken: Redacted.make("gateway-token"),
            requestOptions: { collectLog: true },
            model: LLAMA,
          }),
          layer,
        ),
      ),
    );
  });

  it.effect("streams", () => {
    const { layer } = stubHttp(
      () =>
        new Response(`${chunk("Hel")}${chunk("lo!", "stop")}data: [DONE]\n\n`, {
          headers: { "content-type": "text/event-stream" },
        }),
    );
    return Effect.gen(function* () {
      const parts = yield* Stream.runCollect(LanguageModel.streamText({ prompt: "Hello" }));
      const text = parts.flatMap((part) => (part.type === "text-delta" ? [part.delta] : []));
      expect(text).toStrictEqual(["Hel", "lo!"]);
    }).pipe(Effect.provide(Layer.provide(languageModelLayer({ ...account, model: LLAMA }), layer)));
  });

  it.effect(
    "carries Workers AI's error code, and knows a spent allocation from a busy model",
    () => {
      const answers = [
        refusal(429, 3040, "Capacity temporarily exceeded, please try again."),
        refusal(429, 3036, "You have used up your daily free allocation"),
        new Response("<h1>Bad gateway</h1>", { status: 502 }),
        new Response(
          new ReadableStream({ pull: (controller) => controller.error(new TypeError("lost")) }),
          { status: 503 },
        ),
      ];
      const { layer } = stubHttp((index) => answers[index] ?? Response.error());
      return Effect.gen(function* () {
        const failed = yield* Effect.replicateEffect(Effect.flip(hello), 4);
        expect(failed).toMatchObject([
          {
            reason: {
              _tag: "RateLimitError",
              metadata: { "openai-compat": { errorCode: "3040" } },
            },
          },
          {
            reason: {
              _tag: "QuotaExhaustedError",
              metadata: { "openai-compat": { errorCode: "3036" } },
            },
          },
          { reason: { _tag: "InternalProviderError", http: { body: "<h1>Bad gateway</h1>" } } },
          { reason: { _tag: "InternalProviderError" } },
        ]);
      }).pipe(
        Effect.provide(Layer.provide(languageModelLayer({ ...account, model: LLAMA }), layer)),
      );
    },
  );

  it.effect(
    "languageModelLayerConfig reads the account from CF_ACCOUNT_ID and CF_API_TOKEN",
    () => {
      const { layer, sent } = stubHttp(() => Response.json(completion));
      return Effect.gen(function* () {
        yield* hello;
        expect(sent).toMatchObject([
          {
            url: "https://proxy.example/accounts/from%2Fenv/ai/v1/chat/completions",
            headers: { authorization: "Bearer token-from-env", "cf-aig-gateway-id": "website" },
          },
        ]);
      }).pipe(
        Effect.provide(
          languageModelLayerConfig({
            model: LLAMA,
            config: { temperature: 0 },
            gatewayId: Config.succeed("website"),
            apiUrl: Config.succeed("https://proxy.example"),
          }).pipe(
            Layer.provide(layer),
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({
                  CF_ACCOUNT_ID: "from/env",
                  CF_API_TOKEN: "token-from-env",
                }),
              ),
            ),
          ),
        ),
      );
    },
  );
});

describe("WorkersAi.embeddingLayer", () => {
  it.effect("puts vectors in input order, 100 texts to a request, and sums the usage", () => {
    const { layer, sent } = stubHttp((index) => (index === 0 ? vectors(100) : vectors(20, 100)));
    return Effect.gen(function* () {
      const texts = Array.makeBy(120, (index) => `text ${index}`);
      const { embeddings, usage } = yield* embedMany(texts);
      expect(embeddings.map(({ vector }) => vector[0])).toStrictEqual(Array.range(0, 119));
      expect(usage.inputTokens).toBe(120);
      expect(sent.map(({ url }) => url)).toStrictEqual([
        `${BASE}/embeddings`,
        `${BASE}/embeddings`,
      ]);
      expect(sent[1]?.body).toStrictEqual({ model: BGE, input: texts.slice(100) });
    }).pipe(Effect.provide(Layer.provide(embeddingLayer({ ...account, model: BGE }), layer)));
  });

  it.effect("keeps calls with different controls in different requests", () => {
    const { layer, sent } = stubHttp(() => vectors(1));
    return Effect.gen(function* () {
      yield* Effect.all(
        [
          withGatewayOptions(embed("a"), { cacheKey: "a" }),
          withGatewayOptions(embed("b"), { cacheKey: "b" }),
        ],
        { concurrency: "unbounded" },
      );
      const keys = sent.map(({ headers }) => headers["cf-aig-cache-key"]);
      expect(
        Array.sort(keys, (left, right) => (String(left) < String(right) ? -1 : 1)),
      ).toStrictEqual(["a", "b"]);
    }).pipe(
      Effect.provide(
        Layer.provide(embeddingLayer({ ...account, gatewayId: "website", model: BGE }), layer),
      ),
    );
  });

  it.effect("fails when a vector comes back as something else", () => {
    const { layer } = stubHttp(() =>
      Response.json({ model: BGE, data: [{ index: 0, embedding: "AACAPw==" }] }),
    );
    return Effect.gen(function* () {
      const error = yield* Effect.flip(embedMany(["a"]));
      expect(error.reason).toMatchObject({ _tag: "InvalidOutputError" });
    }).pipe(
      Effect.provide(
        embeddingLayerConfig({
          model: BGE,
          accountId: Config.succeed("acct"),
          apiToken: Config.succeed(Redacted.make("api-token")),
        }).pipe(Layer.provide(layer)),
      ),
    );
  });
});
