---
"@thomasfosterau/effect-ai-cloudflare": minor
---

The Cohere and OpenAI moderation gateway routes now classify failures the way every other provider does, through effect-ext's `AiProvider` mapping. A dropped connection (a rejected binding `run()` or a transport failure over HTTPS) is a retryable `NetworkError` with reason `TransportError`, where it was a non-retryable `UnknownError`. An unreadable 2xx body is an `InvalidOutputError`, where it was an `UnknownError`. A non-2xx status carries `http` (status, body and redacted response headers) on its reason, and a schema mismatch keeps its structured issue (`InvalidOutputError.fromSchemaError`). Code that matched `UnknownError` from these routes should match `NetworkError` or `InvalidOutputError`.
