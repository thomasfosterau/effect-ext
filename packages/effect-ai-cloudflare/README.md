# @thomasfosterau/effect-ai-cloudflare

Cloudflare AI for [Effect](https://effect.website), built on the official [`@effect/ai-cloudflare`](https://www.npmjs.com/package/@effect/ai-cloudflare): its Workers AI decision models, Workers AI language, embedding, reranking, transcription, speech and image models, plus Anthropic, Cohere and OpenAI moderation routed through a **Cloudflare AI Gateway** by Worker binding or public HTTPS endpoint. Provider keys are BYOK, configured on the gateway and never in application code. Formerly `@thomasfosterau/effect-ai-gateway` (deprecated; every export kept its name).

## Install

```sh
pnpm add @thomasfosterau/effect-ai-cloudflare @thomasfosterau/effect-ext @thomasfosterau/effect-ai-cohere effect @effect/ai-cloudflare @effect/ai-anthropic @effect/ai-openai-compat
```

`effect`, `@effect/ai-cloudflare`, `@effect/ai-anthropic` and `@effect/ai-openai-compat` (all `^4.2.0`) are peer dependencies: `effect` must be a single copy across your app. A Worker's `env.AI`, typed by `@cloudflare/workers-types` `>=4.20250312.0`, is assignable to its binding type; the package doesn't depend on workers-types. `@thomasfosterau/effect-ext` and `@thomasfosterau/effect-ai-cohere` are dependencies; add `@thomasfosterau/effect-ext` yourself to import the `RerankerModel` / `ModerationModel` tags.

## Worker binding example

```ts
import { Effect, Layer } from "effect";
import { LanguageModel } from "effect/ai";
import { FetchHttpClient } from "effect/http";
import { Anthropic } from "@thomasfosterau/effect-ai-cloudflare";

// Inside a Worker with an `AI` binding (`Ai` is from @cloudflare/workers-types).
declare const env: { AI: Ai };

const layer = Anthropic.languageModelLayer({
  binding: { ai: env.AI, gatewayId: "my-gateway" },
  model: "claude-sonnet-4-5",
}).pipe(Layer.provide(FetchHttpClient.layer));

const program = LanguageModel.generateText({ prompt: "Hello" }).pipe(Effect.provide(layer));
```

## Public HTTPS and custom config example

```ts
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { RerankerModel } from "@thomasfosterau/effect-ext";
import { Cohere } from "@thomasfosterau/effect-ai-cloudflare";

const gateway = Config.all({
  accountId: Config.String("CLOUDFLARE_ACCOUNT_ID"),
  gatewayId: Config.String("CLOUDFLARE_AI_GATEWAY_ID"),
  token: Config.Redacted("CLOUDFLARE_AIG_TOKEN"),
});

const layer = Cohere.rerankerLayerUrlConfig({ gateway }).pipe(Layer.provide(FetchHttpClient.layer));

const program = RerankerModel.rerank({
  query: "needle",
  documents: ["hay", "needle-adjacent"],
}).pipe(Effect.provide(layer));
```

Use `…LayerUrl` instead when the `GatewayUrlConfig` value is already explicit. Every `…LayerUrlConfig` also accepts no `gateway` option and then defaults to `Url.gatewayUrlConfig`: `CF_ACCOUNT_ID`, `CF_AIG_GATEWAY_ID` and `CF_AIG_TOKEN`, all required. Workers AI additionally defaults its API token to `CF_API_TOKEN`; its `apiToken` and `apiUrl` configs can be replaced just like `gateway`.

## Workers AI example

`WorkersAiRun.layer` runs models through `env.AI`. This Worker embeds a query, then reranks what it finds, with both models in one layer:

```ts
import { Effect, Layer } from "effect";
import { EmbeddingModel } from "effect/ai";
import { RerankerModel } from "@thomasfosterau/effect-ext";
import { WorkersAiRun } from "@thomasfosterau/effect-ai-cloudflare";

interface Env {
  readonly AI: Ai;
}
declare const search: (vector: ReadonlyArray<number>) => Effect.Effect<ReadonlyArray<string>>;

const models = Layer.mergeAll(
  WorkersAiRun.embeddingLayer({ model: "@cf/baai/bge-m3" }),
  WorkersAiRun.rerankerLayer(),
);

const answer = Effect.fn(function* (query: string) {
  const embeddings = yield* EmbeddingModel.EmbeddingModel;
  const { vector } = yield* embeddings.embed(query);
  const documents = yield* search(vector);
  const { results } = yield* RerankerModel.rerank({ query, documents, topN: 3 });
  return results.map(({ index }) => documents[index]);
});

export default {
  fetch: (request, env) =>
    answer(new URL(request.url).searchParams.get("q") ?? "").pipe(
      Effect.map((found) => Response.json(found)),
      Effect.provide(Layer.provide(models, WorkersAiRun.layer({ ai: env.AI }))),
      Effect.runPromise,
    ),
} satisfies ExportedHandler<Env>;
```

Outside a Worker, `WorkersAiRun.layerUrl({ accountId, apiToken })` runs the same models over REST. Either takes a `gatewayId` to go through an AI Gateway.

| Service | Constructor | Models |
| --- | --- | --- |
| `LanguageModel` | `WorkersAi.languageModelLayer` (REST) | Any text generation model, such as `@cf/openai/gpt-oss-120b` or `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| `EmbeddingModel` | `WorkersAi.embeddingLayer` (REST, reports tokens used), `WorkersAiRun.embeddingLayer` | Any text embedding model, such as `@cf/baai/bge-m3` or `@cf/qwen/qwen3-embedding-0.6b` |
| `RerankerModel` | `WorkersAiRun.rerankerLayer` | `@cf/baai/bge-reranker-base` |
| `TranscriptionModel` | `WorkersAiRun.transcriptionLayer` | `@cf/openai/whisper-large-v3-turbo` |
| `SpeechModel` | `WorkersAiRun.speechLayer` | `@cf/deepgram/aura-1` (default), `@cf/deepgram/aura-2-en`, `@cf/deepgram/aura-2-es` |
| `ImageModel` | `WorkersAiRun.imageLayer` | `@cf/black-forest-labs/flux-1-schnell` (default), the Stable Diffusion models, `@cf/leonardo/lucid-origin`, `@cf/leonardo/phoenix-1.0`; not `flux-2`, which takes a form |

Each `model` option lists the ids it knows and accepts any other. An `AiError` carries Workers AI's own error code in its reason's `metadata`.

## Document parsing example

Workers AI converts PDFs, office documents, HTML and images to Markdown. It gives a document as one page, and takes its bytes rather than a URL.

```ts
import { Effect } from "effect";
import { DocumentParseModel, Mime } from "@thomasfosterau/effect-ext";
import { WorkersAiDocumentParseModel } from "@thomasfosterau/effect-ai-cloudflare";

declare const env: { AI: Ai };
declare const pdf: Uint8Array;

const program = DocumentParseModel.parse({
  document: {
    data: pdf,
    mediaType: Mime.MediaType.MediaType.make("application/pdf"),
    name: "report.pdf",
  },
}).pipe(
  Effect.map(({ pages }) => pages[0]?.markdown),
  Effect.provide(WorkersAiDocumentParseModel.layer({ ai: env.AI })),
);
```

## Gateway controls

`Gateway.withGatewayOptions` sets the gateway's per-request controls (caching, logging, timeout, retries, metadata, billing) for the calls inside it. `requestOptions` on any constructor sets defaults, which a call overrides field by field.

```ts
import { Effect } from "effect";
import { RerankerModel } from "@thomasfosterau/effect-ext";
import { Gateway } from "@thomasfosterau/effect-ai-cloudflare";

const program = Effect.gen(function* () {
  const response = yield* RerankerModel.rerank({ query: "needle", documents: ["hay"] }).pipe(
    Gateway.withGatewayOptions({
      cacheTtl: "1 hour",
      maxAttempts: 3,
      metadata: { team: "search" },
    }),
  );
  return response.metadata?.cloudflare; // { gateway: [{ logId, requestId, step }] }
});
```

| Option           | Header                   | Limits                                |
| ---------------- | ------------------------ | ------------------------------------- |
| `skipCache`      | `cf-aig-skip-cache`      |                                       |
| `cacheTtl`       | `cf-aig-cache-ttl`       | at least 60 seconds                   |
| `cacheKey`       | `cf-aig-cache-key`       | printable ASCII                       |
| `collectLog`     | `cf-aig-collect-log`     |                                       |
| `requestTimeout` | `cf-aig-request-timeout` |                                       |
| `maxAttempts`    | `cf-aig-max-attempts`    | 1 to 5                                |
| `retryDelay`     | `cf-aig-retry-delay`     | up to 60 seconds                      |
| `backoff`        | `cf-aig-backoff`         | `constant`, `linear` or `exponential` |
| `metadata`       | `cf-aig-metadata`        | 10 entries, no name starting `cf.`    |
| `noWholesale`    | `cf-aig-no-wholesale`    |                                       |

An option outside its limits fails the call with an `AiError` before a request is sent. For `streamText`, provide the options to the stream: `Stream.provideService(Gateway.GatewayOptions, { … })`.

The gateway's log ids, which you need to attach feedback to a request, are in a reranker's and a moderation's `metadata.cloudflare.gateway` and on the current span (`cloudflare.ai_gateway.log_id`, `.request_id`, `.step`). For any other call, `Gateway.withGatewayLogs(effect)` returns them beside its result.

## Constructors

Each module is a namespace on the root (`import { Cohere } from "@thomasfosterau/effect-ai-cloudflare"`) and its own subpath (`@thomasfosterau/effect-ai-cloudflare/Cohere`).

| Module | Binding constructors | Public HTTPS constructors |
| --- | --- | --- |
| `Anthropic` | `makeLanguageModel`, `languageModelLayer` | `languageModelLayerUrl`, `languageModelLayerUrlConfig` |
| `Cohere` embeddings | `makeEmbeddingModel`, `embeddingLayer` | `embeddingLayerUrl`, `embeddingLayerUrlConfig` |
| `Cohere` reranking | `makeReranker`, `rerankerLayer` | `rerankerLayerUrl`, `rerankerLayerUrlConfig` |
| `OpenAiModeration` | `makeModel`, `modelLayer` | `modelLayerUrl`, `modelLayerUrlConfig` |
| `WorkersAi` client | REST only: `makeCloudflareClient`, `cloudflareClientLayer` | `cloudflareClientLayerConfig` |
| `WorkersAi` decisions | REST only: `makeDecisionModel`, `decisionModelLayer` | `decisionModelLayerConfig` |
| `WorkersAi` language model | REST only: `makeLanguageModel`, `languageModelLayer` (the gateway is optional) | `languageModelLayerConfig` |
| `WorkersAi` embeddings | REST only: `makeEmbeddingModel`, `embeddingLayer` (the gateway is optional) | `embeddingLayerConfig` |
| `WorkersAiRun` | `layer` (the gateway is optional) | `layerUrl`, `layerUrlConfig` (Cloudflare's REST API, the gateway is optional) |
| `WorkersAiDocumentParseModel` | `make`, `layer` (no gateway) | `layerUrl`, `layerUrlConfig` (Cloudflare's REST API, no gateway) |

`make…` constructors return an effect containing the service. `…Layer` constructors provide that service through a Worker binding; `…LayerUrl` takes an explicit gateway value; `…LayerUrlConfig` loads it through `Config`.

**Every HTTP-backed constructor requires an `HttpClient` from its caller.** Provide `FetchHttpClient.layer`, or provide your own client layer to add tracing, retries, rate limiting or test doubles; none is installed internally. `WorkersAiRun.layer`, moderation's raw Worker `AI.run()` binding transport and document parsing's `env.AI.toMarkdown` are the exceptions and have no HTTP requirement. Provider-call failures are `AiError`s naming the module and method; config layers can also fail construction with `ConfigError`.

| Shared module | What it contains |
| --- | --- |
| `Gateway` | Per-request controls and log ids: `GatewayRequestOptions`, `GatewayOptions`, `withGatewayOptions`, `withGatewayLogs`. |
| `Binding` | The Worker-binding transport: `GatewayBinding`, `Options`, `gatewayUrl`, `gatewayRun`. |
| `Url` | The public-HTTPS transport: `GatewayUrlConfig`, `Options`, `ConfigOptions`, `gatewayUrlConfig`, `gatewayBaseUrl`, `cfAigAuthorizationHeader`. |

Per-export detail is in the [source doc comments](https://github.com/thomasfosterau/effect-ext/tree/trunk/packages/effect-ai-cloudflare/src).

## Links

- [Source and API doc comments](https://github.com/thomasfosterau/effect-ext/tree/trunk/packages/effect-ai-cloudflare)
- [Repository README](https://github.com/thomasfosterau/effect-ext/blob/trunk/README.md)
- [Contributing](https://github.com/thomasfosterau/effect-ext/blob/trunk/docs/CONTRIBUTING.md)
- [Cloudflare AI Gateway docs](https://developers.cloudflare.com/ai-gateway/)

## License

MIT
