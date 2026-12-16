---
"@thomasfosterau/effect-ai-elevenlabs": patch
"@thomasfosterau/effect-ai-cloudflare": patch
---

The ElevenLabs `xi-api-key` header and the AI Gateway's `cf-aig-authorization` header are added to `Headers.CurrentRedactedNames` around each of the client's requests, so a request span that records headers (`HttpClient.TracerHeaderFilter`) shows them as `<redacted>` instead of the key. `ElevenLabsClient.apiKeyHeader` and `Url.cfAigAuthorizationHeaderName` name the headers, for an application to add at its root, and `Url.redactGatewayToken` applies the same redaction to a client of your own.
