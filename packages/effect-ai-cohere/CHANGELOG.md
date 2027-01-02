# @thomasfosterau/effect-ai-cohere

## 0.20.0

### Patch Changes

- Updated dependencies [[`df9fa53`](https://github.com/thomasfosterau/effect-ext/commit/df9fa53114f080a7d5c80da4f63227d902ab8dde), [`f15c6ae`](https://github.com/thomasfosterau/effect-ext/commit/f15c6aed747fc0e1bc36f873f76d3eca06fe5e78)]:
  - @thomasfosterau/effect-ext@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [[`9290869`](https://github.com/thomasfosterau/effect-ext/commit/92908695d408663dd12840663642924fd8609537)]:
  - @thomasfosterau/effect-ext@0.19.0

## 0.18.1

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-ext@0.18.1

## 0.18.0

### Minor Changes

- [#469](https://github.com/thomasfosterau/effect-ext/pull/469) [`df5fb7b`](https://github.com/thomasfosterau/effect-ext/commit/df5fb7b19661f3d8efc106c3faef49642ee8e3b2) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** media types are effect-ext's `Mime` `MediaType`, not `string`, following its document parsing, multimodal embedding, image and voice conversion models. Wrap a literal in `MediaType.make("application/pdf")`. ElevenLabs' `AudioResult.contentType` is an `Option<MediaType>`, and `None` for a header that is not a media type.

### Patch Changes

- [#467](https://github.com/thomasfosterau/effect-ext/pull/467) [`291cf2f`](https://github.com/thomasfosterau/effect-ext/commit/291cf2f324dde2c3a6f1399bb3b9e8e54b49f6bb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.

- [#473](https://github.com/thomasfosterau/effect-ext/pull/473) [`7a70a58`](https://github.com/thomasfosterau/effect-ext/commit/7a70a5849b8df8ad9cf9f4afe06c18a3f1eed602) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Bundlers now drop the parts of the library an app doesn't use. Importing one module from the root entry kept all of it, and all it reached. `dist/` has one file per module, and the calls each makes while loading are marked pure.
- Updated dependencies [[`4048f55`](https://github.com/thomasfosterau/effect-ext/commit/4048f55a0b712d00ecd1907f3e3d89b5b4cc082d), [`230bddf`](https://github.com/thomasfosterau/effect-ext/commit/230bddfb243fa0a9a2acc6a435c54dba47a188da), [`291cf2f`](https://github.com/thomasfosterau/effect-ext/commit/291cf2f324dde2c3a6f1399bb3b9e8e54b49f6bb), [`7a70a58`](https://github.com/thomasfosterau/effect-ext/commit/7a70a5849b8df8ad9cf9f4afe06c18a3f1eed602)]:
  - @thomasfosterau/effect-ext@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-ext@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [[`5ff84d8`](https://github.com/thomasfosterau/effect-ext/commit/5ff84d8e1de98a9d7d9d88060742663294d7a8fa)]:
  - @thomasfosterau/effect-ext@0.16.0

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

- [#437](https://github.com/thomasfosterau/effect-ext/pull/437) [`4e7ed3a`](https://github.com/thomasfosterau/effect-ext/commit/4e7ed3a64749565dabf242d8e3af713c834735e1) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `MultimodalEmbeddingModel`, for embedding text, images and video into one vector space.
  
  - `MultimodalEmbeddingModel.embed({ inputs, inputType })` gives one vector per input. An input is an array of parts made with `text`, `image` and `video`. A media type, file size, pixel count or URL the provider does not take fails with an `AiError` before any request.
  - `VoyageMultimodalEmbeddingModel` implements it over `/v1/multimodalembeddings`, and `VoyageClient` gains `createMultimodalEmbeddings`.
  - `CohereMultimodalEmbeddingModel` implements it over `/v2/embed`, for text and images.
  - `AiProvider.batchByWeight` splits items into batches within a provider's per-request limits.

### Patch Changes

- Updated dependencies [[`4022306`](https://github.com/thomasfosterau/effect-ext/commit/4022306edd42692fc786874583a587888eeb5a57), [`e303198`](https://github.com/thomasfosterau/effect-ext/commit/e30319881e54c08e35d5f5638e661755e6a2af62), [`162c2a0`](https://github.com/thomasfosterau/effect-ext/commit/162c2a006a65120158c035ee84585b1e927a98b5), [`3687518`](https://github.com/thomasfosterau/effect-ext/commit/3687518576d51163d3e7782f7add14021d8537c9), [`e5fc08b`](https://github.com/thomasfosterau/effect-ext/commit/e5fc08b4f6d434b709fd38c19f7d23ba9dc3b480), [`3f50577`](https://github.com/thomasfosterau/effect-ext/commit/3f50577e8506dbf349daab6a6e90cb9c2eb0fa0d), [`4e7ed3a`](https://github.com/thomasfosterau/effect-ext/commit/4e7ed3a64749565dabf242d8e3af713c834735e1), [`db8ccbc`](https://github.com/thomasfosterau/effect-ext/commit/db8ccbc99d07dab213c1a461bd16274007be155a), [`6e1e028`](https://github.com/thomasfosterau/effect-ext/commit/6e1e02841da4ac0567d67de434d097a8d85b1e4a)]:
  - @thomasfosterau/effect-ext@0.15.0

## 0.14.1

### Patch Changes

- Updated dependencies [[`3cbce35`](https://github.com/thomasfosterau/effect-ext/commit/3cbce356ae22532dab197b9ff1f9fb3875e25915), [`080b3ec`](https://github.com/thomasfosterau/effect-ext/commit/080b3ec5dd242631e0b3a90f07d5927f00c0eb97)]:
  - @thomasfosterau/effect-ext@0.14.1

## 0.14.0

### Patch Changes

- Updated dependencies [[`a4edee2`](https://github.com/thomasfosterau/effect-ext/commit/a4edee20dc7c47add1a0c4410195d8526309e46a)]:
  - @thomasfosterau/effect-ext@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [[`5cf1fd7`](https://github.com/thomasfosterau/effect-ext/commit/5cf1fd71669ac59b400e8ede16f759040c9adfa6), [`f5026d3`](https://github.com/thomasfosterau/effect-ext/commit/f5026d3c6fbdcf7e4bc725b802e3dea980dc70b9)]:
  - @thomasfosterau/effect-ext@0.13.0

## 0.12.0

### Minor Changes

- [#402](https://github.com/thomasfosterau/effect-ext/pull/402) [`a9c1e5b`](https://github.com/thomasfosterau/effect-ext/commit/a9c1e5ba7a0b450ffc22403e54ca6a9d090ecc32) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The default Cohere models move to v5: `EMBEDDING_MODEL` is now `embed-v5.0-pro` (was `embed-v4.0`) and `RERANK_MODEL` is now `rerank-v5.0-pro` (was `rerank-v3.5`), in both `effect-ai-cohere` and `effect-ai-cloudflare`'s `Cohere` module. Vectors from `embed-v5.0` are not comparable with `embed-v4.0` ones: pass `model: "embed-v4.0"` to keep an existing index, or re-embed it. The pinned output dimension stays 1024.
  
  `CohereLanguageModel.Config` gains `documents` and `citationMode` (grounded generation: citations come back as `source` parts with the cited span under `metadata.cohere`), `thinking` (thinking content comes back as reasoning parts, streamed and not), `safetyMode` and `strictTools`. Structured output together with documents or tools now fails with an `InvalidUserInputError` before the request, since Cohere rejects it. `CohereEmbeddingModel.embedQuantized` returns `int8` / `uint8` / `binary` / `ubinary` embeddings as typed arrays.

### Patch Changes

- [#393](https://github.com/thomasfosterau/effect-ext/pull/393) [`3d2eb9c`](https://github.com/thomasfosterau/effect-ext/commit/3d2eb9ce90a0c1d4693f3b6ade7b293803e19413) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Write OpenTelemetry GenAI attributes (`gen_ai.provider.name`, `gen_ai.operation.name`, request parameters, response id and finish reasons, token usage) on the provider spans. Mistral and Cohere annotate chat calls, including the final streaming chunk; Cohere and Voyage annotate embeddings and rerank; ElevenLabs annotates text-to-speech, speech-to-text and speech-to-speech. `AiProvider.annotateCurrentSpan` is the shared helper, and does nothing outside a span.

- [#398](https://github.com/thomasfosterau/effect-ext/pull/398) [`7cc3d2a`](https://github.com/thomasfosterau/effect-ext/commit/7cc3d2a564fc4c482622061a4812330bc8d23473) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Align the AI tags with `effect/ai` 4.2: every tag (`RerankerModel`, `ClassifierModel`, `ModerationModel`, `SpeechModel`, `ImageModel`, `VoiceConversionModel`) gains a `TypeId` brand with an `isX` guard, a module-level accessor per operation (`RerankerModel.rerank(...)`), `metadata` on its response, and a `gen_ai.operation.name` attribute on its span. `RerankerModel` documents may be `{ text, id? }`, and each result carries the caller's `id` back. `ClassifierModel.fromDecisionModel(labels)` backs a classifier with an `effect/ai` `DecisionModel`. Cohere's reranker returns its response id as `metadata.cohere.id`.
- Updated dependencies [[`3d2eb9c`](https://github.com/thomasfosterau/effect-ext/commit/3d2eb9ce90a0c1d4693f3b6ade7b293803e19413), [`7cc3d2a`](https://github.com/thomasfosterau/effect-ext/commit/7cc3d2a564fc4c482622061a4812330bc8d23473), [`b48f068`](https://github.com/thomasfosterau/effect-ext/commit/b48f068a1ff17ffe3e60c9e2db377046b339ff2f), [`60903d6`](https://github.com/thomasfosterau/effect-ext/commit/60903d64046c34636857adbe091fd43e44cdbf6c), [`c202dec`](https://github.com/thomasfosterau/effect-ext/commit/c202dec468eb616fc486ac5520969babf61231d8), [`f763b45`](https://github.com/thomasfosterau/effect-ext/commit/f763b45d41ec1df1d7fda70e6d5cabc6d8c20100), [`3e6fa6d`](https://github.com/thomasfosterau/effect-ext/commit/3e6fa6ddb76c7817f3e614786c53fb55cd489b18), [`4424fb9`](https://github.com/thomasfosterau/effect-ext/commit/4424fb99cd307d69b145f401309f6200b73b4f1c), [`12384bf`](https://github.com/thomasfosterau/effect-ext/commit/12384bf1bc7a920ac3591827bef6bcd0f9543444), [`a1cb9b4`](https://github.com/thomasfosterau/effect-ext/commit/a1cb9b4b4a1bc109c052b6ac406c955282ee8f4d), [`dc17224`](https://github.com/thomasfosterau/effect-ext/commit/dc172244d84b9ffc76e4053e477ca76db2f85cd4), [`5bbe3f2`](https://github.com/thomasfosterau/effect-ext/commit/5bbe3f20c6ff63016afc37f2ee492879f5a32b78), [`3b0e062`](https://github.com/thomasfosterau/effect-ext/commit/3b0e0627ebaaa1305cda6a7eeb8198c6e5579387)]:
  - @thomasfosterau/effect-ext@0.12.0

## 0.11.0

### Minor Changes

- [#384](https://github.com/thomasfosterau/effect-ext/pull/384) [`f35c4d9`](https://github.com/thomasfosterau/effect-ext/commit/f35c4d9697a8898d05c00ea3a5c4afa7c7cbb137) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** the AI model tags now report fields a provider may not supply as `T | undefined`, as `effect/ai`'s own `EmbeddingModel` does, instead of `Option<T>`. This covers `usage.inputTokens` (`RerankerModel`, `ClassifierModel`, `ImageModel`, `ModerationModel`), `usage.inputCharacters` (`SpeechModel`), `usage.durationSeconds` (`VoiceConversionModel`), and a moderation result's `flags` and a moderation response's `modelId`. Both the `ProviderResponse` contracts and the `Schema.Class` response models change. The encoded form is unchanged: an unreported value is still an omitted key.
  
  To migrate, read these fields as plain values: replace `Option.getOrUndefined(response.usage.inputTokens)` with `response.usage.inputTokens`, or wrap the field with `Option.fromUndefinedOr(...)` where you still want an `Option`. A provider built with `make` now returns `undefined` (or the number) in place of `Option.none()` (or `Option.some(n)`).

### Patch Changes

- [#389](https://github.com/thomasfosterau/effect-ext/pull/389) [`f8cdfb4`](https://github.com/thomasfosterau/effect-ext/commit/f8cdfb4532019feb832e68842379861eb97d0537) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - A rate-limited provider response now says how long to wait. `AiProvider`'s mapping reads `Retry-After` (seconds or an HTTP date) into `RateLimitError.retryAfter` on a 429, and on a 503 that sends it, and records the provider's `ratelimit-*` / `x-ratelimit-*` headers (and ElevenLabs' concurrency headers) in the error's metadata. `AiProvider` adds `retryAfterFromHeaders` and `ErrorMappers.reasonFromResponse`. The evals runner's default retry schedule waits at least an error's `retryAfter`; a schedule you pass is used unchanged.

- [#378](https://github.com/thomasfosterau/effect-ext/pull/378) [`7acb694`](https://github.com/thomasfosterau/effect-ext/commit/7acb694e12bdede27250383e3611123de60cf8c9) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `@thomasfosterau/effect-ext/AiProvider`: the `AiError` mapping for an HTTP client's failures (`makeErrorMappers`), `redactHeaders`, `optionalField` and `fileToImageUrl`, shared by the provider packages. Mistral, Cohere, Voyage and ElevenLabs now use it instead of their own copies, so they classify failures identically; `effect-ai-mistral` gains a dependency on `@thomasfosterau/effect-ext`.
- Updated dependencies [[`f8cdfb4`](https://github.com/thomasfosterau/effect-ext/commit/f8cdfb4532019feb832e68842379861eb97d0537), [`f35c4d9`](https://github.com/thomasfosterau/effect-ext/commit/f35c4d9697a8898d05c00ea3a5c4afa7c7cbb137), [`6342746`](https://github.com/thomasfosterau/effect-ext/commit/6342746b87dfd0ff7a3b5074a482773ae06c8882), [`af4059b`](https://github.com/thomasfosterau/effect-ext/commit/af4059befeea60c797645fefbabf4121519793bd), [`7acb694`](https://github.com/thomasfosterau/effect-ext/commit/7acb694e12bdede27250383e3611123de60cf8c9), [`7a22b8e`](https://github.com/thomasfosterau/effect-ext/commit/7a22b8e4b27dd4347ccc973b9554db0e16084dbd)]:
  - @thomasfosterau/effect-ext@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [[`84f360d`](https://github.com/thomasfosterau/effect-ext/commit/84f360d8dabe7fb7fb7bf35b877c55421918b2d3)]:
  - @thomasfosterau/effect-ext@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [[`5730ef4`](https://github.com/thomasfosterau/effect-ext/commit/5730ef472f1c2a29875619b569d344e9885e8e72)]:
  - @thomasfosterau/effect-ext@0.9.0

## 0.6.3

### Patch Changes

- Updated dependencies [[`7b64659`](https://github.com/thomasfosterau/effect-ext/commit/7b64659197145ab5754673b86fe6669279ee14f6)]:
  - @thomasfosterau/effect-ext@0.8.0

## 0.6.2

### Patch Changes

- Updated dependencies [[`f38568f`](https://github.com/thomasfosterau/effect-ext/commit/f38568f26f83e34258408709ba496bf0ff89041e)]:
  - @thomasfosterau/effect-ext@0.7.0

## 0.6.1

### Patch Changes

- Updated dependencies [[`7ee3ebd`](https://github.com/thomasfosterau/effect-ext/commit/7ee3ebd4f6e314186ebc8004a5a2f131386e428a), [`b493643`](https://github.com/thomasfosterau/effect-ext/commit/b4936432d68ffe557e8a95d549711a041e84c3dd), [`65eb9f8`](https://github.com/thomasfosterau/effect-ext/commit/65eb9f8aed0e8e12d7a5fc6e0203cae21fbe769e), [`cd0a0c9`](https://github.com/thomasfosterau/effect-ext/commit/cd0a0c9bbc35a09f9d5cf0ec7d9ad93212a8ce56), [`32b3f97`](https://github.com/thomasfosterau/effect-ext/commit/32b3f97f592c8ff82ea6eb9bc60db5ccd9ec4b86), [`67bdc78`](https://github.com/thomasfosterau/effect-ext/commit/67bdc781d53b708209034eb5441562a452a5d364)]:
  - @thomasfosterau/effect-ext@0.6.0

## 0.6.0

### Minor Changes

- [#254](https://github.com/thomasfosterau/effect-ext/pull/254) [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Require Effect 4.2: every package's `effect` peer is now `^4.2.0`. The `effect-evals` CLI builds on 4.2's `PathFilter`-based `FileSystem.glob`, and the cookie-store test double reads 4.2's array-valued `Cookies.cookies`.

### Patch Changes

- [#236](https://github.com/thomasfosterau/effect-ext/pull/236) [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Redact response headers in `AiError` and response metadata with the fiber's `Headers.CurrentRedactedNames`, so a customised list is honoured. Cohere and Mistral's request types accept `undefined` for an unset optional member (it is left out of the JSON body), and Cohere ignores a streamed `tool_calls` delta that is an empty array instead of reading past it.
- Updated dependencies [[`fc5d945`](https://github.com/thomasfosterau/effect-ext/commit/fc5d945237f10a0716c48b7b6a97bb555084e404), [`397a00e`](https://github.com/thomasfosterau/effect-ext/commit/397a00e6c4ece2d8ff30dfc0edb2449ebc76ebcd), [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`38a568d`](https://github.com/thomasfosterau/effect-ext/commit/38a568debd5c5388d22a6f2b154e08d2a8d9e9fe), [`c874466`](https://github.com/thomasfosterau/effect-ext/commit/c874466831d09a9a00fbe8a41b006ebc8b2dd723), [`6f3812e`](https://github.com/thomasfosterau/effect-ext/commit/6f3812e4832fda75a366d0d827fbf34fc4595489), [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`c990546`](https://github.com/thomasfosterau/effect-ext/commit/c9905461377966b77322fd36af58d4317d995c3f), [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300), [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300), [`f7ff718`](https://github.com/thomasfosterau/effect-ext/commit/f7ff718c15df6fbca782df5e482b83be5e1ba7e9), [`e16823f`](https://github.com/thomasfosterau/effect-ext/commit/e16823f3bd3df737d98180dfdaf0d9d7b4b41fce), [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`115b582`](https://github.com/thomasfosterau/effect-ext/commit/115b58281c8dd5722513e6aad7ff87147df57720), [`9298de4`](https://github.com/thomasfosterau/effect-ext/commit/9298de4afa4a67bd1df7a31118a71f6cf69c785b), [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`4092266`](https://github.com/thomasfosterau/effect-ext/commit/4092266f70bcd05ed613f823a9d02437e8ee3ae5)]:
  - @thomasfosterau/effect-ext@0.5.0

## 0.5.3

### Patch Changes

- Updated dependencies [[`c36ba2b`](https://github.com/thomasfosterau/effect-ext/commit/c36ba2b2eb3ff3163513af7fdb1a70f7246ab048), [`a0537be`](https://github.com/thomasfosterau/effect-ext/commit/a0537bebd53a8c2c742625f0b176c52a40737344), [`8f37e97`](https://github.com/thomasfosterau/effect-ext/commit/8f37e97a6f7f3b403ed8453b05208f7c9328cabc), [`402f2ef`](https://github.com/thomasfosterau/effect-ext/commit/402f2ef4fc539c5ed9ad8b78bdbc8db97767759e), [`2d4860f`](https://github.com/thomasfosterau/effect-ext/commit/2d4860fc8e1e2db9ba7ff47277134117a2168297)]:
  - @thomasfosterau/effect-ext@0.4.0

## 0.5.2

### Patch Changes

- [#143](https://github.com/thomasfosterau/effect-ext/pull/143) [`6f13842`](https://github.com/thomasfosterau/effect-ext/commit/6f13842554e778bf908a3af35c84cfdc7d0f7607) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Each module is also importable from its own subpath (`@thomasfosterau/effect-ai-mistral/MistralClient`, …). Doc comments no longer reference issues or history.
- Updated dependencies [[`6f13842`](https://github.com/thomasfosterau/effect-ext/commit/6f13842554e778bf908a3af35c84cfdc7d0f7607)]:
  - @thomasfosterau/effect-ext@0.3.2

## 0.5.1

### Patch Changes

- [#128](https://github.com/thomasfosterau/effect-ext/pull/128) [`4e5aa76`](https://github.com/thomasfosterau/effect-ext/commit/4e5aa76d88cd027c4849b37fe58b8f2e256375eb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Depend on `@thomasfosterau/effect-ext` with a caret range (`^0.3.0`) instead of the exact version. The workspace reference was `workspace:*`, which publishes as an exact pin: every release of these providers pinned exactly the effect-ext of its release day, so an app that also installed another effect-ext consumer (such as `@thomasfosterau/effect-jsonapi`, which depends on `^0.2.0`) got a second effect-ext copy. With `workspace:^` the published range lets the app's package manager dedupe within the effect-ext minor.
- Updated dependencies [[`e2a2866`](https://github.com/thomasfosterau/effect-ext/commit/e2a2866cc209a814b35198f5186da3ac7c7a7c24)]:
  - @thomasfosterau/effect-ext@0.3.1

## 0.5.0

### Minor Changes

- [#96](https://github.com/thomasfosterau/effect-ext/pull/96) [`1ed5c76`](https://github.com/thomasfosterau/effect-ext/commit/1ed5c768a53bb715343af16763f18784e9d74371) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Raise the `effect` peer floor from `^4.0.0` to `^4.1.0`. Effect 4.1 removed the request details from `AiError`'s `NetworkError` and HTTP context, and from `Response`'s response-metadata part, so errors this package returns no longer carry them (the status, response headers and body are kept).

- [#123](https://github.com/thomasfosterau/effect-ext/pull/123) [`93a05ba`](https://github.com/thomasfosterau/effect-ext/commit/93a05ba9ec262d894b06e8e99264d7635edc9e15) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Absence is spelled the way the rest of the workspace spells it ([#17](https://github.com/thomasfosterau/effect-ext/issues/17)): options-object members are `x?: T` (no `| undefined`), and the mapper converts the wire's `null` / omitted values to `Option` at the boundary. Breaking on 0.x.
  
  - `CohereClient.Options` (`apiKey`, `apiUrl`, `transformClient`), `CohereEmbeddingModel` / `CohereRerankerModel` / `CohereClassifierModel` settings and `CohereLanguageModel.ConfigService` members: `x?: T | undefined` is now `x?: T`. A caller holding `undefined` omits the key or uses `Struct.pick`.
  - `CohereClient.layerConfig`'s `apiKey`: `Config.Config<Redacted | undefined>` is now `Config.Config<Redacted>`; omit the setting for no key.
  - `CohereLanguageModel.model(name, config?)` and the `layer` / `make` `config` member: `config?: T | undefined` is now `config?: T` (and `model`'s defaults to `{}`).
  - The wire request interfaces' tool-call `arguments` and tool-message `content` are omitted keys (`x?: string`) rather than `string | undefined`; the JSON sent is unchanged.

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

## 0.4.1

### Patch Changes

- [#81](https://github.com/thomasfosterau/effect-ext/pull/81) [`ff06937`](https://github.com/thomasfosterau/effect-ext/commit/ff06937db249eda44fe49be614d219be428a4469) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Internal lint clean-up of the AI providers and the evals toolkit ([#24](https://github.com/thomasfosterau/effect-ext/issues/24)). Behaviour is unchanged. Some emitted declarations now omit type arguments equal to their defaults (`Redacted.Redacted` for `Redacted.Redacted<string>`, `Schedule.Schedule<unknown>` for `Schedule.Schedule<unknown, unknown>`); they denote the same types.

- [#77](https://github.com/thomasfosterau/effect-ext/pull/77) [`5ed07b2`](https://github.com/thomasfosterau/effect-ext/commit/5ed07b280c68a39f4722a5994a9e8d15f5093238) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The published tarball now includes `CHANGELOG.md`, so the release notes can be read from `node_modules` ([#72](https://github.com/thomasfosterau/effect-ext/issues/72)).
- Updated dependencies [[`ff06937`](https://github.com/thomasfosterau/effect-ext/commit/ff06937db249eda44fe49be614d219be428a4469), [`5b8cbd8`](https://github.com/thomasfosterau/effect-ext/commit/5b8cbd8eadcb6de5202890f1e0f4dc254a23fee9), [`6354c4b`](https://github.com/thomasfosterau/effect-ext/commit/6354c4bd06786e7d1dba236d47f7e4b196563e09), [`16c15fd`](https://github.com/thomasfosterau/effect-ext/commit/16c15fd2a93c9c0ed1d294d3a781354666f37f5d), [`2c387ee`](https://github.com/thomasfosterau/effect-ext/commit/2c387ee9c878a9b8debb3c47cfba72b32e1b53ec), [`dd58f51`](https://github.com/thomasfosterau/effect-ext/commit/dd58f515b3a572c5e81fa5fda62c5672dbdf7b88), [`5ed07b2`](https://github.com/thomasfosterau/effect-ext/commit/5ed07b280c68a39f4722a5994a9e8d15f5093238), [`38f447e`](https://github.com/thomasfosterau/effect-ext/commit/38f447e6331bf995b8029e62e1cf5b407e382e6c)]:
  - @thomasfosterau/effect-ext@0.2.0

## 0.4.0

### Minor Changes

- [#30](https://github.com/thomasfosterau/effect-ext/pull/30) [`06fa9d5`](https://github.com/thomasfosterau/effect-ext/commit/06fa9d5d6ef2af6d3dcc23f0299def163df989df) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** the `effect` peer floor rises from `>=4.0.0-rc.118` to `>=4.0.0`, the first stable release. A consumer still on an `effect` 4.0 release candidate must upgrade to 4.0.0 or later. No API changes.

- [#57](https://github.com/thomasfosterau/effect-ext/pull/57) [`a09d3ca`](https://github.com/thomasfosterau/effect-ext/commit/a09d3ca1a5713af5a9f363b25ae4c7900c95e3a3) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** the package now depends on `@thomasfosterau/effect-ext` instead of `@thomasfosterau/effect-ai-ext`, which merged into it. The abstractions it implements (`RerankerModel`, `ClassifierModel`, `SpeechModel`, `TranscriptionModel`, `VoiceConversionModel`, `ModerationModel`) are now `@thomasfosterau/effect-ext/<Module>`, with `Context` keys to match, so a consumer moves its own imports of them to `@thomasfosterau/effect-ext` in the same upgrade: a layer this version builds does not provide a tag imported from `@thomasfosterau/effect-ai-ext`.

### Patch Changes

- The package now lives in [`thomasfosterau/effect-ext`](https://github.com/thomasfosterau/effect-ext): its `repository`, `homepage` and `bugs` fields and the README's source links point there. It is built and tested against `effect` 4.0.6; the published peer ranges are unchanged.

- [#52](https://github.com/thomasfosterau/effect-ext/pull/52) [`9540034`](https://github.com/thomasfosterau/effect-ext/commit/95400348770d569e29ca71fb7625e837c2f1c7d7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The `effect` peer range, and the `@effect/ai-anthropic`, `@effect/platform-node` and `@effect/platform-browser` peers, change form from `>=4.0.0` to `^4.0.0` per the peer-range policy. Only the form changes: the floor stays 4.0.0, tested there. Effect 5 is no longer admitted. `IdleDetection.watch` now fails its stream when the detector refuses to start on effect 4.0.0, where the stream used to wait forever.
- Updated dependencies [[`b888bd8`](https://github.com/thomasfosterau/effect-ext/commit/b888bd8816a3df41e082bac718d3996ee695ac09), [`9540034`](https://github.com/thomasfosterau/effect-ext/commit/95400348770d569e29ca71fb7625e837c2f1c7d7), [`854263d`](https://github.com/thomasfosterau/effect-ext/commit/854263dff04b6e88c57afea0a688abd61b9cf577), [`5d6b485`](https://github.com/thomasfosterau/effect-ext/commit/5d6b485562ca9b301bc88ecc54070deae711a1ac), [`36b09d0`](https://github.com/thomasfosterau/effect-ext/commit/36b09d0dda98d5f4c747205f2c9b2a63f77fb96e)]:
  - @thomasfosterau/effect-ext@0.1.0

## 0.3.4

### Patch Changes

- 8380ae3: Internal refactor to the Effect lint plugin 0.6.0 rules: native loops, `JSON`, `Map` / `Set` and `Object.*` helpers replaced with `effect/Array`, `effect/Record`, `HashSet` / `MutableHashMap` and Schema JSON codecs. Request bodies, decoded results and error messages are unchanged.
- Updated dependencies [8380ae3]
  - @thomasfosterau/effect-ai-ext@0.5.1

## 0.3.3

### Patch Changes

- 13a7edd: Streamed frames and tool-call arguments are parsed with `Schema.fromJsonString(Schema.Json)` instead of a `try`/`catch` around `JSON.parse` (#98). Text that is not JSON is still handed on as the raw string, as before. The one difference is a number literal too large for a finite double (`1e400`), which `JSON.parse` turned into `Infinity`: such text is no longer treated as JSON and is handed on as the raw string.
  
  An SSE frame containing such a literal therefore fails schema decoding, so the stream fails with an `AiError`, as any other malformed frame does.
- 00c8f92: `toolChoice: "none"` now sends the tool definitions with `tool_choice: "NONE"`, so the model sees the tools but cannot call them. Previously it dropped `tools` and `tool_choice` from the `/v2/chat` request body entirely (#121). A request without a toolkit still sends neither field. `NONE` (like `REQUIRED`) is only accepted by Command R7B and newer models; the module header, the `Model` doc comment and the README now say so, and advise `toolChoice: "auto"` on older models (`command-r`, `command-r-plus`).
- a651e14: Model-id and provider-id parameters are spelled `Model | (string & Record<never, never>)` instead of `Model | (string & {})` (#98). The accepted values are unchanged: any string is still accepted, and the known ids still autocomplete. In `effect-ai-cohere`, the embedding and reranker `model` options, which have no list of known ids, are now plain `string`.
- 79921eb: Build with `vp pack` (tsdown) instead of tsup. Every entry point and subpath keeps the same file name and the same runtime and type exports; only the internal chunk files under `dist/` are named differently, and the bundled declarations name types by their own names instead of minified aliases. The published `src/` is reformatted by Oxfmt with no code change.
- Updated dependencies [52cae13]
- Updated dependencies [132f796]
- Updated dependencies [79921eb]
  - @thomasfosterau/effect-ai-ext@0.5.0

## 0.3.2

### Patch Changes

- f900012: Tested against effect 4.0.0 (with @effect/ai-anthropic and @effect/platform-node 4.0.0); peer floor unchanged.
- Updated dependencies [f900012]
  - @thomasfosterau/effect-ai-ext@0.4.2

## 0.3.1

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

- 1091f13: **Breaking:** the `effect` peer dependency moves from the exact `4.0.0-beta.99` pin to the open floor `>=4.0.0-rc.113` (issue #32, the shared Effect-floor policy). You need `effect@4.0.0-rc.113` or later; any later rc is accepted. The package is built and tested on `4.0.0-rc.115`, and its type-check and unit suite also pass on rc.113, rc.114 and rc.117. rc.112 and every beta are no longer supported. This is a minor bump because the package is pre-1.0.
  
  - **Streaming SSE failures are now `AiError`s.** In the rc line, `Sse.decode()` can fail with `Sse.SseError` (`EventTooLarge`, an event over the decoder's 10 MiB cap). The chat stream now maps that to an `AiError` with an `InvalidOutputError` reason, which is how the upstream Effect providers classify it, so no raw decoder error leaks out of `streamText`.
  - `CohereLanguageModel.make` and `CohereEmbeddingModel.make` are now typed as `LanguageModel.LanguageModel` and `EmbeddingModel.EmbeddingModel`, because rc.113 removed upstream's `Service` aliases. The runtime values are unchanged.

### Patch Changes

- 774a352: Fix the `homepage` link in every package manifest: it pointed at a `tree/main/…` path on GitHub, but the repository's default branch is `trunk`, so the link npm shows for each package 404'd. No code changes.
- Updated dependencies [1091f13]
- Updated dependencies [774a352]
  - @thomasfosterau/effect-ai-ext@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [ef67371]
  - @thomasfosterau/effect-ai-ext@0.2.0
