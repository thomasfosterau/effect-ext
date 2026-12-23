# @thomasfosterau/effect-ai-voyage

A first-party provider over Voyage AI: `VoyageClient` (`/v1/embeddings`, `/v1/contextualizedembeddings`, `/v1/multimodalembeddings`, `/v1/rerank`), `VoyageEmbeddingModel` (an `effect/ai` `EmbeddingModel`), and `VoyageMultimodalEmbeddingModel` and `VoyageRerankerModel` (`effect-ext` services). Shaped like `effect-ai-mistral`.

## Boundary

Peer: `effect`. May import `@thomasfosterau/effect-ext` (a `workspace:*` dependency) and nothing else from this workspace (`.fallowrc.json` zone `voyage`).

## Invariants

- **`apiUrl` is a contract**: it is how a routing layer repoints the client for BYOK; an omitted `apiKey` sends no `authorization` header. `tests/voyage.test.ts` points `apiUrl` at a stub.
- **Errors leave the package only as `AiError`**, mapped in `internal/errors.ts` through `AiError.reasonFromHttpStatus`.
- **Lenient decoding** (`internal/wire.ts`), so a new Voyage field never fails a valid response.
- **Optional request fields are omitted, not sent as `undefined` / `null`**: `input_type`, `output_dimension`, `truncation` and `top_k` appear only when the caller set them, so Voyage applies its own defaults.
- **Embeddings come back in input order**, sorted by Voyage's reported `index` (arrival order when absent); `EmbeddingModel.make` checks one result per input.
- **`EMBEDDING_MODELS` gates only what it knows**: any model id is accepted and an unknown id goes to Voyage as-is, but a known model's `outputDimension` must be one it lists (checked before any request), and its `maxTotalTokens` sizes the batches.
- **Batches stay within Voyage's per-request limits**: at most 1000 inputs, and estimated tokens (one per three characters, deliberately high) within `maxTotalTokens`; batches run in order and usage is summed.
- **A multimodal request is all URLs or all bytes**, because Voyage refuses a mix: the batches split on it, and one input with both fails before the request. Token estimates are upper bounds: an image of unknown size counts as 16 million pixels, a video as a whole input's 32,000 tokens.
