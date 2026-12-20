---
"@thomasfosterau/effect-ai-cloudflare": minor
---

**Breaking:** align the gateway constructors with the provider packages' `make` / `layer` / `layerConfig` conventions. Binding constructors take `{ binding }`, explicit public-HTTPS layers are named `…LayerUrl` and take `{ gateway }`, and `…LayerUrlConfig` accepts a caller-supplied `Config` for `gateway` (defaulting to `Url.gatewayUrlConfig`). Embedding, reranking and moderation now have layers as well as effect constructors. Workers AI also accepts configurable `apiToken` and `apiUrl` values.

Every HTTP-backed constructor now requires an `HttpClient` from its caller; none provides `FetchHttpClient` internally. Provide `FetchHttpClient.layer` or a middleware/test client externally. Moderation's raw Worker `AI.run()` binding transport remains HTTP-client-free.

Migration (the old URL export names are removed):

| Before | After |
| --- | --- |
| `Anthropic.languageModelLayer(binding, options)` | `Anthropic.languageModelLayer({ binding, ...options })`, with `HttpClient` provided |
| `Anthropic.languageModelLayerFromUrl(options)` | `Anthropic.languageModelLayerUrlConfig(options)` for the default `CF_*` names, or `languageModelLayerUrl({ ...options, gateway })` for an explicit value; provide `HttpClient` |
| `Cohere.makeEmbeddingModel(binding, options)` | `Cohere.makeEmbeddingModel({ binding, ...options })` or `Cohere.embeddingLayer({ binding, ...options })`, with `HttpClient` provided |
| `Cohere.makeEmbeddingModelFromUrl(options)` | Provide `Cohere.embeddingLayerUrlConfig(options)` or `embeddingLayerUrl({ ...options, gateway })`, with `HttpClient` provided |
| `Cohere.makeReranker(binding)` | `Cohere.makeReranker({ binding })` or `Cohere.rerankerLayer({ binding })`, with `HttpClient` provided |
| `Cohere.makeRerankerFromUrl` (an effect value) | Provide `Cohere.rerankerLayerUrlConfig()` or `rerankerLayerUrl({ gateway })`, with `HttpClient` provided |
| `OpenAiModeration.makeModel(binding, options)` | `OpenAiModeration.makeModel({ binding, ...options })` or `modelLayer({ binding, ...options })`; the raw binding transport needs no `HttpClient` |
| `OpenAiModeration.makeModelFromUrl(options)` | Provide `OpenAiModeration.modelLayerUrlConfig(options)` or `modelLayerUrl({ ...options, gateway })`, with `HttpClient` provided |
| `WorkersAi.cloudflareClientLayer(options)` | Same options, with `HttpClient` provided; `makeCloudflareClient(options)` is the effect form |
| `WorkersAi.cloudflareClientLayerConfig` (a layer value) | `WorkersAi.cloudflareClientLayerConfig()`, with `HttpClient` provided; pass `gateway`, `apiToken` and `apiUrl` configs to replace the defaults |
| `WorkersAi.decisionModelLayerConfig({ model })` | Same call, with `HttpClient` provided; use `decisionModelLayer({ ...clientOptions, model })` for explicit values or `makeDecisionModel` for the effect form |
