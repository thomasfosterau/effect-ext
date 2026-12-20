# @thomasfosterau/effect-ai-cloudflare

Cloudflare AI for [Effect](https://effect.website), built on the official [`@effect/ai-cloudflare`](https://www.npmjs.com/package/@effect/ai-cloudflare): its Workers AI decision models, plus Anthropic, Cohere and OpenAI moderation routed through a **Cloudflare AI Gateway** by Worker binding or public HTTPS endpoint. Provider keys are BYOK, configured on the gateway and never in application code. Formerly `@thomasfosterau/effect-ai-gateway` (deprecated; every export kept its name).

## Install

```sh
pnpm add @thomasfosterau/effect-ai-cloudflare @thomasfosterau/effect-ext @thomasfosterau/effect-ai-cohere effect @effect/ai-cloudflare @effect/ai-anthropic
```

`effect` and `@effect/ai-cloudflare` (`^4.0.6`, the first `@effect/ai-cloudflare` with AI Gateway routing) and `@effect/ai-anthropic` (`^4.0.0`) are peer dependencies: `effect` must be a single copy across your app. A Worker's `env.AI`, typed by `@cloudflare/workers-types` `>=4.20250312.0`, is assignable to its binding type; the package doesn't depend on workers-types. `@thomasfosterau/effect-ext` and `@thomasfosterau/effect-ai-cohere` are dependencies; add `@thomasfosterau/effect-ext` yourself to import the `RerankerModel` / `ModerationModel` tags.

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

`make…` constructors return an effect containing the service. `…Layer` constructors provide that service through a Worker binding; `…LayerUrl` takes an explicit gateway value; `…LayerUrlConfig` loads it through `Config`.

**Every HTTP-backed constructor requires an `HttpClient` from its caller.** Provide `FetchHttpClient.layer`, or provide your own client layer to add tracing, retries, rate limiting or test doubles; none is installed internally. Moderation's raw Worker `AI.run()` binding transport is the exception and has no HTTP requirement. Provider-call failures are `AiError`s naming the module and method; config layers can also fail construction with `ConfigError`.

| Shared module | What it contains |
| --- | --- |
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
