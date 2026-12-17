---
"@thomasfosterau/effect-ext": minor
"@thomasfosterau/effect-ai-mistral": patch
"@thomasfosterau/effect-ai-cohere": patch
"@thomasfosterau/effect-ai-voyage": patch
"@thomasfosterau/effect-ai-elevenlabs": patch
---

Write OpenTelemetry GenAI attributes (`gen_ai.provider.name`, `gen_ai.operation.name`, request parameters, response id and finish reasons, token usage) on the provider spans. Mistral and Cohere annotate chat calls, including the final streaming chunk; Cohere and Voyage annotate embeddings and rerank; ElevenLabs annotates text-to-speech, speech-to-text and speech-to-speech. `AiProvider.annotateCurrentSpan` is the shared helper, and does nothing outside a span.
