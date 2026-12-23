---
"@thomasfosterau/effect-ai-cloudflare": minor
"@thomasfosterau/effect-ai-cohere": minor
---

Set AI Gateway request controls and read its log ids. `Gateway.withGatewayOptions` applies caching, logging, timeout, retry, metadata and billing controls to the gateway calls inside it, over the `requestOptions` every constructor now takes. `cf-aig-log-id`, `cf-aig-request-id` and `cf-aig-step` are on the current span, in a reranker's and a moderation's `metadata.cloudflare.gateway`, and returned beside any other call's result by `Gateway.withGatewayLogs`.

`Binding.gatewayRun` takes `extraHeaders` for the gateway, and `Binding.GatewayRunOptions.extraHeaders` is no longer `never`.

`CohereEmbeddingModel` takes `batchKey`, `EmbeddingModel.make`'s own option, so that concurrent `embed` calls with different per-call settings are not batched together.
