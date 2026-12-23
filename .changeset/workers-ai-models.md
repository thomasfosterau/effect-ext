---
"@thomasfosterau/effect-ai-cloudflare": minor
---

Add Workers AI models.

- `WorkersAi.languageModelLayer` and `WorkersAi.embeddingLayer` use Workers AI's OpenAI-compatible REST endpoints, with or without an AI Gateway. Each has a `…Config` variant.
- `WorkersAiRun` runs models through `env.AI.run`, or over REST: `embeddingLayer`, `rerankerLayer`, `transcriptionLayer`, `speechLayer` and `imageLayer`.
- An `AiError` from these models carries Workers AI's error code in its metadata.

`@effect/ai-openai-compat` is a new peer dependency: install it beside `@effect/ai-anthropic`.
