/**
 * `ElevenLabsTranscriptionModel` — the ElevenLabs implementation of
 * `effect/ai`'s `TranscriptionModel` service (speech-to-text) over Scribe.
 * A recording's bytes (or base64 text) are uploaded as `multipart/form-data`;
 * a URL recording is passed as `cloud_storage_url` for Scribe to fetch. The
 * Scribe transcript maps into the neutral response: the full text, per-word
 * segment timestamps, the detected language, and the latest word end as the
 * duration. Scribe has no live endpoint, so `transcribeLive` is unsupported.
 *
 * @module ElevenLabsTranscriptionModel
 *
 * @copyright Thomas Foster
 */

import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as P from "effect/Predicate";
import * as Result from "effect/Result";
import { AiError, TranscriptionModel } from "effect/ai";
import * as Base64 from "effect/encoding/Base64";
import { ElevenLabsClient } from "./ElevenLabsClient";
import { toBlob } from "./internal/audio";
import { annotateCurrentSpan, optionalField } from "@thomasfosterau/effect-ext/AiProvider";
import type * as Wire from "./internal/wire";

/** The default Scribe model id. */
const DEFAULT_MODEL_ID = "scribe_v1";

/**
 * A selection of well-known Scribe model ids, offered for autocomplete only —
 * {@link Settings} accepts any string.
 */
export type Model = "scribe_v1" | "scribe_v1_experimental";

/** Construction-time defaults for an {@link ElevenLabsTranscriptionModel}. */
export interface Settings {
  /** Scribe model id (default `scribe_v1`). */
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

/**
 * A token as a segment: only spoken words carry meaningful segment offsets, so
 * `spacing` / `audio_event` tokens and any word missing a timestamp pair map
 * to `None`.
 */
const toSegment = (word: Wire.TranscriptWord): Option.Option<TranscriptionModel.Segment> =>
  (P.isNullish(word.type) || word.type === "word") && P.isNumber(word.start) && P.isNumber(word.end)
    ? Option.some({
        text: word.text ?? "",
        start: Duration.seconds(word.start),
        end: Duration.seconds(word.end),
      })
    : Option.none();

/** The latest end offset any token reports: the transcript's duration. */
const latestEnd = (words: ReadonlyArray<Wire.TranscriptWord>): Option.Option<Duration.Duration> =>
  Arr.match(
    Arr.filter(
      Arr.map(words, (word) => word.end),
      P.isNumber,
    ),
    {
      onEmpty: () => Option.none(),
      onNonEmpty: (ends) => Option.some(Duration.seconds(Arr.max(ends, Order.Number))),
    },
  );

/** Maps a Scribe transcript into the neutral provider response. */
const mapTranscript = (body: Wire.SpeechToTextResponse): TranscriptionModel.ProviderResponse => {
  const words = body.words ?? [];
  const segments = Arr.getSomes(Arr.map(words, toSegment));
  const duration = latestEnd(words);
  return {
    text: body.text ?? "",
    ...optionalField("segments", Option.liftPredicate(segments, Arr.isReadonlyArrayNonEmpty)),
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
  return Result.match(Base64.decode(audio.data), {
    onFailure: () => Effect.fail(invalidAudio("Recording data is not valid base64")),
    onSuccess: (bytes) => Effect.succeed({ file: toBlob(bytes, audio.mediaType) }),
  });
};

/**
 * Constructs a `TranscriptionModel` service backed by {@link ElevenLabsClient}.
 *
 * @see {@link layer} for providing the service as a `Layer`
 */
export const make = (
  settings?: Settings,
): Effect.Effect<TranscriptionModel.TranscriptionModel, never, ElevenLabsClient> =>
  Effect.gen(function* () {
    const client = yield* ElevenLabsClient;
    const config = settings ?? {};

    return yield* TranscriptionModel.make({
      transcribe: (options) =>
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
        }),
    });
  });

/**
 * Provides {@link ElevenLabsTranscriptionModel} as a `TranscriptionModel`
 * layer, drawing {@link ElevenLabsClient} from another layer.
 */
export const layer = (
  settings?: Settings,
): Layer.Layer<TranscriptionModel.TranscriptionModel, never, ElevenLabsClient> =>
  Layer.effect(TranscriptionModel.TranscriptionModel, make(settings));
