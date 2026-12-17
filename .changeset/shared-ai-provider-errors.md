---
"@thomasfosterau/effect-ext": minor
"@thomasfosterau/effect-ai-mistral": patch
"@thomasfosterau/effect-ai-cohere": patch
"@thomasfosterau/effect-ai-voyage": patch
"@thomasfosterau/effect-ai-elevenlabs": patch
---

Add `@thomasfosterau/effect-ext/AiProvider`: the `AiError` mapping for an HTTP client's failures (`makeErrorMappers`), `redactHeaders`, `optionalField` and `fileToImageUrl`, shared by the provider packages. Mistral, Cohere, Voyage and ElevenLabs now use it instead of their own copies, so they classify failures identically; `effect-ai-mistral` gains a dependency on `@thomasfosterau/effect-ext`.
