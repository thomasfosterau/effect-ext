---
"@thomasfosterau/effect-ai-elevenlabs": minor
"@thomasfosterau/effect-ext": patch
---

`ElevenLabsTranscriptionModel.layerRealtime` (and `makeRealtime`) transcribes live audio through `TranscriptionModel.transcribeLive`, over Scribe's realtime WebSocket (`scribe_v3_live` by default, or `scribe_v2_realtime`). It needs a `Socket.WebSocketConstructor` that can send headers, such as `NodeSocket.layerWebSocketConstructor`; the API key is never put in the URL.

`ElevenLabsTranscriptionModel.layer` now defaults to `scribe_v3` instead of `scribe_v1`, which ElevenLabs has deprecated. Pass `modelId: "scribe_v1"` to keep the old model. `Model` also lists `scribe_v2` and `scribe_v2_medical`.

`ElevenLabsClient.Service` gains a `speechToTextRealtime` method, which a hand-written double must now provide.
