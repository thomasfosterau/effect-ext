---
"@thomasfosterau/effect-ai-cloudflare": patch
---

Repoint the Cohere gateway route at `@thomasfosterau/effect-ai-cohere`'s client through its `apiUrl` override, matching how `Anthropic.ts` repoints `@effect/ai-anthropic`, instead of re-implementing Cohere's v2 `/embed` and `/rerank` wire format. Model pins, request bodies and response decoding now live only in `effect-ai-cohere`; the binding variants resolve the route URL with `gatewayUrl` and ride `FetchHttpClient`, as the Anthropic route does. Adds `@thomasfosterau/effect-ai-cohere` as a dependency.
