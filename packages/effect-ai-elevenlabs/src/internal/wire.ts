/**
 * Wire-format definitions for the ElevenLabs endpoints this package speaks:
 * `/v1/text-to-speech` (TTS), `/v1/speech-to-text` (Scribe STT) and its
 * `/realtime` WebSocket, and `/v1/speech-to-speech` (voice conversion).
 *
 * Request payloads are hand-built plain objects (typed by the `*Request` /
 * `*Form` interfaces here) rather than encoded through a schema — the provider
 * constructs them field-by-field and sends them as JSON or `multipart/form-data`.
 * Only JSON received gets an Effect `Schema` (the STT transcript, the realtime
 * messages), because that is the untrusted input a model must decode and
 * validate, and so do the realtime messages sent, to be encoded; audio
 * responses are raw bytes and carry no schema.
 *
 * The transcript schema is modelled leniently (`Schema.optional` +
 * `Schema.NullOr`, `type` left a free `string`) so a newly-added ElevenLabs
 * field or word type never fails decoding of an otherwise-valid response — the
 * mapping layer narrows what it knows and defaults the rest.
 *
 * @module internal/wire
 *
 * @copyright Thomas Foster
 */

import * as Schema from "effect/Schema";

// ── Text-to-speech request (JSON body) ────────────────────────────────

/**
 * ElevenLabs voice-settings block controlling delivery. Every field is
 * optional; omitted fields fall back to the voice's configured defaults.
 */
export interface VoiceSettings {
  readonly stability?: number;
  readonly similarity_boost?: number;
  readonly style?: number;
  readonly use_speaker_boost?: boolean;
  readonly speed?: number;
}

/** The JSON body of a `/v1/text-to-speech/{voice_id}` request. */
export interface TextToSpeechRequest {
  readonly text: string;
  readonly model_id?: string;
  readonly language_code?: string;
  readonly voice_settings?: VoiceSettings;
  readonly seed?: number;
  readonly previous_text?: string;
  readonly next_text?: string;
}

// ── Speech-to-text form (multipart/form-data) ─────────────────────────

/**
 * The `multipart/form-data` fields of a `/v1/speech-to-text` request. The
 * source audio is exactly one of `file` (uploaded bytes) or
 * `cloud_storage_url` (an HTTPS URL Scribe fetches); the remaining fields tune
 * Scribe. Sent as a
 * `FormData` body — `Blob`/primitive values are appended directly, and an
 * absent field is an omitted key. A type alias rather than an interface, so
 * it is assignable to `HttpBody.FormDataInput`'s index signature.
 */
export type SpeechToTextForm = {
  readonly file?: Blob;
  readonly cloud_storage_url?: string;
  readonly model_id: string;
  readonly language_code?: string;
  readonly timestamps_granularity?: string;
  readonly diarize?: boolean;
  readonly tag_audio_events?: boolean;
};

// ── Speech-to-speech form (multipart/form-data) ───────────────────────

/**
 * The `multipart/form-data` fields of a `/v1/speech-to-speech/{voice_id}`
 * request. `audio` is the source audio to re-voice; `voice_settings` is a
 * JSON-encoded {@link VoiceSettings} string when present. An absent
 * field is an omitted key, as for {@link SpeechToTextForm}.
 */
export type SpeechToSpeechForm = {
  readonly audio: Blob;
  readonly model_id?: string;
  readonly voice_settings?: string;
  readonly remove_background_noise?: boolean;
  readonly seed?: number;
};

// ── Speech-to-text response (JSON body) ───────────────────────────────

/**
 * One token of a Scribe transcript. `type` distinguishes spoken `word`s from
 * `spacing` and `audio_event` tokens; it is left a free string so an
 * unfamiliar type never fails decoding.
 */
const TranscriptWord = Schema.Struct({
  text: Schema.optional(Schema.NullOr(Schema.String)),
  start: Schema.optional(Schema.NullOr(Schema.Finite)),
  end: Schema.optional(Schema.NullOr(Schema.Finite)),
  type: Schema.optional(Schema.NullOr(Schema.String)),
  speaker_id: Schema.optional(Schema.NullOr(Schema.String)),
});

/** Decoded transcript word/token. */
export type TranscriptWord = typeof TranscriptWord.Type;

/** The decoded body of a `/v1/speech-to-text` response. */
export const SpeechToTextResponse = Schema.Struct({
  language_code: Schema.optional(Schema.NullOr(Schema.String)),
  language_probability: Schema.optional(Schema.NullOr(Schema.Finite)),
  text: Schema.optional(Schema.NullOr(Schema.String)),
  words: Schema.optional(Schema.NullOr(Schema.Array(TranscriptWord))),
});

/** Decoded speech-to-text response type. */
export type SpeechToTextResponse = typeof SpeechToTextResponse.Type;

// ── Realtime speech-to-text (WebSocket) ───────────────────────────────

/**
 * The query parameters of a `/v1/speech-to-text/realtime` connection. A type
 * alias, so it is assignable to `UrlParams.Input`'s index signature.
 */
export type RealtimeQuery = {
  readonly model_id: string;
  /** `pcm_<rate>` or `ulaw_8000`. */
  readonly audio_format: string;
  readonly num_channels?: number;
  readonly language_code?: string;
  readonly commit_strategy?: string;
  readonly include_timestamps?: boolean;
};

/**
 * The one message a client sends: audio, and whether to commit everything sent
 * so far. The end of the audio is an empty chunk that commits.
 */
export const InputAudioChunk = Schema.Struct({
  message_type: Schema.tag("input_audio_chunk"),
  audio_base_64: Schema.String,
  isCommit: Schema.Boolean,
  sample_rate: Schema.Finite,
}).pipe(Schema.encodeKeys({ isCommit: "commit" }));

/** Decoded realtime client message. */
export type InputAudioChunk = typeof InputAudioChunk.Type;

/**
 * Any message the server sends. `message_type` is left a free string: the
 * failures all share one shape (`error`), and an unfamiliar type is ignored.
 */
export const RealtimeServerMessage = Schema.Struct({
  message_type: Schema.String,
  /** `session_started`. */
  session_id: Schema.optional(Schema.NullOr(Schema.String)),
  /** The three transcript messages. */
  text: Schema.optional(Schema.NullOr(Schema.String)),
  /** `committed_transcript_with_timestamps`. */
  words: Schema.optional(Schema.NullOr(Schema.Array(TranscriptWord))),
  /** Every failure. */
  error: Schema.optional(Schema.NullOr(Schema.String)),
});

/** Decoded realtime server message. */
export type RealtimeServerMessage = typeof RealtimeServerMessage.Type;
