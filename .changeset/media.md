---
"@thomasfosterau/effect-platform-browser": minor
"@thomasfosterau/effect-platform-worker-shared": minor
---

Add media services.

- `WebAudio`: scoped audio contexts, `resume` that says when a user gesture is missing, `decode`, `worklet`, `render`, `levels` per animation frame, and `layerAudioOutput` to play `AudioOutput` clips (and `LiveSpeech.speakerFromModel`) through a graph.
- `MediaSession`: lock-screen and headset controls as a stream, with scoped metadata.
- `PictureInPicture`: a floating video or window for as long as a scope is open.
- `MediaCapabilities`, in worker-shared: how well the agent plays or records a codec.

`BrowserTesting` has a double for each, and `Browser.layer` provides the three window services.
