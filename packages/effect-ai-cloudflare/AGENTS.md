# @thomasfosterau/effect-ai-cloudflare

Cloudflare AI for Effect, extending the official `@effect/ai-cloudflare`. Two halves:

- **Workers AI** (`WorkersAi.ts`): re-exports `@effect/ai-cloudflare`'s `CloudflareClient`, `CloudflareDecisionModel` and `CloudflareSchema` unchanged, and builds that `CloudflareClient` from the same gateway config the routes use (`gatewayId` routing plus the `cf-aig-authorization` token). REST only: upstream's client is an `HttpClient` against `api.cloudflare.com`, so there is no `env.AI.run` variant.
- **The AI Gateway routes**: repoint other providers' clients at a Cloudflare AI Gateway route, through a Worker `AI` binding or the gateway's public HTTPS endpoint, BYOK. Anthropic goes through the upstream `@effect/ai-anthropic` client; Cohere embed / rerank goes through `@thomasfosterau/effect-ai-cohere`'s client (its `apiUrl` override); OpenAI moderation goes through the gateway's universal endpoint. These do not sit on `CloudflareClient`: it authenticates with a Cloudflare API token as `Authorization: Bearer` against `api.cloudflare.com` and turns every non-2xx into an `HttpClientError`, while the routes call `gateway.ai.cloudflare.com` (or the binding), carry the provider's own auth (BYOK: none, the gateway injects it) and map a non-2xx body through `AiError.reasonFromHttpStatus`.

`WorkersAiDocumentParseModel.ts` (an `effect-ext` `DocumentParseModel`) belongs to neither half: it calls `env.AI.toMarkdown`, or its REST twin, with no gateway.

## Boundary

Peers: `effect` and `@effect/ai-cloudflare` (both `^4.0.6`, `catalogs.ai-cloudflare-peers`: `CloudflareClient`'s `gatewayId` option first shipped in @effect/ai-cloudflare 4.0.6, which peers on `effect ^4.0.6`), and `@effect/ai-anthropic`. `@cloudflare/workers-types` is a devDependency only: types-only packages are never peers unless the public API names them. May import `@thomasfosterau/effect-ext` and `@thomasfosterau/effect-ai-cohere` from this workspace (`.fallowrc.json` zone `cloudflare`). The barrel re-exports each module as a namespace (`export * as Cohere from "./Cohere"`), like every other package; `WorkersAi` adds upstream's three namespaces inside its own and re-exports no `RerankerModel` name; consumers import it from `@thomasfosterau/effect-ext/RerankerModel`.

## Invariants

- **The published `.d.ts` names nothing from `@cloudflare/workers-types`**: the binding is typed by the structural `WorkersAiBinding` / `WorkersAiGateway` / `MarkdownBinding`, which a real `env.AI: Ai` must stay assignable to (`tests/workers-types-binding.test.ts`; `vp run check:dist` compiles a Worker probe against the built types). The workers-types peer floor is the first release whose `AiGateway` declares `getUrl()`.
- **No provider key is read.** Keys live on the gateway; upstream clients get `apiKey: undefined`. The only keys taken are `OpenAiModeration`'s optional, caller-supplied `apiKey` and Workers AI's Cloudflare API token (`CF_API_TOKEN`), which is Cloudflare's own, not a provider's.
- **Every gateway route has binding constructors and `…LayerUrl` / `…LayerUrlConfig` variants** (Workers AI, REST only, is the exception) sharing one request body and one lenient response decode. Every HTTP-backed constructor requires the caller's `HttpClient`; none provides `FetchHttpClient` internally. Moderation's raw `AI.run()` binding transport and `WorkersAiDocumentParseModel`'s binding constructors are the only ones with no HTTP requirement.
- **URL config is caller-selectable.** `…LayerUrl` takes an explicit `Url.Options.gateway`; `…LayerUrlConfig` accepts `Url.ConfigOptions.gateway`, defaulting to `Url.gatewayUrlConfig` (`CF_ACCOUNT_ID`, `CF_AIG_GATEWAY_ID`, `CF_AIG_TOKEN`), all required with no default gateway id. Workers AI also accepts `Config` for `apiToken` (default `CF_API_TOKEN`) and `apiUrl`. A missing or empty required value fails construction with a `ConfigError`.
- **Every failure is an `AiError`** naming the module and method: a rejected binding call, a non-2xx status, an unreadable or undecodable body.
- **Interrupting a `gatewayRun` aborts the subrequest** (the `signal` from `Effect.tryPromise` is passed to `run`; `tests/binding.test.ts`). HTTPS variants use the caller's `HttpClient`; `FetchHttpClient` is interruption-safe when the caller chooses it.
- **No application vocabulary**: the gateway id is always the caller's.
