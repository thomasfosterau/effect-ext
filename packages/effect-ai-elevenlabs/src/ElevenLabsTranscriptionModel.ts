/**
 * `ElevenLabsTranscriptionModel` — the ElevenLabs implementation of
 * `effect/ai`'s `TranscriptionModel` service (speech-to-text) over Scribe.
 * A recording's bytes (or base64 text) are uploaded as `multipart/form-data`;
 * a URL recording is passed as `cloud_storage_url` for Scribe to fetch. The
 * Scribe transcript maps into the neutral response: the full text, per-word
 * segment timestamps, the detected language, and the latest word end as the
 * duration.
 *
 * {@link layer} transcribes recordings only; {@link layerRealtime} also
 * transcribes live audio, over Scribe's realtime WebSocket.
 *
 * @module ElevenLabsTranscriptionModel
 *
 * @copyright Thomas Foster
 */

import * as Array from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { AiError, TranscriptionModel } from "effect/ai";
import * as Base64 from "effect/encoding/Base64";
import * as Socket from "effect/socket/Socket";
import { ElevenLabsClient, type Service } from "./ElevenLabsClient";
import { toBlob } from "./internal/audio";
import { transcribeLiveWith } from "./internal/realtime";
import { annotateCurrentSpan, optionalField } from "@thomasfosterau/effect-ext/AiProvider";
import type * as Wire from "./internal/wire";

/** The default Scribe model id. */
const DEFAULT_MODEL_ID = "scribe_v3";

/** The default Scribe model id for live audio. */
const DEFAULT_REALTIME_MODEL_ID = "scribe_v3_live";

/**
 * A selection of well-known Scribe model ids, offered for autocomplete only —
 * {@link Settings} accepts any string.
 */
export type Model =
  | "scribe_v3"
  | "scribe_v2"
  | "scribe_v2_medical"
  | "scribe_v1"
  | "scribe_v1_experimental";

/**
 * A selection of well-known Scribe model ids for live audio, offered for
 * autocomplete only — {@link RealtimeSettings} accepts any string.
 */
export type RealtimeModel = "scribe_v3_live" | "scribe_v2_realtime";

/** Construction-time defaults for an {@link ElevenLabsTranscriptionModel}. */
export interface Settings {
  /** Scribe model id (default `scribe_v3`). */
  readonly modelId?: (string & Record<never, never>) | Model;
  /** Default language-code hint; a call's `language` overrides it. */
  readonly languageCode?: string;
  /** Timestamp granularity (`word` or `character`; default `word`). */
  readonly timestampsGranularity?: string;
  /** Annotate speakers in the transcript. */
  readonly diarize?: boolean;
  /** Tag non-speech audio events (laughter, etc.). */
  readonly tagAudioEvents?: boolean;
}

/** Construction-time defaults for {@link makeRealtime} and {@link layerRealtime}. */
export interface RealtimeSettings {
  /** Scribe model id for live audio (default `scribe_v3_live`). */
  readonly model?: (string & Record<never, never>) | RealtimeModel;
  /** Default language-code hint for live audio; a call's `language` overrides it. */
  readonly languageCode?: string;
  /**
   * Report each final segment's `start` and `end` (default `false`). The final
   * update then waits for the message that carries them.
   */
  readonly includeTimestamps?: boolean;
  /**
   * What ends a segment: `vad` (the default) when Scribe hears a pause,
   * `manual` when the audio ends, or about every 36 seconds of longer audio.
   */
  readonly commitStrategy?: "manual" | "vad";
  /**
   * How long after the audio ends the last transcripts may take (default 30
   * seconds). The stream then fails with a retryable `AiError`. Raise it when
   * much audio is sent at once, as after a `transcribeLiveBuffered` replay.
   */
  readonly flushTimeout?: Duration.Input;
  /** Settings for `transcribe`, which sends recordings to a batch model. */
  readonly recordings?: Settings;
}

/**
 * A token as a segment: only spoken words carry meaningful segment offsets, so
 * `spacing` / `audio_event` tokens and any word missing a timestamp pair map
 * to `None`.
 */
const toSegment = (word: Wire.TranscriptWord): Option.Option<TranscriptionModel.Segment> =>
  (Predicate.isNullish(word.type) || word.type === "word") &&
  Predicate.isNumber(word.start) &&
  Predicate.isNumber(word.end)
    ? Option.some({
        text: word.text ?? "",
        start: Duration.seconds(word.start),
        end: Duration.seconds(word.end),
      })
    : Option.none();

/** The latest end offset any token reports: the transcript's duration. */
const latestEnd = (words: ReadonlyArray<Wire.TranscriptWord>): Option.Option<Duration.Duration> =>
  Array.match(
    Array.filter(
      Array.map(words, (word) => word.end),
      Predicate.isNumber,
    ),
    {
      onEmpty: () => Option.none(),
      onNonEmpty: (ends) => Option.some(Duration.seconds(Array.max(ends, Order.Number))),
    },
  );

/** Maps a Scribe transcript into the neutral provider response. */
const mapTranscript = (body: Wire.SpeechToTextResponse): TranscriptionModel.ProviderResponse => {
  const words = body.words ?? [];
  const segments = Array.getSomes(Array.map(words, toSegment));
  const duration = latestEnd(words);
  return {
    text: body.text ?? "",
    ...optionalField("segments", Option.liftPredicate(segments, Array.isReadonlyArrayNonEmpty)),
    ...optionalField("language", Option.fromNullishOr(body.language_code)),
    ...optionalField("duration", duration),
    ...optionalField(
      "usage",
      Option.map(duration, (audioDuration) => ({ audioDuration })),
    ),
  };
};

const invalidAudio = (description: string): AiError.AiError =>
  AiError.make({
    module: "ElevenLabsTranscriptionModel",
    method: "transcribe",
    reason: new AiError.InvalidUserInputError({ description }),
  });

/** The form field that carries a recording: an upload, or a URL Scribe fetches. */
const audioField = (
  audio: TranscriptionModel.Recording,
): Effect.Effect<Pick<Wire.SpeechToTextForm, "file" | "cloud_storage_url">, AiError.AiError> => {
  if (audio.data instanceof URL) {
    return Effect.succeed({ cloud_storage_url: audio.data.href });
  }
  if (audio.data instanceof Uint8Array) {
    return Effect.succeed({ file: toBlob(audio.data, audio.mediaType) });
  }
  return Base64.decode(audio.data).pipe(
    Result.map((bytes) => ({ file: toBlob(bytes, audio.mediaType) })),
    Result.mapError(() => invalidAudio("Recording data is not valid base64")),
    Effect.fromResult,
  );
};

const makeTranscribe =
  (client: Service, config: Settings) =>
  (
    options: TranscriptionModel.TranscribeOptions,
  ): Effect.Effect<TranscriptionModel.ProviderResponse, AiError.AiError> =>
    Effect.gen(function* () {
      const audio = yield* audioField(options.audio);
      const form: Wire.SpeechToTextForm = {
        ...audio,
        model_id: config.modelId ?? DEFAULT_MODEL_ID,
        ...optionalField(
          "language_code",
          Option.fromUndefinedOr(options.language ?? config.languageCode),
        ),
        ...optionalField(
          "timestamps_granularity",
          Option.fromUndefinedOr(config.timestampsGranularity),
        ),
        ...optionalField("diarize", Option.fromUndefinedOr(config.diarize)),
        ...optionalField("tag_audio_events", Option.fromUndefinedOr(config.tagAudioEvents)),
      };
      yield* annotateCurrentSpan({
        provider: { name: "elevenlabs" },
        operation: { name: "speech_to_text" },
        request: { model: form.model_id },
      });
      const [body] = yield* client.speechToText(form);

      return mapTranscript(body);
    });

/**
 * Constructs a `TranscriptionModel` service for recordings, backed by
 * {@link ElevenLabsClient}. Its `transcribeLive` fails with an
 * `InvalidUserInputError`.
 *
 * @see {@link layer} for providing the service as a `Layer`
 * @see {@link makeRealtime} for a model that also transcribes live audio
 */
export const make = (
  settings?: Settings,
): Effect.Effect<TranscriptionModel.TranscriptionModel, never, ElevenLabsClient> =>
  Effect.gen(function* () {
    const client = yield* ElevenLabsClient;
    return yield* TranscriptionModel.make({ transcribe: makeTranscribe(client, settings ?? {}) });
  });

/**
 * Constructs a `TranscriptionModel` service for recordings and live audio.
 *
 * Each `transcribeLive` stream opens its own realtime session, closed when the
 * stream ends, fails or is interrupted. Live audio is mono or stereo `pcm16`
 * at 8, 16, 22.05, 24, 44.1 or 48 kHz, or 8 kHz mono `mulaw`; any other format
 * fails with an `InvalidUserInputError`. Audio is pulled only as fast as the
 * WebSocket sends it, where the WebSocket reports what it has yet to send.
 *
 * @see {@link layerRealtime} for the WebSocket constructors that work
 */
export const makeRealtime = (
  settings?: RealtimeSettings,
): Effect.Effect<
  TranscriptionModel.TranscriptionModel,
  never,
  ElevenLabsClient | Socket.WebSocketConstructor
> =>
  Effect.gen(function* () {
    const client = yield* ElevenLabsClient;
    const makeWebSocket = yield* Socket.WebSocketConstructor;
    const config = settings ?? {};
    return yield* TranscriptionModel.make({
      transcribe: makeTranscribe(client, config.recordings ?? {}),
      transcribeLive: transcribeLiveWith(client, makeWebSocket, {
        model: config.model ?? DEFAULT_REALTIME_MODEL_ID,
        languageCode: Option.fromUndefinedOr(config.languageCode),
        includeTimestamps: config.includeTimestamps ?? false,
        commitStrategy: config.commitStrategy ?? "vad",
        flushTimeout: Duration.fromInputUnsafe(config.flushTimeout ?? "30 seconds"),
      }),
    });
  });

/**
 * Provides {@link ElevenLabsTranscriptionModel} as a `TranscriptionModel`
 * layer for recordings, drawing {@link ElevenLabsClient} from another layer.
 *
 * @see {@link layerRealtime} for a layer that also handles live audio
 */
export const layer = (
  settings?: Settings,
): Layer.Layer<TranscriptionModel.TranscriptionModel, never, ElevenLabsClient> =>
  Layer.effect(TranscriptionModel.TranscriptionModel, make(settings));

/**
 * Provides {@link ElevenLabsTranscriptionModel} as a `TranscriptionModel`
 * layer for recordings and live audio.
 *
 * The API key travels in a WebSocket handshake header, which a browser cannot
 * send: provide `NodeSocket.layerWebSocketConstructor` or
 * `BunSocket.layerWebSocketConstructor`. With no `apiKey` on the client (a
 * proxy at `apiUrl` that adds it), `Socket.layerWebSocketConstructorGlobal`
 * works too.
 */
export const layerRealtime = (
  settings?: RealtimeSettings,
): Layer.Layer<
  TranscriptionModel.TranscriptionModel,
  never,
  ElevenLabsClient | Socket.WebSocketConstructor
> => Layer.effect(TranscriptionModel.TranscriptionModel, makeRealtime(settings));
