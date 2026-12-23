# @thomasfosterau/effect-ai-voyage

An [Effect](https://effect.website) AI provider for **Voyage AI**: an `effect/ai` `EmbeddingModel` over `/v1/embeddings` and a `@thomasfosterau/effect-ext` `RerankerModel` over `/v1/rerank`. Its `apiUrl` option repoints the client at a proxy or a routing layer such as `@thomasfosterau/effect-ai-cloudflare` (BYOK).

## Install

```sh
pnpm add @thomasfosterau/effect-ai-voyage @thomasfosterau/effect-ext effect
```

`effect` (`^4.2.0`) is a peer dependency: it must be a single copy across your app. `@thomasfosterau/effect-ext` is a dependency; add it yourself to import the `RerankerModel` tag.

## Example

```ts
import { Config, Effect, Layer } from "effect";
import { EmbeddingModel } from "effect/ai";
import { FetchHttpClient } from "effect/http";
import { VoyageClient, VoyageEmbeddingModel } from "@thomasfosterau/effect-ai-voyage";

const ModelLayer = VoyageEmbeddingModel.layer({
  model: "voyage-4-large",
  inputType: "document",
}).pipe(
  Layer.provide(VoyageClient.layerConfig({ apiKey: Config.Redacted("VOYAGE_API_KEY") })),
  Layer.provide(FetchHttpClient.layer),
);

const program = Effect.flatMap(EmbeddingModel.EmbeddingModel, (model) =>
  model.embedMany(["hello", "world"]),
).pipe(
  Effect.map((response) => response.embeddings),
  Effect.provide(ModelLayer),
);
```

## Modules

| Module | What it is |
| --- | --- |
| `VoyageClient` | The HTTP client service (`make` / `layer` / `layerConfig`), with `apiKey`, `apiUrl` and `transformClient` options. |
| `VoyageEmbeddingModel` | The `EmbeddingModel` layer, with `inputType`, `outputDimension` and the `EMBEDDING_MODELS` matrix (dimensions, context and per-request token limits); `embedQuantized` (int8, uint8, binary, ubinary) and `embedContextualized` (`voyage-context-3`). Large inputs are split across requests within Voyage's per-request limits. |
| `VoyageMultimodalEmbeddingModel` | The `MultimodalEmbeddingModel` layer over `/v1/multimodalembeddings` (default `voyage-multimodal-3.5`, 1024 dimensions): text, images and MP4 video, interleaved. Voyage's media types, 20 MB and 16 million pixel limits are checked before the request, and a large batch is split. One input cannot mix URLs with bytes. |
| `VoyageRerankerModel` | The `RerankerModel` layer and the `RERANKER_MODELS` ids. |

Every failure leaves the provider as an `AiError`. Per-export detail is in the [source doc comments](https://github.com/thomasfosterau/effect-ext/tree/trunk/packages/effect-ai-voyage/src).

## Links

- [Source and API doc comments](https://github.com/thomasfosterau/effect-ext/tree/trunk/packages/effect-ai-voyage)
- [Repository README](https://github.com/thomasfosterau/effect-ext/blob/trunk/README.md)
- [Contributing](https://github.com/thomasfosterau/effect-ext/blob/trunk/docs/CONTRIBUTING.md)
- [Voyage AI API docs](https://docs.voyageai.com/reference/embeddings-api)

## License

MIT
