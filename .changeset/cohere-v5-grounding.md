---
"@thomasfosterau/effect-ai-cohere": minor
"@thomasfosterau/effect-ai-cloudflare": minor
---

The default Cohere models move to v5: `EMBEDDING_MODEL` is now `embed-v5.0-pro` (was `embed-v4.0`) and `RERANK_MODEL` is now `rerank-v5.0-pro` (was `rerank-v3.5`), in both `effect-ai-cohere` and `effect-ai-cloudflare`'s `Cohere` module. Vectors from `embed-v5.0` are not comparable with `embed-v4.0` ones: pass `model: "embed-v4.0"` to keep an existing index, or re-embed it. The pinned output dimension stays 1024.

`CohereLanguageModel.Config` gains `documents` and `citationMode` (grounded generation: citations come back as `source` parts with the cited span under `metadata.cohere`), `thinking` (thinking content comes back as reasoning parts, streamed and not), `safetyMode` and `strictTools`. Structured output together with documents or tools now fails with an `InvalidUserInputError` before the request, since Cohere rejects it. `CohereEmbeddingModel.embedQuantized` returns `int8` / `uint8` / `binary` / `ubinary` embeddings as typed arrays.
