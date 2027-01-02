# @thomasfosterau/effect-ai-cloudflare

## Released as @thomasfosterau/effect-ai-gateway

This package was published as `@thomasfosterau/effect-ai-gateway` until 0.5.1 and renamed before its first release under this name (0.1.0). The entries below are that package's.

## 0.20.0

### Patch Changes

- Updated dependencies [[`df9fa53`](https://github.com/thomasfosterau/effect-ext/commit/df9fa53114f080a7d5c80da4f63227d902ab8dde), [`f15c6ae`](https://github.com/thomasfosterau/effect-ext/commit/f15c6aed747fc0e1bc36f873f76d3eca06fe5e78)]:
  - @thomasfosterau/effect-ext@0.20.0
  - @thomasfosterau/effect-ai-cohere@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [[`9290869`](https://github.com/thomasfosterau/effect-ext/commit/92908695d408663dd12840663642924fd8609537)]:
  - @thomasfosterau/effect-ext@0.19.0
  - @thomasfosterau/effect-ai-cohere@0.19.0

## 0.18.1

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-ai-cohere@0.18.1
  - @thomasfosterau/effect-ext@0.18.1

## 0.18.0

### Minor Changes

- [#469](https://github.com/thomasfosterau/effect-ext/pull/469) [`df5fb7b`](https://github.com/thomasfosterau/effect-ext/commit/df5fb7b19661f3d8efc106c3faef49642ee8e3b2) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** media types are effect-ext's `Mime` `MediaType`, not `string`, following its document parsing, multimodal embedding, image and voice conversion models. Wrap a literal in `MediaType.make("application/pdf")`. ElevenLabs' `AudioResult.contentType` is an `Option<MediaType>`, and `None` for a header that is not a media type.

### Patch Changes

- [#467](https://github.com/thomasfosterau/effect-ext/pull/467) [`291cf2f`](https://github.com/thomasfosterau/effect-ext/commit/291cf2f324dde2c3a6f1399bb3b9e8e54b49f6bb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.

- [#473](https://github.com/thomasfosterau/effect-ext/pull/473) [`7a70a58`](https://github.com/thomasfosterau/effect-ext/commit/7a70a5849b8df8ad9cf9f4afe06c18a3f1eed602) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Bundlers now drop the parts of the library an app doesn't use. Importing one module from the root entry kept all of it, and all it reached. `dist/` has one file per module, and the calls each makes while loading are marked pure.
- Updated dependencies [[`4048f55`](https://github.com/thomasfosterau/effect-ext/commit/4048f55a0b712d00ecd1907f3e3d89b5b4cc082d), [`230bddf`](https://github.com/thomasfosterau/effect-ext/commit/230bddfb243fa0a9a2acc6a435c54dba47a188da), [`df5fb7b`](https://github.com/thomasfosterau/effect-ext/commit/df5fb7b19661f3d8efc106c3faef49642ee8e3b2), [`291cf2f`](https://github.com/thomasfosterau/effect-ext/commit/291cf2f324dde2c3a6f1399bb3b9e8e54b49f6bb), [`7a70a58`](https://github.com/thomasfosterau/effect-ext/commit/7a70a5849b8df8ad9cf9f4afe06c18a3f1eed602)]:
  - @thomasfosterau/effect-ext@0.18.0
  - @thomasfosterau/effect-ai-cohere@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-ai-cohere@0.17.0
  - @thomasfosterau/effect-ext@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [[`5ff84d8`](https://github.com/thomasfosterau/effect-ext/commit/5ff84d8e1de98a9d7d9d88060742663294d7a8fa)]:
  - @thomasfosterau/effect-ext@0.16.0
  - @thomasfosterau/effect-ai-cohere@0.16.0

## 0.15.0

### Minor Changes

- [#435](https://github.com/thomasfosterau/effect-ext/pull/435) [`7f7724d`](https://github.com/thomasfosterau/effect-ext/commit/7f7724d717ac98e21ba58e5d27af6e5dee6618c7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Set AI Gateway request controls and read its log ids. `Gateway.withGatewayOptions` applies caching, logging, timeout, retry, metadata and billing controls to the gateway calls inside it, over the `requestOptions` every constructor now takes. `cf-aig-log-id`, `cf-aig-request-id` and `cf-aig-step` are on the current span, in a reranker's and a moderation's `metadata.cloudflare.gateway`, and returned beside any other call's result by `Gateway.withGatewayLogs`.
  
  `Binding.gatewayRun` takes `extraHeaders` for the gateway, and `Binding.GatewayRunOptions.extraHeaders` is no longer `never`.
  
  `CohereEmbeddingModel` takes `batchKey`, `EmbeddingModel.make`'s own option, so that concurrent `embed` calls with different per-call settings are not batched together.

- [#438](https://github.com/thomasfosterau/effect-ext/pull/438) [`4022306`](https://github.com/thomasfosterau/effect-ext/commit/4022306edd42692fc786874583a587888eeb5a57) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `DocumentParseModel`, for turning a PDF, office document or image into Markdown.
  
  - `DocumentParseModel.parse({ document, pages, includeImages })` gives the document's pages as Markdown. A media type, size, URL, page selection or image request the provider does not support fails with an `AiError` before any request.
  - `MistralDocumentParseModel` implements it over `/v1/ocr`, with page selection and page images. `MistralClient` gains `createOcr`.
  - `WorkersAiDocumentParseModel` implements it over `env.AI.toMarkdown` or Cloudflare's REST API. A document is one page.
  - `CohereDocumentParseModel` implements it over `/v2/parse`, for images. `CohereClient` gains `parse`.

- [#448](https://github.com/thomasfosterau/effect-ext/pull/448) [`b6f7e27`](https://github.com/thomasfosterau/effect-ext/commit/b6f7e27536dc07fe62cbe02fbd1e7c3bb3b44400) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add Workers AI models.
  
  - `WorkersAi.languageModelLayer` and `WorkersAi.embeddingLayer` use Workers AI's OpenAI-compatible REST endpoints, with or without an AI Gateway. Each has a `…Config` variant.
  - `WorkersAiRun` runs models through `env.AI.run`, or over REST: `embeddingLayer`, `rerankerLayer`, `transcriptionLayer`, `speechLayer` and `imageLayer`.
  - An `AiError` from these models carries Workers AI's error code in its metadata.
  
  `@effect/ai-openai-compat` is a new peer dependency: install it beside `@effect/ai-anthropic`.

### Patch Changes

- Updated dependencies [[`7f7724d`](https://github.com/thomasfosterau/effect-ext/commit/7f7724d717ac98e21ba58e5d27af6e5dee6618c7), [`4022306`](https://github.com/thomasfosterau/effect-ext/commit/4022306edd42692fc786874583a587888eeb5a57), [`e303198`](https://github.com/thomasfosterau/effect-ext/commit/e30319881e54c08e35d5f5638e661755e6a2af62), [`162c2a0`](https://github.com/thomasfosterau/effect-ext/commit/162c2a006a65120158c035ee84585b1e927a98b5), [`3687518`](https://github.com/thomasfosterau/effect-ext/commit/3687518576d51163d3e7782f7add14021d8537c9), [`e5fc08b`](https://github.com/thomasfosterau/effect-ext/commit/e5fc08b4f6d434b709fd38c19f7d23ba9dc3b480), [`3f50577`](https://github.com/thomasfosterau/effect-ext/commit/3f50577e8506dbf349daab6a6e90cb9c2eb0fa0d), [`4e7ed3a`](https://github.com/thomasfosterau/effect-ext/commit/4e7ed3a64749565dabf242d8e3af713c834735e1), [`db8ccbc`](https://github.com/thomasfosterau/effect-ext/commit/db8ccbc99d07dab213c1a461bd16274007be155a), [`6e1e028`](https://github.com/thomasfosterau/effect-ext/commit/6e1e02841da4ac0567d67de434d097a8d85b1e4a)]:
  - @thomasfosterau/effect-ai-cohere@0.15.0
  - @thomasfosterau/effect-ext@0.15.0

## 0.14.1

### Patch Changes

- Updated dependencies [[`3cbce35`](https://github.com/thomasfosterau/effect-ext/commit/3cbce356ae22532dab197b9ff1f9fb3875e25915), [`080b3ec`](https://github.com/thomasfosterau/effect-ext/commit/080b3ec5dd242631e0b3a90f07d5927f00c0eb97)]:
  - @thomasfosterau/effect-ext@0.14.1
  - @thomasfosterau/effect-ai-cohere@0.14.1

## 0.14.0

### Patch Changes

- Updated dependencies [[`a4edee2`](https://github.com/thomasfosterau/effect-ext/commit/a4edee20dc7c47add1a0c4410195d8526309e46a)]:
  - @thomasfosterau/effect-ext@0.14.0
  - @thomasfosterau/effect-ai-cohere@0.14.0

## 0.13.0

### Minor Changes

- [#416](https://github.com/thomasfosterau/effect-ext/pull/416) [`7271a73`](https://github.com/thomasfosterau/effect-ext/commit/7271a73312e17b38c264e1417945f024a3d12d76) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** align the gateway constructors with the provider packages' `make` / `layer` / `layerConfig` conventions. Binding constructors take `{ binding }`, explicit public-HTTPS layers are named `…LayerUrl` and take `{ gateway }`, and `…LayerUrlConfig` accepts a caller-supplied `Config` for `gateway` (defaulting to `Url.gatewayUrlConfig`). Embedding, reranking and moderation now have layers as well as effect constructors. Workers AI also accepts configurable `apiToken` and `apiUrl` values.
  
  Every HTTP-backed constructor now requires an `HttpClient` from its caller; none provides `FetchHttpClient` internally. Provide `FetchHttpClient.layer` or a middleware/test client externally. Moderation's raw Worker `AI.run()` binding transport remains HTTP-client-free.
  
  Migration (the old URL export names are removed):
  
  | Before | After |
  | --- | --- |
  | `Anthropic.languageModelLayer(binding, options)` | `Anthropic.languageModelLayer({ binding, ...options })`, with `HttpClient` provided |
  | `Anthropic.languageModelLayerFromUrl(options)` | `Anthropic.languageModelLayerUrlConfig(options)` for the default `CF_*` names, or `languageModelLayerUrl({ ...options, gateway })` for an explicit value; provide `HttpClient` |
  | `Cohere.makeEmbeddingModel(binding, options)` | `Cohere.makeEmbeddingModel({ binding, ...options })` or `Cohere.embeddingLayer({ binding, ...options })`, with `HttpClient` provided |
  | `Cohere.makeEmbeddingModelFromUrl(options)` | Provide `Cohere.embeddingLayerUrlConfig(options)` or `embeddingLayerUrl({ ...options, gateway })`, with `HttpClient` provided |
  | `Cohere.makeReranker(binding)` | `Cohere.makeReranker({ binding })` or `Cohere.rerankerLayer({ binding })`, with `HttpClient` provided |
  | `Cohere.makeRerankerFromUrl` (an effect value) | Provide `Cohere.rerankerLayerUrlConfig()` or `rerankerLayerUrl({ gateway })`, with `HttpClient` provided |
  | `OpenAiModeration.makeModel(binding, options)` | `OpenAiModeration.makeModel({ binding, ...options })` or `modelLayer({ binding, ...options })`; the raw binding transport needs no `HttpClient` |
  | `OpenAiModeration.makeModelFromUrl(options)` | Provide `OpenAiModeration.modelLayerUrlConfig(options)` or `modelLayerUrl({ ...options, gateway })`, with `HttpClient` provided |
  | `WorkersAi.cloudflareClientLayer(options)` | Same options, with `HttpClient` provided; `makeCloudflareClient(options)` is the effect form |
  | `WorkersAi.cloudflareClientLayerConfig` (a layer value) | `WorkersAi.cloudflareClientLayerConfig()`, with `HttpClient` provided; pass `gateway`, `apiToken` and `apiUrl` configs to replace the defaults |
  | `WorkersAi.decisionModelLayerConfig({ model })` | Same call, with `HttpClient` provided; use `decisionModelLayer({ ...clientOptions, model })` for explicit values or `makeDecisionModel` for the effect form |

### Patch Changes

- [#414](https://github.com/thomasfosterau/effect-ext/pull/414) [`454f280`](https://github.com/thomasfosterau/effect-ext/commit/454f2806ada6e238a117a6933c018a14a192d529) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Repoint the Cohere gateway route at `@thomasfosterau/effect-ai-cohere`'s client through its `apiUrl` override, matching how `Anthropic.ts` repoints `@effect/ai-anthropic`, instead of re-implementing Cohere's v2 `/embed` and `/rerank` wire format. Model pins, request bodies and response decoding now live only in `effect-ai-cohere`; the binding variants resolve the route URL with `gatewayUrl` and ride `FetchHttpClient`, as the Anthropic route does. Adds `@thomasfosterau/effect-ai-cohere` as a dependency.
- Updated dependencies [[`5cf1fd7`](https://github.com/thomasfosterau/effect-ext/commit/5cf1fd71669ac59b400e8ede16f759040c9adfa6), [`f5026d3`](https://github.com/thomasfosterau/effect-ext/commit/f5026d3c6fbdcf7e4bc725b802e3dea980dc70b9)]:
  - @thomasfosterau/effect-ext@0.13.0
  - @thomasfosterau/effect-ai-cohere@0.13.0

## 0.12.0

### Minor Changes

- [#402](https://github.com/thomasfosterau/effect-ext/pull/402) [`a9c1e5b`](https://github.com/thomasfosterau/effect-ext/commit/a9c1e5ba7a0b450ffc22403e54ca6a9d090ecc32) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The default Cohere models move to v5: `EMBEDDING_MODEL` is now `embed-v5.0-pro` (was `embed-v4.0`) and `RERANK_MODEL` is now `rerank-v5.0-pro` (was `rerank-v3.5`), in both `effect-ai-cohere` and `effect-ai-cloudflare`'s `Cohere` module. Vectors from `embed-v5.0` are not comparable with `embed-v4.0` ones: pass `model: "embed-v4.0"` to keep an existing index, or re-embed it. The pinned output dimension stays 1024.
  
  `CohereLanguageModel.Config` gains `documents` and `citationMode` (grounded generation: citations come back as `source` parts with the cited span under `metadata.cohere`), `thinking` (thinking content comes back as reasoning parts, streamed and not), `safetyMode` and `strictTools`. Structured output together with documents or tools now fails with an `InvalidUserInputError` before the request, since Cohere rejects it. `CohereEmbeddingModel.embedQuantized` returns `int8` / `uint8` / `binary` / `ubinary` embeddings as typed arrays.

- [#401](https://github.com/thomasfosterau/effect-ext/pull/401) [`f763b45`](https://github.com/thomasfosterau/effect-ext/commit/f763b45d41ec1df1d7fda70e6d5cabc6d8c20100) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The Effect line moves in lockstep: every `@effect/*` peer (`@effect/ai-anthropic`, `@effect/ai-cloudflare`, `@effect/platform-browser`, `@effect/platform-node`) now needs `^4.2.0`, the floor `effect` already had. Install the `@effect/*` packages at the same release as `effect`.

### Patch Changes

- Updated dependencies [[`3d2eb9c`](https://github.com/thomasfosterau/effect-ext/commit/3d2eb9ce90a0c1d4693f3b6ade7b293803e19413), [`7cc3d2a`](https://github.com/thomasfosterau/effect-ext/commit/7cc3d2a564fc4c482622061a4812330bc8d23473), [`b48f068`](https://github.com/thomasfosterau/effect-ext/commit/b48f068a1ff17ffe3e60c9e2db377046b339ff2f), [`60903d6`](https://github.com/thomasfosterau/effect-ext/commit/60903d64046c34636857adbe091fd43e44cdbf6c), [`c202dec`](https://github.com/thomasfosterau/effect-ext/commit/c202dec468eb616fc486ac5520969babf61231d8), [`f763b45`](https://github.com/thomasfosterau/effect-ext/commit/f763b45d41ec1df1d7fda70e6d5cabc6d8c20100), [`3e6fa6d`](https://github.com/thomasfosterau/effect-ext/commit/3e6fa6ddb76c7817f3e614786c53fb55cd489b18), [`4424fb9`](https://github.com/thomasfosterau/effect-ext/commit/4424fb99cd307d69b145f401309f6200b73b4f1c), [`12384bf`](https://github.com/thomasfosterau/effect-ext/commit/12384bf1bc7a920ac3591827bef6bcd0f9543444), [`a1cb9b4`](https://github.com/thomasfosterau/effect-ext/commit/a1cb9b4b4a1bc109c052b6ac406c955282ee8f4d), [`dc17224`](https://github.com/thomasfosterau/effect-ext/commit/dc172244d84b9ffc76e4053e477ca76db2f85cd4), [`5bbe3f2`](https://github.com/thomasfosterau/effect-ext/commit/5bbe3f20c6ff63016afc37f2ee492879f5a32b78), [`3b0e062`](https://github.com/thomasfosterau/effect-ext/commit/3b0e0627ebaaa1305cda6a7eeb8198c6e5579387)]:
  - @thomasfosterau/effect-ext@0.12.0

## 0.11.0

### Minor Changes

- [#384](https://github.com/thomasfosterau/effect-ext/pull/384) [`f35c4d9`](https://github.com/thomasfosterau/effect-ext/commit/f35c4d9697a8898d05c00ea3a5c4afa7c7cbb137) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** the AI model tags now report fields a provider may not supply as `T | undefined`, as `effect/ai`'s own `EmbeddingModel` does, instead of `Option<T>`. This covers `usage.inputTokens` (`RerankerModel`, `ClassifierModel`, `ImageModel`, `ModerationModel`), `usage.inputCharacters` (`SpeechModel`), `usage.durationSeconds` (`VoiceConversionModel`), and a moderation result's `flags` and a moderation response's `modelId`. Both the `ProviderResponse` contracts and the `Schema.Class` response models change. The encoded form is unchanged: an unreported value is still an omitted key.
  
  To migrate, read these fields as plain values: replace `Option.getOrUndefined(response.usage.inputTokens)` with `response.usage.inputTokens`, or wrap the field with `Option.fromUndefinedOr(...)` where you still want an `Option`. A provider built with `make` now returns `undefined` (or the number) in place of `Option.none()` (or `Option.some(n)`).

- [#386](https://github.com/thomasfosterau/effect-ext/pull/386) [`f66ec9b`](https://github.com/thomasfosterau/effect-ext/commit/f66ec9b5bddc73cc6d975176e09097e0ca69e379) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The Cohere and OpenAI moderation gateway routes now classify failures the way every other provider does, through effect-ext's `AiProvider` mapping. A dropped connection (a rejected binding `run()` or a transport failure over HTTPS) is a retryable `NetworkError` with reason `TransportError`, where it was a non-retryable `UnknownError`. An unreadable 2xx body is an `InvalidOutputError`, where it was an `UnknownError`. A non-2xx status carries `http` (status, body and redacted response headers) on its reason, and a schema mismatch keeps its structured issue (`InvalidOutputError.fromSchemaError`). Code that matched `UnknownError` from these routes should match `NetworkError` or `InvalidOutputError`.

### Patch Changes

- Updated dependencies [[`f8cdfb4`](https://github.com/thomasfosterau/effect-ext/commit/f8cdfb4532019feb832e68842379861eb97d0537), [`f35c4d9`](https://github.com/thomasfosterau/effect-ext/commit/f35c4d9697a8898d05c00ea3a5c4afa7c7cbb137), [`6342746`](https://github.com/thomasfosterau/effect-ext/commit/6342746b87dfd0ff7a3b5074a482773ae06c8882), [`af4059b`](https://github.com/thomasfosterau/effect-ext/commit/af4059befeea60c797645fefbabf4121519793bd), [`7acb694`](https://github.com/thomasfosterau/effect-ext/commit/7acb694e12bdede27250383e3611123de60cf8c9), [`7a22b8e`](https://github.com/thomasfosterau/effect-ext/commit/7a22b8e4b27dd4347ccc973b9554db0e16084dbd)]:
  - @thomasfosterau/effect-ext@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [[`84f360d`](https://github.com/thomasfosterau/effect-ext/commit/84f360d8dabe7fb7fb7bf35b877c55421918b2d3)]:
  - @thomasfosterau/effect-ext@0.10.0

## 0.9.0

### Patch Changes

- [#334](https://github.com/thomasfosterau/effect-ext/pull/334) [`5730ef4`](https://github.com/thomasfosterau/effect-ext/commit/5730ef472f1c2a29875619b569d344e9885e8e72) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The ElevenLabs `xi-api-key` header and the AI Gateway's `cf-aig-authorization` header are added to `Headers.CurrentRedactedNames` around each of the client's requests, so a request span that records headers (`HttpClient.TracerHeaderFilter`) shows them as `<redacted>` instead of the key. `ElevenLabsClient.apiKeyHeader` and `Url.cfAigAuthorizationHeaderName` name the headers, for an application to add at its root, and `Url.redactGatewayToken` applies the same redaction to a client of your own.
- Updated dependencies [[`5730ef4`](https://github.com/thomasfosterau/effect-ext/commit/5730ef472f1c2a29875619b569d344e9885e8e72)]:
  - @thomasfosterau/effect-ext@0.9.0

## 0.3.3

### Patch Changes

- Updated dependencies [[`7b64659`](https://github.com/thomasfosterau/effect-ext/commit/7b64659197145ab5754673b86fe6669279ee14f6)]:
  - @thomasfosterau/effect-ext@0.8.0

## 0.3.2

### Patch Changes

- Updated dependencies [[`f38568f`](https://github.com/thomasfosterau/effect-ext/commit/f38568f26f83e34258408709ba496bf0ff89041e)]:
  - @thomasfosterau/effect-ext@0.7.0

## 0.3.1

### Patch Changes

- Updated dependencies [[`7ee3ebd`](https://github.com/thomasfosterau/effect-ext/commit/7ee3ebd4f6e314186ebc8004a5a2f131386e428a), [`b493643`](https://github.com/thomasfosterau/effect-ext/commit/b4936432d68ffe557e8a95d549711a041e84c3dd), [`65eb9f8`](https://github.com/thomasfosterau/effect-ext/commit/65eb9f8aed0e8e12d7a5fc6e0203cae21fbe769e), [`cd0a0c9`](https://github.com/thomasfosterau/effect-ext/commit/cd0a0c9bbc35a09f9d5cf0ec7d9ad93212a8ce56), [`32b3f97`](https://github.com/thomasfosterau/effect-ext/commit/32b3f97f592c8ff82ea6eb9bc60db5ccd9ec4b86), [`67bdc78`](https://github.com/thomasfosterau/effect-ext/commit/67bdc781d53b708209034eb5441562a452a5d364)]:
  - @thomasfosterau/effect-ext@0.6.0

## 0.3.0

### Minor Changes

- [#235](https://github.com/thomasfosterau/effect-ext/pull/235) [`54a7adb`](https://github.com/thomasfosterau/effect-ext/commit/54a7adb4ca0b20e6f16b8271b43be5ae63cc5025) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The root now re-exports each module as a namespace, like every other package, and the names drop the module prefix the namespace makes redundant. Subpath imports keep their paths but take the new names.
  
  Migration:
  
  | Before | After (root) | After (subpath) |
  | --- | --- | --- |
  | `anthropicLanguageModelLayer`, `…FromUrl` | `Anthropic.languageModelLayer`, `…FromUrl` | `/Anthropic`: `languageModelLayer` |
  | `makeCohereEmbeddingModel`, `…FromUrl` | `Cohere.makeEmbeddingModel`, `…FromUrl` | `/Cohere`: `makeEmbeddingModel` |
  | `makeCohereReranker`, `…FromUrl` | `Cohere.makeReranker`, `…FromUrl` | `/Cohere`: `makeReranker` |
  | `COHERE_EMBEDDING_MODEL`, `COHERE_RERANK_MODEL`, `COHERE_EMBEDDING_DIMENSIONS` | `Cohere.EMBEDDING_MODEL`, `Cohere.RERANK_MODEL`, `Cohere.EMBEDDING_DIMENSIONS` | `/Cohere` |
  | `CohereEmbeddingOptions` | `Cohere.EmbeddingOptions` | `/Cohere` |
  | `makeOpenAiModerationModel`, `…FromUrl` | `OpenAiModeration.makeModel`, `…FromUrl` | `/OpenAiModeration`: `makeModel` |
  | `OPENAI_MODERATION_MODEL`, `OpenAiModerationOptions`, `OpenAiModerationCall` | `OpenAiModeration.MODEL`, `.Options`, `.Call` | `/OpenAiModeration` |
  | `gatewayRun`, `gatewayUrl`, `GatewayBinding`, … | `Binding.gatewayRun`, … | `/Binding` (unchanged) |
  | `gatewayUrlConfig`, `gatewayBaseUrl`, … | `Url.gatewayUrlConfig`, … | `/Url` (unchanged) |
  | `cloudflareClientLayer`, `CloudflareClient`, … | `WorkersAi.cloudflareClientLayer`, `WorkersAi.CloudflareClient`, … | `/WorkersAi` (unchanged) |

- [#254](https://github.com/thomasfosterau/effect-ext/pull/254) [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Require Effect 4.2: every package's `effect` peer is now `^4.2.0`. The `effect-evals` CLI builds on 4.2's `PathFilter`-based `FileSystem.glob`, and the cookie-store test double reads 4.2's array-valued `Cookies.cookies`.

### Patch Changes

- [#251](https://github.com/thomasfosterau/effect-ext/pull/251) [`736a1a6`](https://github.com/thomasfosterau/effect-ext/commit/736a1a6e91038a812752adc812e87f209de8a3c8) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Drop the optional `@cloudflare/workers-types` peer. The published declarations name nothing from it, so it was never needed; a Worker's `env.AI` from workers-types 4.20250312.0 or later is still assignable to `WorkersAiBinding`.
- Updated dependencies [[`fc5d945`](https://github.com/thomasfosterau/effect-ext/commit/fc5d945237f10a0716c48b7b6a97bb555084e404), [`397a00e`](https://github.com/thomasfosterau/effect-ext/commit/397a00e6c4ece2d8ff30dfc0edb2449ebc76ebcd), [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`38a568d`](https://github.com/thomasfosterau/effect-ext/commit/38a568debd5c5388d22a6f2b154e08d2a8d9e9fe), [`c874466`](https://github.com/thomasfosterau/effect-ext/commit/c874466831d09a9a00fbe8a41b006ebc8b2dd723), [`6f3812e`](https://github.com/thomasfosterau/effect-ext/commit/6f3812e4832fda75a366d0d827fbf34fc4595489), [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`c990546`](https://github.com/thomasfosterau/effect-ext/commit/c9905461377966b77322fd36af58d4317d995c3f), [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300), [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300), [`f7ff718`](https://github.com/thomasfosterau/effect-ext/commit/f7ff718c15df6fbca782df5e482b83be5e1ba7e9), [`e16823f`](https://github.com/thomasfosterau/effect-ext/commit/e16823f3bd3df737d98180dfdaf0d9d7b4b41fce), [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`115b582`](https://github.com/thomasfosterau/effect-ext/commit/115b58281c8dd5722513e6aad7ff87147df57720), [`9298de4`](https://github.com/thomasfosterau/effect-ext/commit/9298de4afa4a67bd1df7a31118a71f6cf69c785b), [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`4092266`](https://github.com/thomasfosterau/effect-ext/commit/4092266f70bcd05ed613f823a9d02437e8ee3ae5)]:
  - @thomasfosterau/effect-ext@0.5.0

## 0.2.3

### Patch Changes

- Updated dependencies [[`c36ba2b`](https://github.com/thomasfosterau/effect-ext/commit/c36ba2b2eb3ff3163513af7fdb1a70f7246ab048), [`a0537be`](https://github.com/thomasfosterau/effect-ext/commit/a0537bebd53a8c2c742625f0b176c52a40737344), [`8f37e97`](https://github.com/thomasfosterau/effect-ext/commit/8f37e97a6f7f3b403ed8453b05208f7c9328cabc), [`402f2ef`](https://github.com/thomasfosterau/effect-ext/commit/402f2ef4fc539c5ed9ad8b78bdbc8db97767759e), [`2d4860f`](https://github.com/thomasfosterau/effect-ext/commit/2d4860fc8e1e2db9ba7ff47277134117a2168297)]:
  - @thomasfosterau/effect-ext@0.4.0

## 0.2.2

### Patch Changes

- [#143](https://github.com/thomasfosterau/effect-ext/pull/143) [`6f13842`](https://github.com/thomasfosterau/effect-ext/commit/6f13842554e778bf908a3af35c84cfdc7d0f7607) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Each module is also importable from its own subpath (`@thomasfosterau/effect-ai-mistral/MistralClient`, …). Doc comments no longer reference issues or history.
- Updated dependencies [[`6f13842`](https://github.com/thomasfosterau/effect-ext/commit/6f13842554e778bf908a3af35c84cfdc7d0f7607)]:
  - @thomasfosterau/effect-ext@0.3.2

## 0.2.1

### Patch Changes

- [#128](https://github.com/thomasfosterau/effect-ext/pull/128) [`4e5aa76`](https://github.com/thomasfosterau/effect-ext/commit/4e5aa76d88cd027c4849b37fe58b8f2e256375eb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Depend on `@thomasfosterau/effect-ext` with a caret range (`^0.3.0`) instead of the exact version. The workspace reference was `workspace:*`, which publishes as an exact pin: every release of these providers pinned exactly the effect-ext of its release day, so an app that also installed another effect-ext consumer (such as `@thomasfosterau/effect-jsonapi`, which depends on `^0.2.0`) got a second effect-ext copy. With `workspace:^` the published range lets the app's package manager dedupe within the effect-ext minor.
- Updated dependencies [[`e2a2866`](https://github.com/thomasfosterau/effect-ext/commit/e2a2866cc209a814b35198f5186da3ac7c7a7c24)]:
  - @thomasfosterau/effect-ext@0.3.1

## 0.2.0

### Minor Changes

- [#123](https://github.com/thomasfosterau/effect-ext/pull/123) [`93a05ba`](https://github.com/thomasfosterau/effect-ext/commit/93a05ba9ec262d894b06e8e99264d7635edc9e15) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Absence is spelled the way the rest of the workspace spells it ([#17](https://github.com/thomasfosterau/effect-ext/issues/17)). Breaking on 0.x.
  
  - `WorkersAi` and `OpenAiModeration` option members (`apiUrl`, `transformClient`, `apiKey`, `model`, `onCall`): `x?: T | undefined` is now `x?: T`.
  - `OpenAiModerationCall` (`GatewayCall`, what `onCall` observes): `status: number | undefined` is now `Option.Option<number>` and `error: AiError | undefined` is now `Option.Option<AiError>`.

### Patch Changes

- [#100](https://github.com/thomasfosterau/effect-ext/pull/100) [`d3a6bac`](https://github.com/thomasfosterau/effect-ext/commit/d3a6bac4bc36d7f895b605efcaaf1da1487fc92e) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The AI abstractions and the evals toolkit now spell absence the way the rest of the package does ([#17](https://github.com/thomasfosterau/effect-ext/issues/17)): an optional setting in an options object is `x?: T`, and a value that may be absent in a result is an `Option`. This is breaking on 0.x.
  
  **Options objects: `x?: T | undefined` is now `x?: T`.** A caller holding `undefined` omits the key (or spreads, or uses `Struct.pick`). Affected: `RerankOptions` / `RerankerModel.ProviderOptions` (`topN`), `ClassifyOptions` / `ClassifierModel.ProviderOptions` (`labels`, `multiLabel`, `examples`; `ProviderOptions.multiLabel` stays a required `boolean`), `SpeechOptions`, `ImageOptions`, `TranscriptionOptions`, `VoiceConversionOptions` and each `ProviderOptions` (`voice`, `format`, `sampleRate`, `size`, `count`, `mediaType`, `language`), the evals' `RetrievalGolden.name`, `RetrievalSuite.metrics`, `Ranking.MetricsAtKOptions` (`metrics`, `thresholds`), `Cache.CacheKeyInput.judgeModelId`, `GEvalTemplateParams` and `GEval.judge`'s params (`criteria`, `evaluationSteps`, `rubric`). A `ProviderOptions` now has a key only when the caller supplied it, so a provider that destructures is unaffected.
  
  **Results and provider responses: `T | undefined` is now `Option.Option<T>`, required.**
  
  - `*Usage.inputTokens` (Reranker, Classifier, Image, Moderation), `SpeechUsage.inputCharacters`, `TranscriptionUsage.durationSeconds` and `VoiceConversionUsage.durationSeconds` are `Option<number>`; in a `Schema.Class` model the encoded form is an omitted key (`Schema.OptionFromOptionalKey`), not `undefined`.
  - `TranscriptionResponse.segments` and `.language` are `Option`. `ModerationResult.flags` and `ModerationResponse.modelId` are `Option` (were `Schema.optional`).
  - Every `ProviderResponse` mirrors this: `usage.*` is an `Option`, `TranscriptionModel`'s `segments` / `language` and `ModerationModel`'s `flags` / `modelId` are required `Option`s. A provider that built `{ usage: { inputTokens: n } }` now builds `{ usage: { inputTokens: Option.fromUndefinedOr(n) } }`.
  - Evals: `Result.MetricAggregate.summary` is `Option<Summary>` and `Result.formatSpread` takes an `Option<Summary>`; `ExtractThenClassify.Verdict.reason` is `Option<string>`. The JSON reports are unchanged (`summary` is still the object or `null`; verdicts in `Score.metadata` still omit `reason` when there is none): use the new `Result.summaryReplacer` when stringifying a `SuiteResult` yourself, and `ExtractThenClassify.verdictMetadata` for the metadata form.
  - `GEvalCase`, `GEvalConversationalCase` (now a type alias) and `RagCase` are `Pick`s of the `Golden` / `EvalCase` decoded types instead of hand-written `?: T | undefined` members, so they still accept a decoded case.
  
  The provider packages' published code changed only to build the new `ProviderResponse` shapes; their own APIs are unchanged.
  
  `evals/Cache.hashKey` now canonicalises a golden to `Schema.Json` before hashing. The JSON it hashes is the same as before for every value `JSON.stringify` could already encode, so existing cache keys keep their digests (a pinned-digest test checks this). One key changes: a golden holding a `bigint` used to make `hashKey` die, because `JSON.stringify` throws on one; it is now keyed as `{ "__bigint": "<digits>" }`.

- [#108](https://github.com/thomasfosterau/effect-ext/pull/108) [`06f7c84`](https://github.com/thomasfosterau/effect-ext/commit/06f7c848c95dd299eb47b56c35849af585923270) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Move the details from the README into the exported doc comments.
- Updated dependencies [[`9210f78`](https://github.com/thomasfosterau/effect-ext/commit/9210f7825de4a0582f0404313e54b64c5a0da5f2), [`68c6983`](https://github.com/thomasfosterau/effect-ext/commit/68c69831c24ebc74bbba2416b790a9e4a51f300e), [`1ed5c76`](https://github.com/thomasfosterau/effect-ext/commit/1ed5c768a53bb715343af16763f18784e9d74371), [`c6daa75`](https://github.com/thomasfosterau/effect-ext/commit/c6daa75a9e3f7cb315ad0888ccccd6fa150d6f8f), [`00d27f5`](https://github.com/thomasfosterau/effect-ext/commit/00d27f5950e5189fe5127d2a02931d4fc5c5ec89), [`0aae924`](https://github.com/thomasfosterau/effect-ext/commit/0aae924ff2e1fce4845e95088adbdbe42a81ebe1), [`5e4c9f2`](https://github.com/thomasfosterau/effect-ext/commit/5e4c9f275cea1fd5c2e83b44070a859a5f916f1e), [`d3a6bac`](https://github.com/thomasfosterau/effect-ext/commit/d3a6bac4bc36d7f895b605efcaaf1da1487fc92e), [`87e9258`](https://github.com/thomasfosterau/effect-ext/commit/87e92588099c642f9d7805b2923dcec9b7330c96), [`0f60093`](https://github.com/thomasfosterau/effect-ext/commit/0f6009334aa10e7d3160cf052001eec4cc2468b9), [`3950735`](https://github.com/thomasfosterau/effect-ext/commit/395073596084c6e90cb6087e00ed904b41b5846d), [`37af9fd`](https://github.com/thomasfosterau/effect-ext/commit/37af9fd34cf88d38995af7f81846dadc8c32a0a1), [`a6de9db`](https://github.com/thomasfosterau/effect-ext/commit/a6de9dba3de047e0c817866625177ed6bf502349), [`d8677d2`](https://github.com/thomasfosterau/effect-ext/commit/d8677d274de3ea8902e6a6701a971bbc2f2b2761), [`c88e834`](https://github.com/thomasfosterau/effect-ext/commit/c88e834ae130b24fab8f22b5af4fce65b7b21385), [`55fc0bd`](https://github.com/thomasfosterau/effect-ext/commit/55fc0bdce98da68d7f89f570cba870175a97e7bf)]:
  - @thomasfosterau/effect-ext@0.3.0

## 0.1.1

### Patch Changes

- [#81](https://github.com/thomasfosterau/effect-ext/pull/81) [`ff06937`](https://github.com/thomasfosterau/effect-ext/commit/ff06937db249eda44fe49be614d219be428a4469) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Internal lint clean-up of the AI providers and the evals toolkit ([#24](https://github.com/thomasfosterau/effect-ext/issues/24)). Behaviour is unchanged. Some emitted declarations now omit type arguments equal to their defaults (`Redacted.Redacted` for `Redacted.Redacted<string>`, `Schedule.Schedule<unknown>` for `Schedule.Schedule<unknown, unknown>`); they denote the same types.

- [#77](https://github.com/thomasfosterau/effect-ext/pull/77) [`5ed07b2`](https://github.com/thomasfosterau/effect-ext/commit/5ed07b280c68a39f4722a5994a9e8d15f5093238) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The published tarball now includes `CHANGELOG.md`, so the release notes can be read from `node_modules` ([#72](https://github.com/thomasfosterau/effect-ext/issues/72)).
- Updated dependencies [[`ff06937`](https://github.com/thomasfosterau/effect-ext/commit/ff06937db249eda44fe49be614d219be428a4469), [`5b8cbd8`](https://github.com/thomasfosterau/effect-ext/commit/5b8cbd8eadcb6de5202890f1e0f4dc254a23fee9), [`6354c4b`](https://github.com/thomasfosterau/effect-ext/commit/6354c4bd06786e7d1dba236d47f7e4b196563e09), [`16c15fd`](https://github.com/thomasfosterau/effect-ext/commit/16c15fd2a93c9c0ed1d294d3a781354666f37f5d), [`2c387ee`](https://github.com/thomasfosterau/effect-ext/commit/2c387ee9c878a9b8debb3c47cfba72b32e1b53ec), [`dd58f51`](https://github.com/thomasfosterau/effect-ext/commit/dd58f515b3a572c5e81fa5fda62c5672dbdf7b88), [`5ed07b2`](https://github.com/thomasfosterau/effect-ext/commit/5ed07b280c68a39f4722a5994a9e8d15f5093238), [`38f447e`](https://github.com/thomasfosterau/effect-ext/commit/38f447e6331bf995b8029e62e1cf5b407e382e6c)]:
  - @thomasfosterau/effect-ext@0.2.0

## 0.1.0

### Minor Changes

- [#58](https://github.com/thomasfosterau/effect-ext/pull/58) [`809014c`](https://github.com/thomasfosterau/effect-ext/commit/809014c324bbeb8e6f9ce02a5b1cb33c4f305ca5) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - First release under this name: `@thomasfosterau/effect-ai-gateway` (published to 0.5.1, now deprecated) is renamed `@thomasfosterau/effect-ai-cloudflare` and extends the official `@effect/ai-cloudflare`. Every export of the gateway package keeps its name and behaviour, so moving is an import change. Changes since effect-ai-gateway 0.5.1, besides those listed with this release:
  
  - **Workers AI decision models, from the same package.** The new `WorkersAi` module re-exports `@effect/ai-cloudflare`'s `CloudflareClient`, `CloudflareDecisionModel` (Clef and Clef-flash for `effect/ai`'s `DecisionModel`) and `CloudflareSchema` unchanged, and wires that client to the AI Gateway the other routes use: `cloudflareClientLayer({ gateway, apiToken, apiUrl?, transformClient? })` sets its account id and `gatewayId` from a `GatewayUrlConfig` and sends the gateway's `cf-aig-authorization` token; `cloudflareClientLayerConfig` reads `CF_ACCOUNT_ID`, `CF_AIG_GATEWAY_ID`, `CF_AIG_TOKEN` and `CF_API_TOKEN` (the Cloudflare API token Workers AI REST authenticates with); `decisionModelLayerConfig({ model })` is the decision model over it.
  - **Breaking: new required peer and a higher `effect` floor.** `@effect/ai-cloudflare` is a peer (`^4.0.6`, the first release whose `CloudflareClient` routes through an AI Gateway), and the `effect` peer rises from `^4.0.0` to `^4.0.6`, which that release requires. `@effect/ai-anthropic` stays `^4.0.0`.
  - The package lives in [`thomasfosterau/effect-ext`](https://github.com/thomasfosterau/effect-ext); its `repository`, `homepage` and `bugs` fields point there.

- [#25](https://github.com/thomasfosterau/effect-ext/pull/25) [`db7a951`](https://github.com/thomasfosterau/effect-ext/commit/db7a951bd82f57ebfb89657579d047754cba357d) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The OpenAI moderation provider follows `ModerationModel`'s multimodal inputs and richer results (effect-ai-ext#143; the abstraction is now `@thomasfosterau/effect-ext/ModerationModel`).
  
  - **Per-category flags.** Each `ModerationResult.flags` is filled from OpenAI's `categories` (nulls dropped).
  - **Resolved model id.** `ModerationResponse.modelId` is OpenAI's dated snapshot.
  - **Call ledger.** `OpenAiModerationOptions.onCall` observes each HTTP call's `status`, `durationMillis` and `error` (`OpenAiModerationCall`), on success and failure, on both transports.
  - Image file parts are sent as `image_url` parts, one request per multimodal input; a non-image file part fails with `AiError.InvalidUserInputError` before any request.

- [#57](https://github.com/thomasfosterau/effect-ext/pull/57) [`a09d3ca`](https://github.com/thomasfosterau/effect-ext/commit/a09d3ca1a5713af5a9f363b25ae4c7900c95e3a3) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** the package now depends on `@thomasfosterau/effect-ext` instead of `@thomasfosterau/effect-ai-ext`, which merged into it. The abstractions it implements (`RerankerModel`, `ClassifierModel`, `SpeechModel`, `TranscriptionModel`, `VoiceConversionModel`, `ModerationModel`) are now `@thomasfosterau/effect-ext/<Module>`, with `Context` keys to match, so a consumer moves its own imports of them to `@thomasfosterau/effect-ext` in the same upgrade: a layer this version builds does not provide a tag imported from `@thomasfosterau/effect-ai-ext`.

### Patch Changes

- `OpenAiModeration` accepts an image file part whose `data` is in the tagged JSON form that encoding a prompt produces (`{ _tag: "Uint8Array", base64 }` or `{ _tag: "URL", href }`), which `Prompt.FilePartEncoded` admits from `effect` 4.0.6. The first is sent as a `data:` URI and the second as its URL.
- Updated dependencies [[`b888bd8`](https://github.com/thomasfosterau/effect-ext/commit/b888bd8816a3df41e082bac718d3996ee695ac09), [`9540034`](https://github.com/thomasfosterau/effect-ext/commit/95400348770d569e29ca71fb7625e837c2f1c7d7), [`854263d`](https://github.com/thomasfosterau/effect-ext/commit/854263dff04b6e88c57afea0a688abd61b9cf577), [`5d6b485`](https://github.com/thomasfosterau/effect-ext/commit/5d6b485562ca9b301bc88ecc54070deae711a1ac), [`36b09d0`](https://github.com/thomasfosterau/effect-ext/commit/36b09d0dda98d5f4c747205f2c9b2a63f77fb96e)]:
  - @thomasfosterau/effect-ext@0.1.0

## 0.5.1

### Patch Changes

- 83e7751: Doc comments on `GatewayBinding.gatewayId`, `GatewayUrlConfig.gatewayId` and the `Binding`, `Anthropic` and `Cohere` module headers no longer name an application's own bindings package or gateway.
- Updated dependencies [8380ae3]
  - @thomasfosterau/effect-ai-ext@0.5.1

## 0.5.0

### Minor Changes

- 132f796: **Breaking:** two changes ship together, so consumers upgrade once.
  
  - **The deprecated `RerankerModel` re-export is removed.** The gateway no longer exports `RerankerModel`, `RerankerUsage`, `RerankedDocument`, `RerankResponse` or `make`, nor the types `RerankOptions`, `ProviderOptions`, `ProviderResponse` and `Service`; each was tagged `@deprecated` in 0.4.x. Import them from `@thomasfosterau/effect-ai-ext/RerankerModel` instead, which exports the same values. `makeCohereReranker` and `makeCohereRerankerFromUrl` are unchanged and still return that module's `Service`.
  - **The optional `@cloudflare/workers-types` peer floor is now `>=4.20250312.0`** (was `>=4`). A Worker's `env.AI` from an older workers-types release is no longer assignable to `GatewayBinding.ai`, because its `AiGateway` lacks `getUrl()`: upgrade `@cloudflare/workers-types` to `4.20250312.0` or later. The gateway's published types no longer reference that package at all (see the `WorkersAiBinding` patch note), so a project that doesn't install it is unaffected.
  
  Also fixes the bundled declarations of `makeCohereReranker` and `makeCohereRerankerFromUrl`: `Cohere.ts` now imports `@thomasfosterau/effect-ai-ext/RerankerModel` directly instead of through the gateway's internal re-export module (deleted), so `dist/index.d.ts` types their result as that module's `Service` again rather than through a `RerankerModel_d_exports` namespace the `vp pack` declaration bundle never declared.
- 52cae13: **Breaking:** the OpenAI moderation models (`makeOpenAiModerationModel`, `makeOpenAiModerationModelFromUrl`) report the provider's `flagged` verdict as `isFlagged`, following `@thomasfosterau/effect-ai-ext`'s `ModerationModel` rename (#98). The wire field is still OpenAI's `flagged`; it is renamed where the response is decoded. Read `result.isFlagged` instead of `result.flagged`.

### Patch Changes

- 8816de6: `cfAigAuthorizationHeader` now declares its return type as the exact header it builds, the new exported `CfAigAuthorizationHeader` type (`{ readonly "cf-aig-authorization": string }`), instead of `Record<string, string>` (#98). The value is unchanged, and the new type is still assignable wherever a `Record<string, string>` is expected.
- 1ad16db: The published declarations no longer name `@cloudflare/workers-types`' ambient `Ai`, `AIGatewayProviders` and `AIGatewayUniversalRequest` globals, which a consumer that type-checks with `skipLibCheck: false` and doesn't install that optional peer saw as TS2304 (#113). The gateway now types them itself, with new exports:
  
  - `WorkersAiBinding` (`gateway(id)` → `WorkersAiGateway`, the `getUrl` / `run` slice the gateway calls) is the type of `GatewayBinding.ai`. A Worker's `env.AI`, typed `Ai` by `@cloudflare/workers-types` `4.20250312.0` or later (the new peer floor, see the breaking note), is assignable to it, so binding callers pass it unchanged.
  - `GatewayProvider` (the known provider slugs, autocompleted, or any string) types the `provider` parameter of `gatewayUrl` and `gatewayBaseUrl`.
  - `GatewayUniversalRequest` types `gatewayRun`'s request, and `GatewayRunOptions` the options it passes to `run()`.
  
  `@cloudflare/workers-types` stays an optional peer, needed only for your own Worker's typing; its floor rises to `>=4.20250312.0` (see the breaking note).
- 99c8d7d: Replace the dead `docs/decisions/effect-ai-gateway.md` citations in the `Anthropic` and `Cohere` module docs with the website issues that record the decisions (website#847, website#472).
- a651e14: Model-id and provider-id parameters are spelled `Model | (string & Record<never, never>)` instead of `Model | (string & {})` (#98). The accepted values are unchanged: any string is still accepted, and the known ids still autocomplete. In `effect-ai-cohere`, the embedding and reranker `model` options, which have no list of known ids, are now plain `string`.
- 79921eb: Build with `vp pack` (tsdown) instead of tsup. Every entry point and subpath keeps the same file name and the same runtime and type exports; only the internal chunk files under `dist/` are named differently, and the bundled declarations name types by their own names instead of minified aliases. The published `src/` is reformatted by Oxfmt with no code change.
- Updated dependencies [52cae13]
- Updated dependencies [132f796]
- Updated dependencies [79921eb]
  - @thomasfosterau/effect-ai-ext@0.5.0

## 0.4.1

### Patch Changes

- f900012: Tested against effect 4.0.0 (with @effect/ai-anthropic and @effect/platform-node 4.0.0); peer floor unchanged.
- Updated dependencies [f900012]
  - @thomasfosterau/effect-ai-ext@0.4.2

## 0.4.0

### Minor Changes

- 601c2c2: **Breaking:** `gatewayUrlConfig` (and every `make…FromUrl` / `…LayerFromUrl` that reads it) no longer defaults `CF_AIG_GATEWAY_ID` to `"website"`. The variable is now required: a missing or empty value fails layer construction with a typed `Config.ConfigError`, like `CF_ACCOUNT_ID` and `CF_AIG_TOKEN`. Consumers that relied on the default must now set `CF_AIG_GATEWAY_ID` explicitly before upgrading.

### Patch Changes

- 15080ed: Documentation only. Doc comments now open with their summary (module headers no longer start with `@module` or `@copyright`, so editor hovers show it), the misleading `@since 4.0.0` tags are gone (no 4.0.0 of these packages exists), and comments that cite another repository's issues and decision records say so (`website#NNN`). The `effect-ai-gateway` README examples compile and its barrel has a summary; the `effect-evals` README gains an Install section and the modules its table omitted.
- Updated dependencies [15080ed]
  - @thomasfosterau/effect-ai-ext@0.4.1

## 0.3.0

### Minor Changes

- 3a3db62: **Breaking:** require `effect@>=4.0.0-rc.118` (and `@effect/ai-anthropic` / `@effect/platform-node` `>=4.0.0-rc.118` where peered). Effect rc.118 moved every `effect/unstable/*` module to `effect/*` (for example `effect/unstable/ai/LanguageModel` is now `effect/ai/LanguageModel`), so published builds now import the new paths and no longer resolve against earlier rcs. Upgrade `effect` and its `@effect/*` companions together. Cohere and Mistral encode image data URIs with `effect/encoding/Base64` (the `effect/Encoding` module was split in rc.118).

### Patch Changes

- Updated dependencies [3a3db62]
  - @thomasfosterau/effect-ai-ext@0.4.0

## 0.2.0

### Minor Changes

- 1091f13: **Breaking:** the `effect` and `@effect/ai-anthropic` peer dependencies move from the exact `4.0.0-beta.99` pin to the open floor `>=4.0.0-rc.113` (issue #32, the shared Effect-floor policy). You need `effect@4.0.0-rc.113` or later; any later rc is accepted. The package is built and tested on `4.0.0-rc.115`, and its type-check and unit suite also pass on rc.113, rc.114 and rc.117. rc.112 and every beta are no longer supported. This is a minor bump because the package is pre-1.0.
  
  - **Fixes the load-time crash on current Effect.** `gatewayUrlConfig` now reads its variables with `Config.String` / `Config.Redacted`. Effect rc.113 renamed these from `Config.string` / `Config.redacted`, so on rc.113 or later, 0.1.x failed as soon as it was imported with `TypeError: Config.string is not a function`.
  - `makeCohereEmbeddingModel` and `makeCohereEmbeddingModelFromUrl` are now typed as `EmbeddingModel.EmbeddingModel`, because rc.113 removed upstream's `EmbeddingModel.Service` alias. The runtime values are unchanged.
  - **Fixes the missing `RerankerModel` runtime exports.** In 0.1.x the bundled `dist/index.js` folded the `RerankerModel` deprecation re-export into an internal object, so `make`, `RerankerModel`, `RerankResponse`, `RerankedDocument` and `RerankerUsage` were in the types but not real ESM exports: `import { make } from "@thomasfosterau/effect-ai-gateway"` threw `SyntaxError: … does not provide an export named 'make'` under Node. They are now re-exported directly from `@thomasfosterau/effect-ai-ext/RerankerModel`. Importing from `@thomasfosterau/effect-ai-ext/RerankerModel` directly remains the recommended path.
- 7336d54: Two new providers, both built on the gateway's universal endpoint:
  
  - **`makeCohereRerankerFromUrl`** — the binding-free sibling of `makeCohereReranker`: a `RerankerModel` backed by Cohere `rerank-v3.5` over the gateway's public HTTPS endpoint (config-resolved `CF_ACCOUNT_ID` / `CF_AIG_GATEWAY_ID` / `CF_AIG_TOKEN`, read once at construction), for a plain Node process, a CLI or CI with no Worker `AI` binding. A plain Effect value (`yield* makeCohereRerankerFromUrl`), since it takes no options.
  - **`OpenAiModeration`** — `makeOpenAiModerationModel(binding, options?)` and `makeOpenAiModerationModelFromUrl(options?)`: a `ModerationModel` (`@thomasfosterau/effect-ai-ext`) backed by OpenAI `omni-moderation-latest`. BYOK by default; `options.apiKey` (a `Redacted`) sends the application's own key as the bearer token; `options.model` overrides the model. The response decode is lenient (unknown vendor fields never fail a valid response; `null` "not assessed" scores are dropped rather than graded as zero) and every failure is an `AiError`.
  
  Internally the Cohere and OpenAI modules now share one request/decode pipeline (`internal/transport.ts`) for both the Worker-binding and HTTPS transports, and each Cohere endpoint builds its request body and maps its response once for both transports. No change to the existing Cohere or Anthropic surface.

### Patch Changes

- 774a352: Fix the `homepage` link in every package manifest: it pointed at a `tree/main/…` path on GitHub, but the repository's default branch is `trunk`, so the link npm shows for each package 404'd. No code changes.
- Updated dependencies [1091f13]
- Updated dependencies [774a352]
  - @thomasfosterau/effect-ai-ext@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [ef67371]
  - @thomasfosterau/effect-ai-ext@0.2.0
