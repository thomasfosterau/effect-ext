# AI service abstractions

The provider-neutral services `effect/ai` lacks (reranking, classification, document parsing, text-to-speech, image generation, moderation, multimodal embedding, voice conversion), each shaped like `effect/ai`'s own `EmbeddingModel`. Speech-to-text is `effect/ai`'s own `TranscriptionModel` (since Effect 4.2), which replaced the one this package had; `Dictation` streams its `SegmentUpdate`s.

These modules were `@thomasfosterau/effect-ai-ext` (0.5.1, now deprecated): the move is an import change, `@thomasfosterau/effect-ai-ext/<Module>` → `@thomasfosterau/effect-ext/<Module>`. Each service's `Context` key moves with it (`@thomasfosterau/effect-ai-ext/RerankerModel` becomes `@thomasfosterau/effect-ext/RerankerModel`), so a layer built against the old package does not provide the new service.

Provider-neutral AI service **abstractions** that upstream Effect (`effect/ai`) does not yet ship. `effect/ai` gives you `LanguageModel`, `EmbeddingModel`, `Tokenizer`, `Tool`/`Toolkit`, `Chat`, `Prompt`/`Response`, `Model`, `AiError`, `Telemetry` and `TranscriptionModel` — and nothing for reranking, classification, document parsing, speech synthesis, image generation, moderation, multimodal embedding, or voice conversion.

These modules fill that gap in upstream's own idiom. Every module is written **as if it could merge into `effect/ai` itself** — the same shape as `EmbeddingModel`:

- a `Context.Service` tag (`@thomasfosterau/effect-ext/<Module>`),
- `Schema.Class` response/usage models,
- caller `Options` vs normalised `ProviderOptions`/`ProviderResponse` contracts,
- a `Service` interface whose operations fail only through `AiError`,
- a `make(...)` constructor that **validates** provider results before handing them back, wrapping each operation in a span named for `effect/ai`'s GenAI telemetry,
- a `TypeId` brand with an `isX` guard, and a module-level accessor per operation (`RerankerModel.rerank(...)`), as `TranscriptionModel.transcribe` is,
- `metadata` on every response model, `effect/ai`'s `Response.ProviderMetadata`, for the ids a provider returns.

No provider code, no HTTP — abstractions only. First-party provider packages (Cohere, Voyage, ElevenLabs, …) implement these services the same way `effect-ai-mistral` implements `LanguageModel`.

## Not a superset of `effect/ai`

`@thomasfosterau/effect-ai-ext`'s barrel re-exported every upstream `effect/ai` module beside the abstractions. The `@thomasfosterau/effect-ext` barrel does not: import upstream modules (`LanguageModel`, `EmbeddingModel`, `AiError`, …) from `effect/ai`, and the abstractions from here.

## Modules

Each module is also available as a per-module subpath (mirroring how `effect` itself ships), e.g. `@thomasfosterau/effect-ext/RerankerModel`, and a namespace on the root barrel. Every module exports the same set of names: the service tag (`RerankerModel.RerankerModel`, …), its `Service` interface, the caller options, the normalised `ProviderOptions` / `ProviderResponse` a provider implements, the `Schema.Class` response and usage models, `make`, `TypeId` and its `isX` guard, and an accessor per operation that reads the service from the context.

Absence follows one rule. An optional setting in an options object (`topN?`, `voice?`, `format?`, …) is an optional key: omit it, and a provider's `ProviderOptions` has the key only when the caller gave it. Anything a provider may not report is `undefined` when unreported, as in `effect/ai`'s own `EmbeddingModel`: `usage.inputTokens`, `usage.inputCharacters`, `usage.durationSeconds`, a moderation result's `flags` and a moderation response's `modelId` are each `T | undefined`. In `ProviderResponse` the key is always present; a `Schema.Class` response model (`Schema.optional`) encodes `undefined` as an omitted key.

| Module | Operation(s) | Caller options | Response | `make` validates |
| --- | --- | --- | --- | --- |
| `RerankerModel` | `rerank` | `RerankOptions`: `query`, `documents` (each a string, or `{ text, id? }`), `topN?` | `RerankResponse`: `results` (`RerankedDocument`: `index`, `relevanceScore`, the document's `id` when given), sorted by descending score; `usage.inputTokens` (`undefined` when unreported) | every `index` names an input document, indices are unique, count ≤ `topN` (or the document count); no documents → empty response, provider not called |
| `ClassifierModel` | `classify` | `ClassifyOptions`: `inputs`, `labels?`, `multiLabel?`, `examples?` (`ClassifyExample`: `text`, `label`) | `ClassifyResponse`: one `Classification` (`classes`: `ClassScore` `label` / `score`) per input; `usage.inputTokens` (`undefined` when unreported) | one classification per input, finite scores, labels within `labels` when given; no inputs → empty response |
| `DocumentParseModel` | `parse` | `ParseOptions`: `document` (`data` as bytes or a `URL`, `mediaType`, `name?`), `pages?` (counted from 0), `includeImages?`, `includeLayout?` | `ParseResponse`: `pages` (`ParsedPage`: `index`, `markdown`, `images`, `layout`) in document order, where `layout` (`PageLayout`, only when asked for) has each block's position in fractions of the page and each word's confidence; `usage.pages` (`undefined` when unreported) | before the call: the media type, size, URL, page selection, image and layout requests are ones the provider `accepts`, else `InvalidUserInputError`; after it: distinct pages, each among those asked for, with positions on the page and confidences from 0 to 1 |
| `SpeechModel` | `generate`, `stream` | `SpeechOptions`: `text`, `voice?`, `format?`, `sampleRate?` | `SpeechResponse`: `audio` (`Uint8Array`), `mediaType`, `usage.inputCharacters` (`undefined` when unreported); `stream` yields `Uint8Array` chunks | non-empty audio (`generate`); `stream` passes through, traced |
| `ImageModel` | `generate` | `ImageOptions`: `prompt`, `size?`, `format?`, `count?` | `ImageResponse`: `images` (`ImagePart`: `data` as bytes or base64 string, `mediaType`), `usage.inputTokens` (`undefined` when unreported) | at least one image, at most `count` |
| `ModerationModel` | `moderate` | `ModerationOptions`: `inputs` (each a string, or an array of `effect/ai` `Prompt.UserMessagePartEncoded` text / file parts screened as one input) | `ModerationResponse`: one `ModerationResult` (`isFlagged`, `categories`: category → score, `flags`: the provider's category → fired, or `undefined`) per input; `modelId` (the model that served the call, or `undefined`); `usage.inputTokens` (`undefined` when unreported) | one result per input, scores finite in `[0, 1]`; no inputs → empty response; an empty part list → `InvalidUserInputError` |
| `MultimodalEmbeddingModel` | `embed` | `EmbedOptions`: `inputs` (each an array of parts, made with `text`, `image` and `video`, that becomes one vector), `inputType?` (`"query"` or `"document"`) | `EmbedResponse`: `embeddings` (`effect/ai` `EmbeddingModel.EmbedResponse`s) in input order; `usage.inputTokens` (`undefined` when unreported) | before the call: every input has a part, and each image or video is of a kind, media type, size and source (bytes or URL) the provider `accepts`, else `InvalidUserInputError`; after it: one vector per input; no inputs → empty response |
| `Speaker` | `say` | `SayOptions`: `text`, `voice?`, `language?` | none: succeeds once the text has been said | empty or blank text → succeeds, provider not called |
| `Dictation` | `listen` (a `Stream`) | `ListenOptions`: `language?`, `interimResults?` | `effect/ai` `TranscriptionModel.SegmentUpdate`s: `id` (the phrase's index), `text`, `final` | `index` a whole number from 0; interim readings dropped unless `interimResults` |
| `VoiceConversionModel` | `convert` | `VoiceConversionOptions`: `audio` (`Uint8Array` or `Stream<Uint8Array>`), `targetVoice`, `format?` | `VoiceConversionResponse`: `audio`, `mediaType`, `usage.durationSeconds` (`undefined` when unreported) | non-empty audio |

A result that fails validation fails the call with an `AiError` whose reason is `InvalidOutputError`. Every operation runs in a span named `<Module>.<operation>` carrying `gen_ai.operation.name` (`rerank`, `classify`, `document_parsing`, `text_to_speech`, `image_generation`, `moderation`, `embeddings`, `speech_to_speech`); providers add the rest of the GenAI attributes (`AiProvider.annotateCurrentSpan`).

`ClassifierModel` and `ModerationModel` additionally export `fromLanguageModel`, an `Effect<Service, never, LanguageModel>` that backs the abstraction with **any** `LanguageModel` via structured-output prompting (`LanguageModel.generateObject`), running the model's output back through the same `make` validation path. `ClassifierModel.fromDecisionModel(labels)` is a `Layer` that backs a classifier with an `effect/ai` `DecisionModel` (Cloudflare's Clef, say): one `Classify` decision per input, its probabilities as the scores. Use `DecisionModel` directly for several questions about one input; use `ClassifierModel` when the question is a label set over a batch of texts.

## effect-ext tags, upstream and providers

| effect-ext tag | Nearest `effect/ai` module | Providers here |
| --- | --- | --- |
| `RerankerModel` | `EmbeddingModel` (same shape; upstream has no reranker) | `effect-ai-cohere`, `effect-ai-voyage`, `effect-ai-cloudflare` (`Cohere`, `WorkersAiRun`) |
| `ClassifierModel` | `DecisionModel` (`fromDecisionModel` adapts it) | `effect-ai-cohere`; any `LanguageModel` or `DecisionModel` through the adapters |
| `DocumentParseModel` | none (`LanguageModel` file parts are input only) | `effect-ai-mistral` (PDF, office documents, images; by page, with layout), `effect-ai-cloudflare` (`WorkersAiDocumentParseModel`: PDF, office documents, HTML, images; as one page), `effect-ai-cohere` (images) |
| `ModerationModel` | none | `effect-ai-cloudflare` (`OpenAiModeration`); any `LanguageModel` through `fromLanguageModel` |
| `MultimodalEmbeddingModel` | `EmbeddingModel` (same shape; upstream embeds strings only) | `effect-ai-cohere` (text and images), `effect-ai-voyage` (text, images and video) |
| `SpeechModel` | none (`TranscriptionModel` is the reverse) | `effect-ai-elevenlabs`, `effect-ai-cloudflare` (`WorkersAiRun`) |
| `ImageModel` | none (`LanguageModel` file parts are input only) | `effect-ai-cloudflare` (`WorkersAiRun`) |
| `VoiceConversionModel` | none | `effect-ai-elevenlabs` |
| `Speaker`, `Dictation` | `TranscriptionModel` (`Dictation` streams its `SegmentUpdate`s) | `effect-platform-browser` (`LiveSpeech`); for audio the application captures, `transcribeLive` over `effect-ai-elevenlabs` (`layerRealtime`) |

Were they to merge upstream, each module would become `effect/ai/<Module>`, the sibling of `EmbeddingModel`.

## Example

```ts
import { Effect } from "effect";
import { RerankerModel } from "@thomasfosterau/effect-ext";

// Consumers depend on the tag; a provider layer supplies it.
const program = Effect.gen(function* () {
  const reranker = yield* RerankerModel.RerankerModel;
  const response = yield* reranker.rerank({
    query: "best editor",
    documents: ["vim", "emacs", "nano"],
    topN: 2,
  });
  return response.results; // sorted by descending relevanceScore
});
```

Implementing the service in a provider: `make` takes the provider hook and returns the validated service.

```ts
import { Effect, Layer, Option } from "effect";
import * as RerankerModel from "@thomasfosterau/effect-ext/RerankerModel";

const KeywordReranker = Layer.effect(
  RerankerModel.RerankerModel,
  RerankerModel.make({
    rerank: ({ query, documents }) =>
      Effect.succeed({
        results: documents.map((document, index) => ({
          index,
          relevanceScore: document.includes(query) ? 1 : 0,
        })),
        usage: { inputTokens: undefined },
      }),
  }),
);
```

Backing a classifier with a language model:

```ts
import { Effect, Layer } from "effect";
import { LanguageModel } from "effect/ai";
import { ClassifierModel } from "@thomasfosterau/effect-ext";

declare const SomeLanguageModelLayer: Layer.Layer<LanguageModel.LanguageModel>;

const ClassifierLayer = Layer.effect(
  ClassifierModel.ClassifierModel,
  ClassifierModel.fromLanguageModel,
).pipe(Layer.provide(SomeLanguageModelLayer));
```

## `RerankerModel` moved

`RerankerModel` previously lived in `@thomasfosterau/effect-ai-gateway` (since renamed `@thomasfosterau/effect-ai-cloudflare`) — a reranker abstraction never belonged in a routing package. It lives here now: import it from `@thomasfosterau/effect-ext/RerankerModel` (it was `@thomasfosterau/effect-ai-ext/RerankerModel` until the two packages merged). The gateway kept a deprecated re-export through 0.4.x and removed it in 0.5.0, and `@thomasfosterau/effect-ai-cloudflare` exports no `RerankerModel` name; its Cohere reranker (`Cohere.makeReranker`) returns this module's `Service`.
