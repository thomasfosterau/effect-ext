---
"@thomasfosterau/effect-ext": minor
"@thomasfosterau/effect-ai-cohere": patch
---

Align the AI tags with `effect/ai` 4.2: every tag (`RerankerModel`, `ClassifierModel`, `ModerationModel`, `SpeechModel`, `ImageModel`, `VoiceConversionModel`) gains a `TypeId` brand with an `isX` guard, a module-level accessor per operation (`RerankerModel.rerank(...)`), `metadata` on its response, and a `gen_ai.operation.name` attribute on its span. `RerankerModel` documents may be `{ text, id? }`, and each result carries the caller's `id` back. `ClassifierModel.fromDecisionModel(labels)` backs a classifier with an `effect/ai` `DecisionModel`. Cohere's reranker returns its response id as `metadata.cohere.id`.
