---
"@thomasfosterau/effect-ext": minor
"@thomasfosterau/effect-ai-elevenlabs": minor
"@thomasfosterau/effect-platform-browser": minor
---

Speech-to-text is now Effect's own `TranscriptionModel` from `effect/ai` (new in Effect 4.2); effect-ext's `TranscriptionModel` module and subpath are removed.

- `ElevenLabsTranscriptionModel.layer` provides `effect/ai`'s `TranscriptionModel`. Call `TranscriptionModel.transcribe({ audio: { mediaType, data } })`, where `data` is bytes, base64 text or a `URL` (sent to Scribe as `cloud_storage_url`). A stream of chunks is no longer accepted: collect it first. Segment offsets and the duration are `Duration`s, absent values are `undefined` rather than `Option`, and `usage.durationSeconds` is `usage.audioDuration`. `transcribeLive` fails with `InvalidUserInputError`, since Scribe has no live endpoint.
- `Dictation.listen` streams `effect/ai` `TranscriptionModel.SegmentUpdate`s (`{ _tag: "SegmentUpdate", id, text, final }`, `id` the phrase's index as a string) instead of `Dictation.Transcript`, which is removed. Providers still supply `{ index, text, isFinal }` readings, so `LiveSpeech.dictationFromRecognition` is unchanged apart from what it emits.
