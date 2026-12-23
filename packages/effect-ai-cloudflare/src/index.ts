/**
 * Cloudflare AI for Effect. Workers AI decision models through the official
 * `@effect/ai-cloudflare` package (`WorkersAi`, which re-exports its
 * `CloudflareClient`, `CloudflareDecisionModel` and `CloudflareSchema`), Workers
 * AI models over REST (`WorkersAi`) or `env.AI` (`WorkersAiRun`), and
 * Effect AI providers (Anthropic, Cohere, OpenAI moderation) routed through
 * a Cloudflare AI Gateway, by Worker binding or by the public HTTPS endpoint
 * (the `…LayerUrl` / `…LayerUrlConfig` variants). Every HTTP-backed
 * constructor takes its `HttpClient` from the caller. Provider keys are BYOK,
 * configured on the gateway, so no layer here takes a vendor API key except
 * OpenAI moderation's opt-in `apiKey`. Anthropic and Cohere repoint their
 * first-party provider clients at the gateway through the client's `apiUrl`
 * override; OpenAI moderation is built directly on the gateway transports.
 * Every failure (a rejected call, a non-2xx status, an unreadable or
 * undecodable body) is an `AiError` naming the provider module and method.
 *
 * The barrel re-exports no `RerankerModel` name: the reranker abstraction
 * that `Cohere.makeReranker` / `Cohere.rerankerLayer` implement lives in
 * `@thomasfosterau/effect-ext/RerankerModel`, so import it from there.
 *
 * @module effect-ai-cloudflare
 */

export * as Anthropic from "./Anthropic";
export * as Binding from "./Binding";
export * as Cohere from "./Cohere";
export * as Gateway from "./Gateway";
export * as OpenAiModeration from "./OpenAiModeration";
export * as Url from "./Url";
export * as WorkersAi from "./WorkersAi";
export * as WorkersAiDocumentParseModel from "./WorkersAiDocumentParseModel";
export * as WorkersAiRun from "./WorkersAiRun";
