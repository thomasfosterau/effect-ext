# @thomasfosterau/effect-ai-mistral

## 0.20.0

### Patch Changes

- Updated dependencies [[`df9fa53`](https://github.com/thomasfosterau/effect-ext/commit/df9fa53114f080a7d5c80da4f63227d902ab8dde), [`f15c6ae`](https://github.com/thomasfosterau/effect-ext/commit/f15c6aed747fc0e1bc36f873f76d3eca06fe5e78)]:
  - @thomasfosterau/effect-ext@0.20.0

## 0.19.0

### Minor Changes

- [#479](https://github.com/thomasfosterau/effect-ext/pull/479) [`9290869`](https://github.com/thomasfosterau/effect-ext/commit/92908695d408663dd12840663642924fd8609537) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `DocumentParseModel` can return where the text is on a page. Pass `includeLayout: true` and each page has a `layout`: its blocks (paragraphs, tables, headings) with their positions as fractions of the page, and its words with how sure the model is of each. `MistralDocumentParseModel` supports it. A provider that does says so with `returnsLayout` in `accepts`; the others refuse the option.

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

- [#438](https://github.com/thomasfosterau/effect-ext/pull/438) [`4022306`](https://github.com/thomasfosterau/effect-ext/commit/4022306edd42692fc786874583a587888eeb5a57) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `DocumentParseModel`, for turning a PDF, office document or image into Markdown.
  
  - `DocumentParseModel.parse({ document, pages, includeImages })` gives the document's pages as Markdown. A media type, size, URL, page selection or image request the provider does not support fails with an `AiError` before any request.
  - `MistralDocumentParseModel` implements it over `/v1/ocr`, with page selection and page images. `MistralClient` gains `createOcr`.
  - `WorkersAiDocumentParseModel` implements it over `env.AI.toMarkdown` or Cloudflare's REST API. A document is one page.
  - `CohereDocumentParseModel` implements it over `/v2/parse`, for images. `CohereClient` gains `parse`.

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

- [#400](https://github.com/thomasfosterau/effect-ext/pull/400) [`6887911`](https://github.com/thomasfosterau/effect-ext/commit/68879112c9eb7d73c03fae0b6a8e988df17edb9c) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `MistralLanguageModel.Config` gains `reasoningEffort`, `parallelToolCalls` and `safePrompt`, sent as `reasoning_effort`, `parallel_tool_calls` and `safe_prompt` only when set. Reasoning token counts from `usage.completion_tokens_details.reasoning_tokens` now fill `usage.outputTokens.reasoning`, PDF file parts are sent as `document_url` blocks instead of failing, and `mistral-small-2603` joins the `Model` suggestions.

### Patch Changes

- [#393](https://github.com/thomasfosterau/effect-ext/pull/393) [`3d2eb9c`](https://github.com/thomasfosterau/effect-ext/commit/3d2eb9ce90a0c1d4693f3b6ade7b293803e19413) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Write OpenTelemetry GenAI attributes (`gen_ai.provider.name`, `gen_ai.operation.name`, request parameters, response id and finish reasons, token usage) on the provider spans. Mistral and Cohere annotate chat calls, including the final streaming chunk; Cohere and Voyage annotate embeddings and rerank; ElevenLabs annotates text-to-speech, speech-to-text and speech-to-speech. `AiProvider.annotateCurrentSpan` is the shared helper, and does nothing outside a span.
- Updated dependencies [[`3d2eb9c`](https://github.com/thomasfosterau/effect-ext/commit/3d2eb9ce90a0c1d4693f3b6ade7b293803e19413), [`7cc3d2a`](https://github.com/thomasfosterau/effect-ext/commit/7cc3d2a564fc4c482622061a4812330bc8d23473), [`b48f068`](https://github.com/thomasfosterau/effect-ext/commit/b48f068a1ff17ffe3e60c9e2db377046b339ff2f), [`60903d6`](https://github.com/thomasfosterau/effect-ext/commit/60903d64046c34636857adbe091fd43e44cdbf6c), [`c202dec`](https://github.com/thomasfosterau/effect-ext/commit/c202dec468eb616fc486ac5520969babf61231d8), [`f763b45`](https://github.com/thomasfosterau/effect-ext/commit/f763b45d41ec1df1d7fda70e6d5cabc6d8c20100), [`3e6fa6d`](https://github.com/thomasfosterau/effect-ext/commit/3e6fa6ddb76c7817f3e614786c53fb55cd489b18), [`4424fb9`](https://github.com/thomasfosterau/effect-ext/commit/4424fb99cd307d69b145f401309f6200b73b4f1c), [`12384bf`](https://github.com/thomasfosterau/effect-ext/commit/12384bf1bc7a920ac3591827bef6bcd0f9543444), [`a1cb9b4`](https://github.com/thomasfosterau/effect-ext/commit/a1cb9b4b4a1bc109c052b6ac406c955282ee8f4d), [`dc17224`](https://github.com/thomasfosterau/effect-ext/commit/dc172244d84b9ffc76e4053e477ca76db2f85cd4), [`5bbe3f2`](https://github.com/thomasfosterau/effect-ext/commit/5bbe3f20c6ff63016afc37f2ee492879f5a32b78), [`3b0e062`](https://github.com/thomasfosterau/effect-ext/commit/3b0e0627ebaaa1305cda6a7eeb8198c6e5579387)]:
  - @thomasfosterau/effect-ext@0.12.0

## 0.11.0

### Patch Changes

- [#389](https://github.com/thomasfosterau/effect-ext/pull/389) [`f8cdfb4`](https://github.com/thomasfosterau/effect-ext/commit/f8cdfb4532019feb832e68842379861eb97d0537) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - A rate-limited provider response now says how long to wait. `AiProvider`'s mapping reads `Retry-After` (seconds or an HTTP date) into `RateLimitError.retryAfter` on a 429, and on a 503 that sends it, and records the provider's `ratelimit-*` / `x-ratelimit-*` headers (and ElevenLabs' concurrency headers) in the error's metadata. `AiProvider` adds `retryAfterFromHeaders` and `ErrorMappers.reasonFromResponse`. The evals runner's default retry schedule waits at least an error's `retryAfter`; a schedule you pass is used unchanged.

- [#322](https://github.com/thomasfosterau/effect-ext/pull/322) [`270bebe`](https://github.com/thomasfosterau/effect-ext/commit/270bebebd21f658470dab77d7a27d92a9e84f384) Thanks [@feiiiiii5](https://github.com/feiiiiii5)! - Decode Mistral Chat Completions reasoning and answer chunks in both completed replies and streams. Keep reasoning separate from answer text without breaking older string responses.

- [#378](https://github.com/thomasfosterau/effect-ext/pull/378) [`7acb694`](https://github.com/thomasfosterau/effect-ext/commit/7acb694e12bdede27250383e3611123de60cf8c9) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `@thomasfosterau/effect-ext/AiProvider`: the `AiError` mapping for an HTTP client's failures (`makeErrorMappers`), `redactHeaders`, `optionalField` and `fileToImageUrl`, shared by the provider packages. Mistral, Cohere, Voyage and ElevenLabs now use it instead of their own copies, so they classify failures identically; `effect-ai-mistral` gains a dependency on `@thomasfosterau/effect-ext`.
- Updated dependencies [[`f8cdfb4`](https://github.com/thomasfosterau/effect-ext/commit/f8cdfb4532019feb832e68842379861eb97d0537), [`f35c4d9`](https://github.com/thomasfosterau/effect-ext/commit/f35c4d9697a8898d05c00ea3a5c4afa7c7cbb137), [`6342746`](https://github.com/thomasfosterau/effect-ext/commit/6342746b87dfd0ff7a3b5074a482773ae06c8882), [`af4059b`](https://github.com/thomasfosterau/effect-ext/commit/af4059befeea60c797645fefbabf4121519793bd), [`7acb694`](https://github.com/thomasfosterau/effect-ext/commit/7acb694e12bdede27250383e3611123de60cf8c9), [`7a22b8e`](https://github.com/thomasfosterau/effect-ext/commit/7a22b8e4b27dd4347ccc973b9554db0e16084dbd)]:
  - @thomasfosterau/effect-ext@0.11.0

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.6.0

### Minor Changes

- [#254](https://github.com/thomasfosterau/effect-ext/pull/254) [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Require Effect 4.2: every package's `effect` peer is now `^4.2.0`. The `effect-evals` CLI builds on 4.2's `PathFilter`-based `FileSystem.glob`, and the cookie-store test double reads 4.2's array-valued `Cookies.cookies`.

### Patch Changes

- [#236](https://github.com/thomasfosterau/effect-ext/pull/236) [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Redact response headers in `AiError` and response metadata with the fiber's `Headers.CurrentRedactedNames`, so a customised list is honoured. Cohere and Mistral's request types accept `undefined` for an unset optional member (it is left out of the JSON body), and Cohere ignores a streamed `tool_calls` delta that is an empty array instead of reading past it.

## 0.5.1

### Patch Changes

- [#143](https://github.com/thomasfosterau/effect-ext/pull/143) [`6f13842`](https://github.com/thomasfosterau/effect-ext/commit/6f13842554e778bf908a3af35c84cfdc7d0f7607) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Each module is also importable from its own subpath (`@thomasfosterau/effect-ai-mistral/MistralClient`, …). Doc comments no longer reference issues or history.

## 0.5.0

### Minor Changes

- [#96](https://github.com/thomasfosterau/effect-ext/pull/96) [`1ed5c76`](https://github.com/thomasfosterau/effect-ext/commit/1ed5c768a53bb715343af16763f18784e9d74371) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Raise the `effect` peer floor from `^4.0.0` to `^4.1.0`. Effect 4.1 removed the request details from `AiError`'s `NetworkError` and HTTP context, and from `Response`'s response-metadata part, so errors this package returns no longer carry them (the status, response headers and body are kept).

- [#123](https://github.com/thomasfosterau/effect-ext/pull/123) [`93a05ba`](https://github.com/thomasfosterau/effect-ext/commit/93a05ba9ec262d894b06e8e99264d7635edc9e15) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Absence is spelled the way the rest of the workspace spells it ([#17](https://github.com/thomasfosterau/effect-ext/issues/17)): options-object members are `x?: T` (no `| undefined`), and the mapper converts the wire's `null` / omitted values to `Option` at the boundary. Breaking on 0.x.
  
  - `MistralClient.Options` (`apiKey`, `apiUrl`, `transformClient`) and `MistralLanguageModel.ConfigService` members: `x?: T | undefined` is now `x?: T`. A caller holding `undefined` omits the key or uses `Struct.pick`.
  - `MistralClient.layerConfig`'s `apiKey`: `Config.Config<Redacted | undefined>` is now `Config.Config<Redacted>`; omit the setting for no key.
  - `MistralLanguageModel.model(name, config?)` and the `layer` / `make` `config` member: `config?: T | undefined` is now `config?: T` (and `model`'s defaults to `{}`).
  - The wire request interfaces' tool-call `arguments` and tool-message `content` are omitted keys (`x?: string`) rather than `string | undefined`; the JSON sent is unchanged.

### Patch Changes

- [#110](https://github.com/thomasfosterau/effect-ext/pull/110) [`c88e834`](https://github.com/thomasfosterau/effect-ext/commit/c88e834ae130b24fab8f22b5af4fce65b7b21385) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The response decoder reads Mistral's numeric fields (token usage, choice `index`, `created`) as `Schema.Finite` instead of `Schema.Number`. JSON cannot carry `NaN` or an infinity, so no valid response decodes differently.

- [#108](https://github.com/thomasfosterau/effect-ext/pull/108) [`06f7c84`](https://github.com/thomasfosterau/effect-ext/commit/06f7c848c95dd299eb47b56c35849af585923270) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Move the details from the README into the exported doc comments.

## 0.4.1

### Patch Changes

- [#81](https://github.com/thomasfosterau/effect-ext/pull/81) [`ff06937`](https://github.com/thomasfosterau/effect-ext/commit/ff06937db249eda44fe49be614d219be428a4469) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Internal lint clean-up of the AI providers and the evals toolkit ([#24](https://github.com/thomasfosterau/effect-ext/issues/24)). Behaviour is unchanged. Some emitted declarations now omit type arguments equal to their defaults (`Redacted.Redacted` for `Redacted.Redacted<string>`, `Schedule.Schedule<unknown>` for `Schedule.Schedule<unknown, unknown>`); they denote the same types.

- [#77](https://github.com/thomasfosterau/effect-ext/pull/77) [`5ed07b2`](https://github.com/thomasfosterau/effect-ext/commit/5ed07b280c68a39f4722a5994a9e8d15f5093238) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The published tarball now includes `CHANGELOG.md`, so the release notes can be read from `node_modules` ([#72](https://github.com/thomasfosterau/effect-ext/issues/72)).

## 0.4.0

### Minor Changes

- [#30](https://github.com/thomasfosterau/effect-ext/pull/30) [`06fa9d5`](https://github.com/thomasfosterau/effect-ext/commit/06fa9d5d6ef2af6d3dcc23f0299def163df989df) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** the `effect` peer floor rises from `>=4.0.0-rc.118` to `>=4.0.0`, the first stable release. A consumer still on an `effect` 4.0 release candidate must upgrade to 4.0.0 or later. No API changes.

### Patch Changes

- The package now lives in [`thomasfosterau/effect-ext`](https://github.com/thomasfosterau/effect-ext): its `repository`, `homepage` and `bugs` fields and the README's source links point there. It is built and tested against `effect` 4.0.6; the published peer ranges are unchanged.

- [#52](https://github.com/thomasfosterau/effect-ext/pull/52) [`9540034`](https://github.com/thomasfosterau/effect-ext/commit/95400348770d569e29ca71fb7625e837c2f1c7d7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The `effect` peer range, and the `@effect/ai-anthropic`, `@effect/platform-node` and `@effect/platform-browser` peers, change form from `>=4.0.0` to `^4.0.0` per the peer-range policy. Only the form changes: the floor stays 4.0.0, tested there. Effect 5 is no longer admitted. `IdleDetection.watch` now fails its stream when the detector refuses to start on effect 4.0.0, where the stream used to wait forever.

## 0.3.4

### Patch Changes

- 8380ae3: Internal refactor to the Effect lint plugin 0.6.0 rules: native loops, `JSON`, `Map` / `Set` and `Object.*` helpers replaced with `effect/Array`, `effect/Record`, `HashSet` / `MutableHashMap` and Schema JSON codecs. Request bodies, decoded results and error messages are unchanged.

## 0.3.3

### Patch Changes

- 13a7edd: Streamed frames and tool-call arguments are parsed with `Schema.fromJsonString(Schema.Json)` instead of a `try`/`catch` around `JSON.parse` (#98). Text that is not JSON is still handed on as the raw string, as before. The one difference is a number literal too large for a finite double (`1e400`), which `JSON.parse` turned into `Infinity`: such text is no longer treated as JSON and is handed on as the raw string.
  
  An SSE frame containing such a literal therefore fails schema decoding, so the stream fails with an `AiError`, as any other malformed frame does.
- 00c8f92: `toolChoice: "none"` now sends the tool definitions with `tool_choice: "none"`, so the model sees the tools but cannot call them. Previously it dropped `tools` and `tool_choice` from the chat-completions request body entirely (#121). A request without a toolkit still sends neither field.
- a651e14: Model-id and provider-id parameters are spelled `Model | (string & Record<never, never>)` instead of `Model | (string & {})` (#98). The accepted values are unchanged: any string is still accepted, and the known ids still autocomplete. In `effect-ai-cohere`, the embedding and reranker `model` options, which have no list of known ids, are now plain `string`.
- 79921eb: Build with `vp pack` (tsdown) instead of tsup. Every entry point and subpath keeps the same file name and the same runtime and type exports; only the internal chunk files under `dist/` are named differently, and the bundled declarations name types by their own names instead of minified aliases. The published `src/` is reformatted by Oxfmt with no code change.

## 0.3.2

### Patch Changes

- f900012: Tested against effect 4.0.0 (with @effect/ai-anthropic and @effect/platform-node 4.0.0); peer floor unchanged.

## 0.3.1

### Patch Changes

- 15080ed: Documentation only. Doc comments now open with their summary (module headers no longer start with `@module` or `@copyright`, so editor hovers show it), the misleading `@since 4.0.0` tags are gone (no 4.0.0 of these packages exists), and comments that cite another repository's issues and decision records say so (`website#NNN`). The `effect-ai-gateway` README examples compile and its barrel has a summary; the `effect-evals` README gains an Install section and the modules its table omitted.

## 0.3.0

### Minor Changes

- 3a3db62: **Breaking:** require `effect@>=4.0.0-rc.118` (and `@effect/ai-anthropic` / `@effect/platform-node` `>=4.0.0-rc.118` where peered). Effect rc.118 moved every `effect/unstable/*` module to `effect/*` (for example `effect/unstable/ai/LanguageModel` is now `effect/ai/LanguageModel`), so published builds now import the new paths and no longer resolve against earlier rcs. Upgrade `effect` and its `@effect/*` companions together. Cohere and Mistral encode image data URIs with `effect/encoding/Base64` (the `effect/Encoding` module was split in rc.118).

## 0.2.0

### Minor Changes

- 1091f13: **Breaking:** the `effect` peer dependency moves from the exact `4.0.0-beta.99` pin to the open floor `>=4.0.0-rc.113` (issue #32, the shared Effect-floor policy). You need `effect@4.0.0-rc.113` or later; any later rc is accepted. The package is built and tested on `4.0.0-rc.115`, and its type-check and unit suite also pass on rc.113, rc.114 and rc.117. rc.112 and every beta are no longer supported. This is a minor bump because the package is pre-1.0.
  
  - **Streaming SSE failures are now `AiError`s.** In the rc line, `Sse.decode()` can fail with `Sse.SseError` (`EventTooLarge`, an event over the decoder's 10 MiB cap). The chat-completions stream now maps that to an `AiError` with an `InvalidOutputError` reason, which is how the upstream Effect providers classify it, so no raw decoder error leaks out of `streamText`.
  - `MistralLanguageModel.make` is now typed as `LanguageModel.LanguageModel`, because rc.113 removed upstream's `LanguageModel.Service` alias. The runtime value is unchanged.

### Patch Changes

- 774a352: Fix the `homepage` link in every package manifest: it pointed at a `tree/main/…` path on GitHub, but the repository's default branch is `trunk`, so the link npm shows for each package 404'd. No code changes.
