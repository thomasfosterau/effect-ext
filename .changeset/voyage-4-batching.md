---
"@thomasfosterau/effect-ai-voyage": minor
---

Add the Voyage 4 family (`voyage-4-large`, `voyage-4`, `voyage-4-lite`, `voyage-4-nano`, `voyage-code-4`) and `voyage-context-3` to `EMBEDDING_MODELS`, with each model's per-request token limit. `embedMany` now splits large inputs across requests (at most 1000 inputs and the model's token limit each) and sums usage. A known model rejects an `outputDimension` it does not offer before sending anything. New `embedQuantized` returns `int8` / `uint8` / `binary` / `ubinary` embeddings as typed arrays, and `embedContextualized` calls `/v1/contextualizedembeddings`.
