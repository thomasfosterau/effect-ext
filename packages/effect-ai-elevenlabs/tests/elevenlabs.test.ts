/**
 * Unit tests for the ElevenLabs Effect AI provider (`src/ElevenLabsClient.ts`
 * and the three `effect-ext` model implementations).
 *
 * The network is stubbed at `FetchHttpClient.Fetch` — the same technique the
 * mistral provider tests use. Each stub captures the outgoing request (URL,
 * `xi-api-key` header, `output_format` query, body) and returns a canned
 * ElevenLabs response: raw audio bytes, a chunked audio `ReadableStream`, or a
 * Scribe JSON transcript, so the tests exercise request construction, the
 * binary/streaming/multipart paths, and response mapping without the network.
 *
 * Two behaviours specific to this streaming-audio provider are proven
 * directly:
 *   - **backpressure** — a pull-counting `ReadableStream` shows that consuming
 *     only part of a TTS stream does not drain the whole HTTP body;
 *   - **interruption** — interrupting the consuming Effect aborts the in-flight
 *     request (its `AbortSignal` fires) and cancels the response body stream.
 *
 * @module tests/elevenlabs
 */

import { assert, describe, expect, layer } from "@effect/vitest";
import { SpeechModel, VoiceConversionModel } from "@thomasfosterau/effect-ext";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import { AiError, TranscriptionModel } from "effect/ai";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import {
  ElevenLabsClient,
  ElevenLabsSpeechModel,
  ElevenLabsTranscriptionModel,
  ElevenLabsVoiceConversionModel,
} from "@thomasfosterau/effect-ai-elevenlabs";
import { expectFailureInstanceOf, recordingTracer } from "./helpers/effect";

// ── Fetch stubbing ────────────────────────────────────────────────────

interface Captured {
  readonly url: string;
  readonly method: string;
  readonly apiKey: Option.Option<string>;
  readonly contentType: Option.Option<string>;
  readonly outputFormat: Option.Option<string>;
  readonly request: Request;
  readonly signal: Option.Option<AbortSignal>;
}

const makeFetch = (respond: (captured: Captured) => Response) => {
  const calls: Array<Captured> = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const captured: Captured = {
      url: request.url,
      method: request.method,
      apiKey: Option.fromNullishOr(request.headers.get("xi-api-key")),
      contentType: Option.fromNullishOr(request.headers.get("content-type")),
      outputFormat: Option.fromNullishOr(url.searchParams.get("output_format")),
      request: request.clone(),
      signal: Option.fromNullishOr(init?.signal),
    };
    calls.push(captured);
    return respond(captured);
  };
  return { calls, fetch };
};

/** The request the stub captured first, failing the test when none was sent. */
const firstRequest = (calls: ReadonlyArray<Captured>): Request => {
  const call = calls[0];
  assert(call !== undefined, "expected a captured request");
  return call.request;
};

/** Reads a captured body (`json()`, `formData()`, …); an unreadable one fails the test. */
const readBody = <A>(read: () => Promise<A>) =>
  Effect.tryPromise({
    try: read,
    catch: (cause) => new Cause.UnknownError(cause, "unreadable request body"),
  });

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** The first request's body, decoded as a JSON object. */
const readJsonBody = (calls: ReadonlyArray<Captured>) =>
  readBody(() => firstRequest(calls).text()).pipe(
    Effect.flatMap(
      Schema.decodeEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json))),
    ),
  );

// `None` omits the content-type header entirely (undici adds none for a byte body).
const audioResponse = (
  bytes: Uint8Array,
  contentType: Option.Option<string> = Option.some("audio/mpeg"),
): Response =>
  new Response(new Uint8Array(bytes), {
    status: 200,
    headers: Option.match(contentType, {
      onNone: () => ({}),
      onSome: (type) => ({ "content-type": type }),
    }),
  });

const jsonResponse = (body: Schema.Json, status = 200): Response => Response.json(body, { status });

const bytes = (...values: ReadonlyArray<number>): Uint8Array => Uint8Array.from(values);

// ── Layers ────────────────────────────────────────────────────────────

const clientLayer = (apiKey = "test-key") =>
  ElevenLabsClient.layer({ apiKey: Redacted.make(apiKey) }).pipe(
    Layer.provide(FetchHttpClient.layer),
  );

const speechLayer = (settings?: ElevenLabsSpeechModel.Settings) =>
  ElevenLabsSpeechModel.layer(settings).pipe(Layer.provide(clientLayer()));

const transcriptionLayer = (settings?: ElevenLabsTranscriptionModel.Settings) =>
  ElevenLabsTranscriptionModel.layer(settings).pipe(Layer.provide(clientLayer()));

const voiceConversionLayer = (settings?: ElevenLabsVoiceConversionModel.Settings) =>
  ElevenLabsVoiceConversionModel.layer(settings).pipe(Layer.provide(clientLayer()));

const generate = (options: SpeechModel.SpeechOptions) =>
  Effect.flatMap(SpeechModel.SpeechModel, (model) => model.generate(options));

// ── Text-to-speech (one-shot) ─────────────────────────────────────────

describe("ElevenLabsSpeechModel.generate", () => {
  layer(speechLayer({ voiceId: "voice_1", modelId: "eleven_multilingual_v2" }))((test) => {
    test.effect("posts to the text-to-speech endpoint with xi-api-key and decodes the audio", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(1, 2, 3, 4)));

        const response = yield* generate({ text: "hello world" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls).toHaveLength(1);
        expect(calls[0]?.url).toBe("https://api.elevenlabs.io/v1/text-to-speech/voice_1");
        expect(calls[0]?.method).toBe("POST");
        expect(calls[0]?.apiKey).toEqual(Option.some("test-key"));

        const body = yield* readJsonBody(calls);
        expect(body.text).toBe("hello world");
        expect(body.model_id).toBe("eleven_multilingual_v2");

        expect(Array.from(response.audio)).toEqual([1, 2, 3, 4]);
        expect(response.mediaType).toBe("audio/mpeg");
        expect(response.usage.inputCharacters).toStrictEqual("hello world".length);
      }),
    );
  });

  layer(
    speechLayer({
      voiceId: "default_voice",
      voiceSettings: { stability: 0.4, similarity_boost: 0.8 },
    }),
  )((test) => {
    test.effect("sends voice settings and a per-call voice override", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(9)));

        yield* generate({ text: "hi", voice: "override_voice" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.url).toBe("https://api.elevenlabs.io/v1/text-to-speech/override_voice");
        const body = yield* readJsonBody(calls);
        expect(body.voice_settings).toEqual({ stability: 0.4, similarity_boost: 0.8 });
      }),
    );
  });

  layer(speechLayer({ voiceId: "voice_1" }))((test) => {
    test.effect("derives output_format from neutral format + sampleRate and its media type", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(1), Option.none()));

        const response = yield* generate({ text: "hi", format: "pcm", sampleRate: 24000 }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.outputFormat).toEqual(Option.some("pcm_24000"));
        // No content-type header on the response → media type derived from format.
        expect(response.mediaType).toBe("audio/pcm");
      }),
    );

    test.effect("sends no output_format for a bare mp3 and falls back to the mpeg media type", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(1), Option.none()));

        const response = yield* generate({ text: "hi", format: "mp3" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.outputFormat).toEqual(Option.none());
        expect(response.mediaType).toBe("audio/mpeg");
      }),
    );
  });

  layer(speechLayer({ voiceId: "v" }))((test) => {
    test.effect("derives mp3_<rate>_128 from an mp3 format with a sample rate", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(1)));

        yield* generate({ text: "hi", format: "mp3", sampleRate: 22050 }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.outputFormat).toEqual(Option.some("mp3_22050_128"));
      }),
    );

    test.effect("uses the bare codec when no sample rate is given", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(1), Option.none()));

        const response = yield* generate({ text: "hi", format: "ulaw" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.outputFormat).toEqual(Option.some("ulaw"));
        expect(response.mediaType).toBe("audio/basic");
      }),
    );

    test.effect("omits optional body fields that are not configured", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(1)));

        yield* generate({ text: "hi" }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(yield* readBody(() => firstRequest(calls).json())).toEqual({ text: "hi" });
      }),
    );
  });

  layer(speechLayer({ voiceId: "v", outputFormat: "mp3_22050_32" }))((test) => {
    test.effect("passes an explicit model output_format through unchanged", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(1)));

        yield* generate({ text: "hi" }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.outputFormat).toEqual(Option.some("mp3_22050_32"));
      }),
    );
  });

  layer(speechLayer())((test) => {
    test.effect("fails with an AiError when no voice id is available", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => audioResponse(bytes(1)));

        yield* expectFailureInstanceOf(
          Effect.flatMap(SpeechModel.SpeechModel, (model) => model.generate({ text: "hi" })).pipe(
            Effect.provideService(FetchHttpClient.Fetch, fetch),
          ),
          AiError.AiError,
        );
      }),
    );

    test.effect("maps a 429 to a RateLimitError with its Retry-After delay", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          Response.json(
            { detail: "rate limited" },
            { status: 429, headers: { "retry-after": "7" } },
          ),
        );

        const failure = yield* expectFailureInstanceOf(
          Effect.flatMap(SpeechModel.SpeechModel, (model) =>
            model.generate({ text: "hi", voice: "v" }),
          ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
          AiError.AiError,
        );
        expect(failure.reason._tag).toBe("RateLimitError");
        expect(failure.retryAfter && Duration.toSeconds(failure.retryAfter)).toBe(7);
      }),
    );

    test.effect("rejects an empty audio buffer via the abstraction's validation", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => audioResponse(new Uint8Array(0)));

        yield* expectFailureInstanceOf(
          Effect.flatMap(SpeechModel.SpeechModel, (model) =>
            model.generate({ text: "hi", voice: "v" }),
          ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
          AiError.AiError,
        );
      }),
    );
  });

  const keylessClient = ElevenLabsClient.layer({}).pipe(Layer.provide(FetchHttpClient.layer));
  layer(ElevenLabsSpeechModel.layer().pipe(Layer.provide(keylessClient)))((test) => {
    test.effect("omits the xi-api-key header when constructed without a key", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(1)));

        yield* Effect.flatMap(SpeechModel.SpeechModel, (model) =>
          model.generate({ text: "hi", voice: "v" }),
        ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.apiKey).toEqual(Option.none());
      }),
    );
  });
});

// ── Text-to-speech (streaming) ────────────────────────────────────────

/**
 * A pull-based audio `ReadableStream` that enqueues one chunk per consumer
 * pull and records how many pulls happened and whether it was cancelled — the
 * instrument for the backpressure and interruption assertions.
 */
const makeChunkedStream = (chunks: ReadonlyArray<Uint8Array>) => {
  const state = { pulled: 0, cancelled: false };
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.pulled += 1;
      const chunk = chunks[index];
      if (chunk !== undefined) {
        controller.enqueue(chunk);
        index += 1;
      } else {
        controller.close();
      }
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { body, state };
};

layer(speechLayer())("ElevenLabsSpeechModel.stream", (test) => {
  test.effect("posts to the /stream endpoint and yields the audio as multiple chunks", () =>
    Effect.gen(function* () {
      const chunks = [bytes(1, 1), bytes(2, 2), bytes(3, 3)];
      const { body } = makeChunkedStream(chunks);
      const { calls, fetch } = makeFetch(
        () => new Response(body, { status: 200, headers: { "content-type": "audio/mpeg" } }),
      );

      const received = yield* Effect.flatMap(SpeechModel.SpeechModel, (model) =>
        Stream.runCollect(model.stream({ text: "hi", voice: "v" })),
      ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

      expect(calls[0]?.url).toBe("https://api.elevenlabs.io/v1/text-to-speech/v/stream");
      // Proven multiple chunks (not one coalesced buffer).
      expect(received.length).toBeGreaterThanOrEqual(2);
      const flat = received.flatMap((chunk) => Array.from(chunk));
      expect(flat).toEqual([1, 1, 2, 2, 3, 3]);
    }),
  );

  test.effect("fails the stream with an AiError when no voice id is available", () =>
    Effect.gen(function* () {
      const { fetch } = makeFetch(() => audioResponse(bytes(1)));

      yield* expectFailureInstanceOf(
        Effect.flatMap(SpeechModel.SpeechModel, (model) =>
          Stream.runDrain(model.stream({ text: "hi" })),
        ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
        AiError.AiError,
      );
    }),
  );

  test.effect("respects backpressure — a partial consumer does not drain the whole body", () =>
    Effect.gen(function* () {
      const chunks = Array.from({ length: 8 }, (_, index) => bytes(index));
      const { body, state } = makeChunkedStream(chunks);
      const { fetch } = makeFetch(
        () => new Response(body, { status: 200, headers: { "content-type": "audio/mpeg" } }),
      );

      const received = yield* Effect.flatMap(SpeechModel.SpeechModel, (model) =>
        Stream.runCollect(Stream.take(model.stream({ text: "hi", voice: "v" }), 2)),
      ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

      expect(received.length).toBe(2);
      // The source was never fully pulled: backpressure held, no unbounded buffering.
      expect(state.pulled).toBeLessThan(chunks.length);
      // Ending consumption early cancelled the underlying HTTP body stream.
      expect(state.cancelled).toBe(true);
    }),
  );

  test.effect("aborts the in-flight HTTP stream when the consuming Effect is interrupted", () =>
    Effect.gen(function* () {
      const state = { pulled: 0, cancelled: false };
      const first = bytes(7, 7, 7);
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          state.pulled += 1;
          if (state.pulled === 1) {
            controller.enqueue(first);
            return undefined;
          }
          // Keep the body open indefinitely so the consumer blocks until interrupted.
          return new Promise<void>(() => {});
        },
        cancel() {
          state.cancelled = true;
        },
      });
      const { calls, fetch } = makeFetch(
        () => new Response(body, { status: 200, headers: { "content-type": "audio/mpeg" } }),
      );

      const signal = yield* Effect.gen(function* () {
        const latch = yield* Deferred.make<void>();
        const model = yield* SpeechModel.SpeechModel;
        const fiber = yield* Effect.forkChild(
          model.stream({ text: "hi", voice: "v" }).pipe(
            Stream.tap(() => Deferred.succeed(latch, undefined)),
            Stream.runDrain,
          ),
        );
        yield* Deferred.await(latch);
        yield* Fiber.interrupt(fiber);

        return calls[0]?.signal ?? Option.none();
      }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

      // Interrupting the Effect aborted the in-flight HTTP request…
      expect(Option.map(signal, (aborted) => aborted.aborted)).toEqual(Option.some(true));
      // …and cancelled the response body stream.
      expect(state.cancelled).toBe(true);
    }),
  );
});

// ── Speech-to-text (Scribe) ───────────────────────────────────────────

const scribeResponse = (over?: Record<string, Schema.Json>) => ({
  language_code: "en",
  language_probability: 0.99,
  text: "hello world",
  words: [
    { text: "hello", start: 0, end: 0.5, type: "word" },
    { text: " ", start: 0.5, end: 0.5, type: "spacing" },
    { text: "world", start: 0.5, end: 1.0, type: "word" },
  ],
  ...over,
});

const recording = (data: Uint8Array | string | URL, mediaType = "audio/mpeg") => ({
  audio: { mediaType, data },
});

layer(transcriptionLayer())("ElevenLabsTranscriptionModel.transcribe", (test) => {
  test.effect("uploads audio as multipart and maps the transcript, segments and language", () =>
    Effect.gen(function* () {
      const { calls, fetch } = makeFetch(() => jsonResponse(scribeResponse()));

      const response = yield* TranscriptionModel.transcribe(recording(bytes(1, 2, 3))).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(calls[0]?.url).toBe("https://api.elevenlabs.io/v1/speech-to-text");
      expect(calls[0]?.apiKey).toEqual(Option.some("test-key"));
      expect(Option.getOrElse(calls[0]?.contentType ?? Option.none(), () => "")).toMatch(
        /^multipart\/form-data/,
      );

      const form = yield* readBody(() => firstRequest(calls).formData());
      expect(form.get("model_id")).toBe("scribe_v3");
      const file = form.get("file");
      assert.instanceOf(file, Blob);
      expect(file.type).toBe("audio/mpeg");
      // Options left undefined are omitted, never sent as the string "undefined".
      expect(form.has("cloud_storage_url")).toBe(false);
      expect(form.has("language_code")).toBe(false);
      expect(form.has("timestamps_granularity")).toBe(false);
      expect(form.has("diarize")).toBe(false);
      expect(form.has("tag_audio_events")).toBe(false);

      expect(response.text).toBe("hello world");
      expect(response.language).toBe("en");
      // Only spoken `word` tokens become segments (the spacing token is dropped).
      expect(response.segments?.map((segment) => segment.text)).toStrictEqual(["hello", "world"]);
      expect(response.segments?.[0]?.start).toStrictEqual(Duration.zero);
      expect(response.segments?.[0]?.end).toStrictEqual(Duration.millis(500));
      expect(response.duration).toStrictEqual(Duration.seconds(1));
      expect(response.usage.audioDuration).toStrictEqual(Duration.seconds(1));
    }),
  );

  test.effect("leaves segments and duration unset for a transcript with no timed words", () =>
    Effect.gen(function* () {
      const { fetch } = makeFetch(() =>
        jsonResponse({
          text: "hi",
          words: [
            { text: "hi", type: "word" },
            { text: "[laughs]", type: "audio_event", start: 0 },
          ],
        }),
      );

      const response = yield* TranscriptionModel.transcribe(recording(bytes(1))).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(response.text).toBe("hi");
      expect(response.segments).toBeUndefined();
      expect(response.duration).toBeUndefined();
      expect(response.usage.audioDuration).toBeUndefined();
    }),
  );

  test.effect("decodes a base64 recording into the upload", () =>
    Effect.gen(function* () {
      const { calls, fetch } = makeFetch(() => jsonResponse(scribeResponse()));

      yield* TranscriptionModel.transcribe({ ...recording("AQIDBA=="), language: "fr" }).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      const form = yield* readBody(() => firstRequest(calls).formData());
      const file = form.get("file");
      assert.instanceOf(file, Blob);
      expect(Array.from(new Uint8Array(yield* readBody(() => file.arrayBuffer())))).toEqual([
        1, 2, 3, 4,
      ]);
      // The per-call language overrides the model default.
      expect(form.get("language_code")).toBe("fr");
    }),
  );

  test.effect("passes a URL recording as cloud_storage_url, uploading no file", () =>
    Effect.gen(function* () {
      const { calls, fetch } = makeFetch(() => jsonResponse(scribeResponse()));

      yield* TranscriptionModel.transcribe(
        recording(new URL("https://storage.example/call.mp3")),
      ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

      const form = yield* readBody(() => firstRequest(calls).formData());
      expect(form.get("cloud_storage_url")).toBe("https://storage.example/call.mp3");
      expect(form.has("file")).toBe(false);
    }),
  );

  test.effect("refuses invalid base64 with an InvalidUserInputError, before any request", () =>
    Effect.gen(function* () {
      const { calls, fetch } = makeFetch(() => jsonResponse(scribeResponse()));

      const error = yield* expectFailureInstanceOf(
        TranscriptionModel.transcribe(recording("not base64!")).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );
      expect(error.reason._tag).toBe("InvalidUserInputError");
      expect(calls).toHaveLength(0);
    }),
  );

  test.effect("fails transcribeLive, which needs layerRealtime", () =>
    Effect.gen(function* () {
      const error = yield* expectFailureInstanceOf(
        Stream.runDrain(
          TranscriptionModel.transcribeLive({
            audio: Stream.empty,
            format: { encoding: "pcm16", sampleRate: 16000, channels: 1 },
          }),
        ),
        AiError.AiError,
      );
      expect(error.reason._tag).toBe("InvalidUserInputError");
    }),
  );

  test.effect("maps a transcript body that is not JSON at all to an InvalidOutputError", () =>
    Effect.gen(function* () {
      const { fetch } = makeFetch(
        () =>
          new Response("not json", {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      );

      const error = yield* expectFailureInstanceOf(
        TranscriptionModel.transcribe(recording(bytes(1))).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );
      expect(error.reason._tag).toBe("InvalidOutputError");
    }),
  );

  test.effect("maps a transcript body that does not decode to an AiError", () =>
    Effect.gen(function* () {
      const { fetch } = makeFetch(() => jsonResponse({ text: 42 }));

      const error = yield* expectFailureInstanceOf(
        TranscriptionModel.transcribe(recording(bytes(1))).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );
      expect(error.reason._tag).toBe("InvalidOutputError");
    }),
  );

  test.effect("maps a non-2xx status to an AiError", () =>
    Effect.gen(function* () {
      const { fetch } = makeFetch(() => jsonResponse({ detail: "bad audio" }, 422));

      yield* expectFailureInstanceOf(
        TranscriptionModel.transcribe(recording(bytes(1))).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        ),
        AiError.AiError,
      );
    }),
  );
});

// ── Speech-to-speech (voice conversion) ───────────────────────────────

describe("ElevenLabsVoiceConversionModel.convert", () => {
  layer(voiceConversionLayer({ modelId: "eleven_multilingual_sts_v2" }))((test) => {
    test.effect("uploads source audio as multipart and returns the re-voiced audio", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(5, 6, 7)));

        const response = yield* Effect.flatMap(VoiceConversionModel.VoiceConversionModel, (model) =>
          model.convert({ audio: bytes(1, 2), targetVoice: "target_voice" }),
        ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.url).toBe("https://api.elevenlabs.io/v1/speech-to-speech/target_voice");
        expect(calls[0]?.apiKey).toEqual(Option.some("test-key"));
        expect(Option.getOrElse(calls[0]?.contentType ?? Option.none(), () => "")).toMatch(
          /^multipart\/form-data/,
        );

        const form = yield* readBody(() => firstRequest(calls).formData());
        expect(form.get("model_id")).toBe("eleven_multilingual_sts_v2");
        expect(form.get("audio")).toBeInstanceOf(Blob);
        // Options left undefined are omitted, never sent as the string "undefined".
        expect(form.has("seed")).toBe(false);
        expect(form.has("voice_settings")).toBe(false);
        expect(form.has("remove_background_noise")).toBe(false);

        expect(Array.from(response.audio)).toEqual([5, 6, 7]);
        expect(response.mediaType).toBe("audio/mpeg");
      }),
    );

    test.effect("collects a streamed source into one upload", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(5)));

        yield* Effect.flatMap(VoiceConversionModel.VoiceConversionModel, (model) =>
          model.convert({
            audio: Stream.fromIterable([bytes(1, 2), bytes(3, 4)]),
            targetVoice: "target_voice",
          }),
        ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        const form = yield* readBody(() => firstRequest(calls).formData());
        const audio = form.get("audio");
        assert.instanceOf(audio, Blob);
        expect(Array.from(new Uint8Array(yield* readBody(() => audio.arrayBuffer())))).toEqual([
          1, 2, 3, 4,
        ]);
      }),
    );
  });

  layer(voiceConversionLayer({ voiceSettings: { stability: 0.3 } }))((test) => {
    test.effect("threads an explicit output_format query and encodes voice settings", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(1)));

        yield* Effect.flatMap(VoiceConversionModel.VoiceConversionModel, (model) =>
          model.convert({ audio: bytes(1), targetVoice: "v", format: "mp3_44100_128" }),
        ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.outputFormat).toEqual(Option.some("mp3_44100_128"));
        const form = yield* readBody(() => firstRequest(calls).formData());
        expect(form.get("voice_settings")).toBe(encodeJson({ stability: 0.3 }));
      }),
    );
  });

  layer(voiceConversionLayer())((test) => {
    test.effect.each([
      ["ulaw_8000", "audio/basic"],
      ["alaw_8000", "audio/x-alaw-basic"],
      ["opus_48000_64", "audio/opus"],
      ["wav_44100", "audio/wav"],
      ["pcm_16000", "audio/pcm"],
      ["flac_44100", "application/octet-stream"],
    ])(
      "derives the media type from output_format %s when the response has no content type",
      ([format, mediaType]) =>
        Effect.gen(function* () {
          const { fetch } = makeFetch(() => audioResponse(bytes(1), Option.none()));

          const response = yield* Effect.flatMap(
            VoiceConversionModel.VoiceConversionModel,
            (model) => model.convert({ audio: bytes(1), targetVoice: "v", format }),
          ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

          expect(response.mediaType).toBe(mediaType);
        }),
    );
  });

  layer(voiceConversionLayer())((test) => {
    test.effect("maps a non-2xx status to an AiError", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => jsonResponse({ detail: "unknown voice" }, 404));

        yield* expectFailureInstanceOf(
          Effect.flatMap(VoiceConversionModel.VoiceConversionModel, (model) =>
            model.convert({ audio: bytes(1), targetVoice: "v" }),
          ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
          AiError.AiError,
        );
      }),
    );
  });
});

// ── Client — BYOK routing and middleware ──────────────────────────────

/** A fetch stub that rejects, simulating a transport-level failure. */
const networkDownFetch: typeof globalThis.fetch = async () => {
  throw new TypeError("network down");
};

describe("ElevenLabsClient", () => {
  const configClient = ElevenLabsClient.layerConfig({
    apiKey: Config.succeed(Redacted.make("cfg-key")),
    apiUrl: Config.succeed("https://gateway.example/eleven"),
  }).pipe(Layer.provide(FetchHttpClient.layer));
  layer(ElevenLabsSpeechModel.layer().pipe(Layer.provide(configClient)))((test) => {
    test.effect("routes through the apiUrl override (BYOK) from a Config-driven layer", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(1)));

        yield* Effect.flatMap(SpeechModel.SpeechModel, (model) =>
          model.generate({ text: "hi", voice: "v" }),
        ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.url).toBe("https://gateway.example/eleven/v1/text-to-speech/v");
        expect(calls[0]?.apiKey).toEqual(Option.some("cfg-key"));
      }),
    );
  });

  const transformedClient = ElevenLabsClient.layer({
    apiKey: Redacted.make("k"),
    transformClient: (httpClient) =>
      HttpClient.mapRequest(httpClient, HttpClientRequest.setHeader("x-test", "1")),
  }).pipe(Layer.provide(FetchHttpClient.layer));
  layer(ElevenLabsSpeechModel.layer().pipe(Layer.provide(transformedClient)))((test) => {
    test.effect("applies a transformClient to outgoing requests", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => audioResponse(bytes(1)));

        yield* Effect.flatMap(SpeechModel.SpeechModel, (model) =>
          model.generate({ text: "hi", voice: "v" }),
        ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.request.headers.get("x-test")).toBe("1");
      }),
    );
  });

  layer(speechLayer())((test) => {
    test.effect("records the API key header redacted when headers are traced", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => audioResponse(bytes(1)));
        const { tracer, spans } = recordingTracer();

        yield* Effect.flatMap(SpeechModel.SpeechModel, (model) =>
          model.generate({ text: "hi", voice: "v" }),
        ).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
          Effect.provideService(HttpClient.TracerHeaderFilter, () => true),
          Effect.provideService(Tracer.Tracer, tracer),
        );

        const attributes = spans.map((span) =>
          span.attributes.get("http.request.header.xi-api-key"),
        );
        expect(attributes).toContain("<redacted>");
        expect(attributes).not.toContain("test-key");
      }),
    );

    test.effect("maps a transport failure to an AiError", () =>
      expectFailureInstanceOf(
        Effect.flatMap(SpeechModel.SpeechModel, (model) =>
          model.generate({ text: "hi", voice: "v" }),
        ).pipe(Effect.provideService(FetchHttpClient.Fetch, networkDownFetch)),
        AiError.AiError,
      ),
    );
  });
});

// ── Telemetry ─────────────────────────────────────────────────────────

const genAIAttributes = (
  spans: ReadonlyArray<{ readonly attributes: Map<string, unknown> }>,
  operation: string,
) =>
  Record.fromEntries(
    spans.find((span) => span.attributes.get("gen_ai.operation.name") === operation)?.attributes ??
      [],
  );

describe("ElevenLabs telemetry", () => {
  layer(speechLayer({ voiceId: "voice_1", modelId: "eleven_multilingual_v2" }))((test) => {
    test.effect("writes the text-to-speech attributes on a generate span", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => audioResponse(bytes(1)));
        const { tracer, spans } = recordingTracer();

        yield* generate({ text: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
          Effect.provideService(Tracer.Tracer, tracer),
        );

        expect(genAIAttributes(spans, "text_to_speech")).toMatchObject({
          "gen_ai.provider.name": "elevenlabs",
          "gen_ai.request.model": "eleven_multilingual_v2",
        });
      }),
    );

    test.effect("writes the text-to-speech attributes on a stream span", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => audioResponse(bytes(1)));
        const { tracer, spans } = recordingTracer();

        yield* Effect.flatMap(SpeechModel.SpeechModel, (model) =>
          Stream.runDrain(model.stream({ text: "hi" })),
        ).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
          Effect.provideService(Tracer.Tracer, tracer),
        );

        expect(genAIAttributes(spans, "text_to_speech")).toMatchObject({
          "gen_ai.provider.name": "elevenlabs",
        });
      }),
    );
  });

  layer(transcriptionLayer())((test) => {
    test.effect("writes the speech-to-text attributes with the default model", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => jsonResponse(scribeResponse()));
        const { tracer, spans } = recordingTracer();

        yield* TranscriptionModel.transcribe(recording(bytes(1))).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
          Effect.provideService(Tracer.Tracer, tracer),
        );

        expect(genAIAttributes(spans, "speech_to_text")).toMatchObject({
          "gen_ai.provider.name": "elevenlabs",
          "gen_ai.request.model": "scribe_v3",
        });
      }),
    );
  });

  layer(voiceConversionLayer({ modelId: "eleven_multilingual_sts_v2" }))((test) => {
    test.effect("writes the speech-to-speech attributes", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => audioResponse(bytes(1)));
        const { tracer, spans } = recordingTracer();

        yield* Effect.flatMap(VoiceConversionModel.VoiceConversionModel, (model) =>
          model.convert({ audio: bytes(1), targetVoice: "target_voice" }),
        ).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
          Effect.provideService(Tracer.Tracer, tracer),
        );

        expect(genAIAttributes(spans, "speech_to_speech")).toMatchObject({
          "gen_ai.provider.name": "elevenlabs",
          "gen_ai.request.model": "eleven_multilingual_sts_v2",
        });
      }),
    );
  });
});
