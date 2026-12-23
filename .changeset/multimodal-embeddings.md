---
"@thomasfosterau/effect-ext": minor
"@thomasfosterau/effect-ai-voyage": minor
"@thomasfosterau/effect-ai-cohere": minor
---

Add `MultimodalEmbeddingModel`, for embedding text, images and video into one vector space.

- `MultimodalEmbeddingModel.embed({ inputs, inputType })` gives one vector per input. An input is an array of parts made with `text`, `image` and `video`. A media type, file size, pixel count or URL the provider does not take fails with an `AiError` before any request.
- `VoyageMultimodalEmbeddingModel` implements it over `/v1/multimodalembeddings`, and `VoyageClient` gains `createMultimodalEmbeddings`.
- `CohereMultimodalEmbeddingModel` implements it over `/v2/embed`, for text and images.
- `AiProvider.batchByWeight` splits items into batches within a provider's per-request limits.
