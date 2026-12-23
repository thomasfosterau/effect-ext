# @thomasfosterau/effect-ai-elevenlabs

An [Effect](https://effect.website) AI provider for **ElevenLabs**: `effect/ai`'s `TranscriptionModel` (Scribe speech-to-text, for recordings and live audio), and the `SpeechModel` (text-to-speech, one-shot and backpressured streaming) and `VoiceConversionModel` (speech-to-speech) abstractions from [`@thomasfosterau/effect-ext`](https://github.com/thomasfosterau/effect-ext/tree/trunk/packages/effect-ext). Its `apiUrl` option repoints the client at a proxy or a routing layer such as `@thomasfosterau/effect-ai-cloudflare` (BYOK).

## Install

```sh
pnpm add @thomasfosterau/effect-ai-elevenlabs @thomasfosterau/effect-ext effect
```

`effect` (`^4.2.0`) is a peer dependency: it must be a single copy across your app. `@thomasfosterau/effect-ext` is a dependency, listed above because you import the service tags (`SpeechModel`, …) from it.

## Example

```ts
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import * as SpeechModel from "@thomasfosterau/effect-ext/SpeechModel";
import { ElevenLabsClient, ElevenLabsSpeechModel } from "@thomasfosterau/effect-ai-elevenlabs";

const SpeechLayer = ElevenLabsSpeechModel.layer({
  voiceId: "21m00Tcm4TlvDq8ikWAM",
  modelId: "eleven_multilingual_v2",
}).pipe(
  Layer.provide(ElevenLabsClient.layerConfig({ apiKey: Config.Redacted("ELEVENLABS_API_KEY") })),
  Layer.provide(FetchHttpClient.layer),
);

const speak = Effect.flatMap(SpeechModel.SpeechModel, (model) =>
  model.generate({ text: "Hello from Effect" }),
).pipe(Effect.provide(SpeechLayer));
```

Live audio needs a WebSocket that can send the key in a handshake header, such as Node's:

```ts
import { NodeSocket } from "@effect/platform-node";
import { Config, Layer, Stream } from "effect";
import { TranscriptionModel } from "effect/ai";
import { FetchHttpClient } from "effect/http";
import {
  ElevenLabsClient,
  ElevenLabsTranscriptionModel,
} from "@thomasfosterau/effect-ai-elevenlabs";

const LiveLayer = ElevenLabsTranscriptionModel.layerRealtime({ includeTimestamps: true }).pipe(
  Layer.provide(ElevenLabsClient.layerConfig({ apiKey: Config.Redacted("ELEVENLABS_API_KEY") })),
  Layer.provide([FetchHttpClient.layer, NodeSocket.layerWebSocketConstructor]),
);

const captions = (microphone: Stream.Stream<Uint8Array>) =>
  TranscriptionModel.transcribeLive({
    audio: microphone,
    format: { encoding: "pcm16", sampleRate: 16000, channels: 1 },
  }).pipe(Stream.provide(LiveLayer));
```

## Modules

| Module | What it is |
| --- | --- |
| `ElevenLabsClient` | The HTTP client service (`make` / `layer` / `layerConfig`); the key is sent as the `xi-api-key` header, on HTTP requests and WebSocket handshakes alike, and never in a URL. |
| `ElevenLabsSpeechModel` | The `SpeechModel` layer: `generate` for the full audio, `stream` for audio chunks. |
| `ElevenLabsTranscriptionModel` | `effect/ai`'s `TranscriptionModel` layer over Scribe, with word timestamps and detected language. A recording is uploaded, or a URL passed for Scribe to fetch. `layer` handles recordings only; `layerRealtime` also handles live audio (`transcribeLive`), over a WebSocket. |
| `ElevenLabsVoiceConversionModel` | The `VoiceConversionModel` layer (speech-to-speech). |

Every failure leaves the provider as an `AiError`. Per-export detail is in the [source doc comments](https://github.com/thomasfosterau/effect-ext/tree/trunk/packages/effect-ai-elevenlabs/src).

## Links

- [Source and API doc comments](https://github.com/thomasfosterau/effect-ext/tree/trunk/packages/effect-ai-elevenlabs)
- [Repository README](https://github.com/thomasfosterau/effect-ext/blob/trunk/README.md)
- [Contributing](https://github.com/thomasfosterau/effect-ext/blob/trunk/docs/CONTRIBUTING.md)
- [ElevenLabs API docs](https://elevenlabs.io/docs/api-reference/introduction)

## License

MIT
