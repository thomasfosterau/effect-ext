---
"@thomasfosterau/effect-ext": minor
"@thomasfosterau/effect-ai-mistral": patch
"@thomasfosterau/effect-ai-cohere": patch
"@thomasfosterau/effect-ai-voyage": patch
"@thomasfosterau/effect-ai-elevenlabs": patch
---

A rate-limited provider response now says how long to wait. `AiProvider`'s mapping reads `Retry-After` (seconds or an HTTP date) into `RateLimitError.retryAfter` on a 429, and on a 503 that sends it, and records the provider's `ratelimit-*` / `x-ratelimit-*` headers (and ElevenLabs' concurrency headers) in the error's metadata. `AiProvider` adds `retryAfterFromHeaders` and `ErrorMappers.reasonFromResponse`. The evals runner's default retry schedule waits at least an error's `retryAfter`; a schedule you pass is used unchanged.
