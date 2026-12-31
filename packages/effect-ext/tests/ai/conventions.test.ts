/**
 * The `effect/ai` 4.2 conventions every effect-ext AI tag shares: a `TypeId`
 * brand with an `isX` guard, module-level accessors, provider `metadata`
 * passed through to the response, and GenAI operation names on the spans.
 *
 * @module tests/ai/conventions
 */

import { describe, expect, it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Decision, DecisionModel } from "effect/ai";
import * as Record from "effect/Record";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import {
  ClassifierModel,
  DocumentParseModel,
  ImageModel,
  ModerationModel,
  MultimodalEmbeddingModel,
  RerankerModel,
  SpeechModel,
  VoiceConversionModel,
} from "@thomasfosterau/effect-ext";
import { recordingTracer } from "./helpers/effect";
import { MediaType } from "@thomasfosterau/effect-ext/Mime";

const metadata = { fake: { id: "req_1" } };

const reranker = RerankerModel.make({
  rerank: () =>
    Effect.succeed({
      results: [{ index: 0, relevanceScore: 0.5 }],
      usage: { inputTokens: undefined },
      metadata,
    }),
});

const classifier = ClassifierModel.make({
  classify: () =>
    Effect.succeed({
      classifications: [{ classes: [{ label: "positive", score: 0.9 }] }],
      usage: { inputTokens: undefined },
      metadata,
    }),
});

const moderation = ModerationModel.make({
  moderate: () =>
    Effect.succeed({
      results: [{ isFlagged: false, categories: { hate: 0.1 }, flags: undefined }],
      usage: { inputTokens: undefined },
      modelId: undefined,
      metadata,
    }),
});

const documentParse = DocumentParseModel.make({
  accepts: {
    mediaTypes: [MediaType.MediaType.make("text/plain")],
    acceptsUrls: false,
    selectsPages: false,
    returnsImages: false,
  },
  parse: () =>
    Effect.succeed({
      pages: [{ index: 0, markdown: "# Title", images: [] }],
      usage: { pages: undefined },
      metadata,
    }),
});

const multimodal = MultimodalEmbeddingModel.make({
  accepts: {},
  embed: () =>
    Effect.succeed({ results: [[0.1, 0.2]], usage: { inputTokens: undefined }, metadata }),
});

const speech = SpeechModel.make({
  generate: () =>
    Effect.succeed({
      audio: new Uint8Array([1]),
      mediaType: "audio/mpeg",
      usage: { inputCharacters: 5 },
      metadata,
    }),
  stream: () => Stream.make(new Uint8Array([1]), new Uint8Array([2])),
});

const image = ImageModel.make({
  generate: () =>
    Effect.succeed({
      images: [{ data: new Uint8Array([1]), mediaType: MediaType.MediaType.make("image/png") }],
      usage: { inputTokens: undefined },
      metadata,
    }),
});

const voiceConversion = VoiceConversionModel.make({
  convert: () =>
    Effect.succeed({
      audio: new Uint8Array([1]),
      mediaType: MediaType.MediaType.make("audio/mpeg"),
      usage: { durationSeconds: undefined },
      metadata,
    }),
});

const operationName = (
  spans: ReadonlyArray<{ readonly name: string; readonly attributes: Map<string, unknown> }>,
  name: string,
) =>
  Record.fromEntries(spans.find((span) => span.name === name)?.attributes ?? [])[
    "gen_ai.operation.name"
  ];

describe("AI tag conventions", () => {
  it.effect("brands every service made by make, and only those", () =>
    Effect.gen(function* () {
      expect(RerankerModel.isRerankerModel(yield* reranker)).toBe(true);
      expect(ClassifierModel.isClassifierModel(yield* classifier)).toBe(true);
      expect(ModerationModel.isModerationModel(yield* moderation)).toBe(true);
      expect(DocumentParseModel.isDocumentParseModel(yield* documentParse)).toBe(true);
      expect(MultimodalEmbeddingModel.isMultimodalEmbeddingModel(yield* multimodal)).toBe(true);
      expect(SpeechModel.isSpeechModel(yield* speech)).toBe(true);
      expect(ImageModel.isImageModel(yield* image)).toBe(true);
      expect(VoiceConversionModel.isVoiceConversionModel(yield* voiceConversion)).toBe(true);
      expect(RerankerModel.isRerankerModel(yield* classifier)).toBe(false);
      expect(SpeechModel.isSpeechModel({ generate: () => undefined })).toBe(false);
    }),
  );

  it.effect("accessors call the service in context, pass metadata through and name the span", () =>
    Effect.gen(function* () {
      const { tracer, spans } = recordingTracer();
      const run = <A, E, Rq>(effect: Effect.Effect<A, E, Rq>) =>
        effect.pipe(Effect.provideService(Tracer.Tracer, tracer));

      const reranked = yield* run(
        RerankerModel.rerank({ query: "q", documents: ["a"] }).pipe(
          Effect.provideServiceEffect(RerankerModel.RerankerModel, reranker),
        ),
      );
      const classified = yield* run(
        ClassifierModel.classify({ inputs: ["great"] }).pipe(
          Effect.provideServiceEffect(ClassifierModel.ClassifierModel, classifier),
        ),
      );
      const moderated = yield* run(
        ModerationModel.moderate({ inputs: ["hello"] }).pipe(
          Effect.provideServiceEffect(ModerationModel.ModerationModel, moderation),
        ),
      );
      const parsed = yield* run(
        DocumentParseModel.parse({
          document: {
            data: new Uint8Array([1]),
            mediaType: MediaType.MediaType.make("text/plain"),
          },
        }).pipe(Effect.provideServiceEffect(DocumentParseModel.DocumentParseModel, documentParse)),
      );
      const embedded = yield* run(
        MultimodalEmbeddingModel.embed({ inputs: [[MultimodalEmbeddingModel.text("a")]] }).pipe(
          Effect.provideServiceEffect(
            MultimodalEmbeddingModel.MultimodalEmbeddingModel,
            multimodal,
          ),
        ),
      );
      const spoken = yield* run(
        SpeechModel.generate({ text: "hello" }).pipe(
          Effect.provideServiceEffect(SpeechModel.SpeechModel, speech),
        ),
      );
      const streamed = yield* run(
        Stream.runCollect(SpeechModel.stream({ text: "hello" })).pipe(
          Effect.provideServiceEffect(SpeechModel.SpeechModel, speech),
        ),
      );
      const drawn = yield* run(
        ImageModel.generate({ prompt: "a cat" }).pipe(
          Effect.provideServiceEffect(ImageModel.ImageModel, image),
        ),
      );
      const converted = yield* run(
        VoiceConversionModel.convert({ audio: new Uint8Array([1]), targetVoice: "v" }).pipe(
          Effect.provideServiceEffect(VoiceConversionModel.VoiceConversionModel, voiceConversion),
        ),
      );

      expect(reranked.metadata).toEqual(metadata);
      expect(classified.metadata).toEqual(metadata);
      expect(moderated.metadata).toEqual(metadata);
      expect(parsed.metadata).toEqual(metadata);
      expect(embedded.metadata).toEqual(metadata);
      expect(spoken.metadata).toEqual(metadata);
      expect(drawn.metadata).toEqual(metadata);
      expect(converted.metadata).toEqual(metadata);
      expect(streamed).toHaveLength(2);

      expect(operationName(spans, "RerankerModel.rerank")).toBe("rerank");
      expect(operationName(spans, "ClassifierModel.classify")).toBe("classify");
      expect(operationName(spans, "ModerationModel.moderate")).toBe("moderation");
      expect(operationName(spans, "DocumentParseModel.parse")).toBe("document_parsing");
      expect(operationName(spans, "MultimodalEmbeddingModel.embed")).toBe("embeddings");
      expect(operationName(spans, "SpeechModel.generate")).toBe("text_to_speech");
      expect(operationName(spans, "SpeechModel.stream")).toBe("text_to_speech");
      expect(operationName(spans, "ImageModel.generate")).toBe("image_generation");
      expect(operationName(spans, "VoiceConversionModel.convert")).toBe("speech_to_speech");
    }),
  );
});

const decided: Array<unknown> = [];
const instructions: Array<Decision.Description> = [];

const decisionClassifier = ClassifierModel.fromDecisionModel(["spam", "ham"]).pipe(
  Layer.provide(
    Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: (options) =>
          Effect.sync(() => {
            decided.push(options.state);
            instructions.push(options.decisions["label"]?.instructions ?? "");
            return {
              answers: {
                label: {
                  _tag: "Classify",
                  label: "spam",
                  probabilities: { spam: 0.8, ham: 0.2 },
                },
              },
              usage: { inputTokens: options.state === "quiet" ? undefined : 3, outputTokens: 1 },
            };
          }),
      }),
    ),
  ),
);

layer(decisionClassifier)("ClassifierModel.fromDecisionModel", (test) => {
  test.effect("asks one decision per input and maps the probabilities", () =>
    Effect.gen(function* () {
      decided.length = 0;
      const response = yield* ClassifierModel.classify({ inputs: ["a", "b"] });
      expect(decided).toEqual(["a", "b"]);
      expect(response.classifications).toHaveLength(2);
      expect(response.classifications[0]?.classes).toEqual([
        { label: "spam", score: 0.8 },
        { label: "ham", score: 0.2 },
      ]);
      expect(response.usage.inputTokens).toBe(6);
    }),
  );

  test.effect("refuses fewer than two labels as invalid input", () =>
    Effect.gen(function* () {
      const error = yield* ClassifierModel.classify({ inputs: ["a"], labels: ["spam"] }).pipe(
        Effect.flip,
      );
      expect(error.reason._tag).toBe("InvalidUserInputError");
    }),
  );

  test.effect("adds examples to the instructions and leaves unreported usage undefined", () =>
    Effect.gen(function* () {
      instructions.length = 0;
      const response = yield* ClassifierModel.classify({
        inputs: ["quiet"],
        examples: [{ text: "Buy now", label: "spam" }],
      });
      expect(instructions[0]).toContain('- "Buy now" => spam');
      expect(response.usage.inputTokens).toBeUndefined();
    }),
  );
});

describe("RerankerModel documents", () => {
  it.effect("sends the text and carries the caller's ids back", () =>
    Effect.gen(function* () {
      const sent: Array<ReadonlyArray<string>> = [];
      const model = yield* RerankerModel.make({
        rerank: ({ documents }) =>
          Effect.sync(() => {
            sent.push(documents);
            return {
              results: [
                { index: 1, relevanceScore: 0.9 },
                { index: 0, relevanceScore: 0.1 },
              ],
              usage: { inputTokens: undefined },
            };
          }),
      });
      const response = yield* model.rerank({
        query: "q",
        documents: ["plain", { text: "with id", id: "doc-2" }],
      });
      expect(sent).toEqual([["plain", "with id"]]);
      expect(response.results.map((result) => [result.index, result.id])).toEqual([
        [1, "doc-2"],
        [0, undefined],
      ]);
    }),
  );
});
