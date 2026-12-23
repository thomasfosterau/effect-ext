/**
 * Web Audio as an Effect service: audio contexts that release the audio
 * device when their scope closes, and typed failures for the calls around
 * them. The graph itself stays the platform's: build it with the context's
 * own `create…` methods.
 *
 * An `AudioContext` starts suspended until the page has had a user gesture,
 * so call {@link resume} from a click handler. {@link levels} reads a meter
 * or a visualiser once per animation frame, {@link render} mixes faster than
 * real time, and {@link layerAudioOutput} plays `AudioOutput`'s clips, and so
 * `LiveSpeech.speakerFromModel`'s speech, through a graph.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { AudioOutput, AudioOutputError, type AudioOutputErrorReason } from "./AudioOutput.ts";
import * as Frames from "./Frames.ts";
import type { MediaStreamLike } from "./MediaDevices.ts";
import { reasonOf, settled, watch } from "./internal/dom.ts";
import { once } from "./internal/events.ts";
import { ambientWebAudio, mediaStreamSource } from "./internal/globals.ts";

/**
 * The slice of `navigator.userActivation` this module reads.
 *
 * @since 0.15.0
 * @category models
 */
export interface ActivationLike {
  readonly hasBeenActive: boolean;
}

/**
 * What {@link make} builds over: the two context constructors, and whether
 * the user has touched the page, where the agent says.
 *
 * @since 0.15.0
 * @category models
 */
export interface WebAudioEnvironment {
  readonly context: (options?: AudioContextOptions) => AudioContext;
  readonly offline: (options: OfflineAudioContextOptions) => OfflineAudioContext;
  readonly activation?: ActivationLike;
}

/**
 * Why a Web Audio call failed.
 *
 * - `Unsupported` — the agent has no Web Audio, or the page is not secure
 *   and so has no audio worklets.
 * - `NotAllowed` — the page has had no user gesture, so the context stays
 *   suspended.
 * - `InvalidData` — the bytes are not audio the agent can decode.
 * - `InvalidState` — the context is closed, or the media stream has no audio
 *   track.
 * - `NotSupported` — options the agent refuses, such as a sample rate.
 * - `LoadFailed` — a worklet module that did not load, or threw.
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type WebAudioErrorReason =
  | "Unsupported"
  | "NotAllowed"
  | "InvalidData"
  | "InvalidState"
  | "NotSupported"
  | "LoadFailed"
  | "Failed";

/**
 * A Web Audio call that failed.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { WebAudio } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.flip(Effect.scoped(WebAudio.make().context()))).then((error) =>
 *   console.log(error.reason), // "Unsupported"
 * )
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class WebAudioError extends Schema.TaggedError<
  WebAudioError,
  { readonly brand: unique symbol }
>()("WebAudioError", {
  reason: Schema.Literals([
    "Unsupported",
    "NotAllowed",
    "InvalidData",
    "InvalidState",
    "NotSupported",
    "LoadFailed",
    "Failed",
  ]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const failure = (reason: WebAudioErrorReason, cause: unknown): WebAudioError =>
  new WebAudioError({ reason, cause, message: `web audio: ${reason}` });

const REASONS = {
  NotAllowedError: "NotAllowed",
  EncodingError: "InvalidData",
  InvalidStateError: "InvalidState",
  NotSupportedError: "NotSupported",
  AbortError: "LoadFailed",
} as const satisfies Record<string, WebAudioErrorReason>;

const toError = (cause: unknown): WebAudioError =>
  failure(reasonOf(cause, REASONS, "Failed"), cause);

const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, WebAudioError> =>
  Effect.tryPromise({ try: run, catch: toError });

/**
 * The Web Audio service. Provide {@link layer} in a page, or
 * `TestWebAudio.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — whether the agent has Web Audio.
 * - `context` — an audio context, closed with the scope.
 * - `resume` — starts a suspended context.
 * - `states` — the context's state now, then each change, until it closes.
 * - `decode` — decodes a whole audio file.
 * - `worklet` — loads an audio worklet module.
 * - `render` — runs a graph offline, into a buffer.
 *
 * @since 0.15.0
 * @category services
 */
export class WebAudio extends Context.Service<
  WebAudio,
  {
    readonly supported: boolean;
    readonly context: (
      options?: AudioContextOptions,
    ) => Effect.Effect<AudioContext, WebAudioError, Scope.Scope>;
    readonly resume: (context: AudioContext) => Effect.Effect<void, WebAudioError>;
    readonly states: (context: AudioContext) => Stream.Stream<AudioContextState>;
    readonly decode: (
      context: BaseAudioContext,
      bytes: Uint8Array,
    ) => Effect.Effect<AudioBuffer, WebAudioError>;
    readonly worklet: (
      context: BaseAudioContext,
      moduleUrl: string | URL,
    ) => Effect.Effect<void, WebAudioError>;
    readonly render: <E, R>(
      options: OfflineAudioContextOptions,
      build: (context: OfflineAudioContext) => Effect.Effect<void, E, R>,
    ) => Effect.Effect<AudioBuffer, WebAudioError | E, R>;
  }
>()("@thomasfosterau/effect-platform-browser/WebAudio") {}

/** How long a `resume` may stay pending before a page the user has not touched is told no. */
const GRACE = Duration.millis(500);

// The platform leaves `resume()` pending, rather than rejecting it, while the
// page may not start audio.
const refusal = (audioContext: AudioContext, activation: Option.Option<ActivationLike>) =>
  Effect.sleep(GRACE).pipe(
    Effect.andThen(
      Effect.suspend(() =>
        audioContext.state === "suspended" &&
        !Option.exists(activation, ({ hasBeenActive }) => hasBeenActive)
          ? Effect.fail(failure("NotAllowed", undefined))
          : Effect.never,
      ),
    ),
  );

const unsupported = WebAudio.of({
  supported: false,
  context: () => Effect.fail(failure("Unsupported", undefined)),
  resume: () => Effect.fail(failure("Unsupported", undefined)),
  states: () => Stream.empty,
  decode: () => Effect.fail(failure("Unsupported", undefined)),
  worklet: () => Effect.fail(failure("Unsupported", undefined)),
  render: () => Effect.fail(failure("Unsupported", undefined)),
});

const over = (environment: WebAudioEnvironment): WebAudio["Service"] => {
  const activation = Option.fromUndefinedOr(environment.activation);
  return WebAudio.of({
    supported: true,
    context: (options) =>
      Effect.acquireRelease(
        Effect.try({ try: () => environment.context(options), catch: toError }),
        (audioContext) => settled(() => audioContext.close()),
      ),
    resume: (audioContext) =>
      Effect.raceFirst(
        attempt(() => audioContext.resume()),
        refusal(audioContext, activation),
      ),
    states: (audioContext) =>
      Stream.takeUntil(
        watch(audioContext, ["statechange"], () => audioContext.state),
        (state) => state === "closed",
      ),
    decode: (audioContext, bytes) =>
      // Safari never answers for an empty file.
      bytes.byteLength === 0
        ? Effect.fail(failure("InvalidData", undefined))
        : // Decoding detaches the buffer it is given, so it gets a copy.
          attempt(() => audioContext.decodeAudioData(new Uint8Array(bytes).buffer)),
    worklet: (audioContext, moduleUrl) =>
      // Typed as always there, but missing outside a secure context.
      Effect.fromNullishOr(audioContext.audioWorklet).pipe(
        Effect.mapError((cause) => failure("Unsupported", cause)),
        Effect.flatMap((worklet) => attempt(() => worklet.addModule(moduleUrl))),
      ),
    render: Effect.fnUntraced(function* (options, build) {
      const audioContext = yield* Effect.try({
        try: () => environment.offline(options),
        catch: toError,
      });
      yield* build(audioContext);
      return yield* attempt(() => audioContext.startRendering());
    }),
  });
};

/**
 * Builds the {@link WebAudio} service over the given constructors; without
 * them, every call fails `Unsupported`. {@link layer} passes the window's.
 *
 * @example
 * ```ts
 * import { WebAudio } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(WebAudio.make().supported) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (environment?: WebAudioEnvironment): WebAudio["Service"] =>
  environment === undefined ? unsupported : over(environment);

/**
 * The {@link WebAudio} service over the window's `AudioContext` and
 * `OfflineAudioContext`; reports `supported: false` where there are none.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { WebAudio } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = WebAudio.WebAudio.useSync((audio) => audio.supported)
 * Effect.runPromise(Effect.provide(program, WebAudio.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<WebAudio> = Layer.sync(WebAudio, () =>
  make(Option.getOrUndefined(ambientWebAudio())),
);

/**
 * An audio context, closed with the scope, which releases the audio device.
 * It starts suspended until the page has had a user gesture.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { WebAudio } from "@thomasfosterau/effect-platform-browser"
 * import { TestWebAudio } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const context = yield* WebAudio.context({ latencyHint: "interactive" })
 *   yield* WebAudio.resume(context)
 *   return context.state
 * })
 * Effect.runPromise(Effect.provide(Effect.scoped(program), TestWebAudio.layer())).then(console.log)
 * // "running"
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const context = (
  options?: AudioContextOptions,
): Effect.Effect<AudioContext, WebAudioError, WebAudio | Scope.Scope> =>
  WebAudio.use((audio) => audio.context(options));

/**
 * Starts a suspended context: call it from a click or key handler. Fails
 * `NotAllowed` when the context is still suspended after half a second and
 * the user has never touched the page. (The browser may still start it at
 * the next gesture; {@link states} says so.)
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { WebAudio } from "@thomasfosterau/effect-platform-browser"
 * import { TestWebAudio } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.flip(Effect.flatMap(WebAudio.context(), WebAudio.resume))
 * Effect.runPromise(
 *   Effect.provide(Effect.scoped(program), TestWebAudio.layer({ allow: false })),
 * ).then((error) => console.log(error.reason)) // "NotAllowed"
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const resume = (audioContext: AudioContext): Effect.Effect<void, WebAudioError, WebAudio> =>
  WebAudio.use((audio) => audio.resume(audioContext));

/**
 * The context's state now, then each change. Ends once it is `"closed"`.
 * Safari also reports `"interrupted"`, while a call holds the audio device.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { WebAudio } from "@thomasfosterau/effect-platform-browser"
 * import { TestWebAudio } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const context = yield* WebAudio.context()
 *   return yield* Stream.runHead(WebAudio.states(context))
 * })
 * Effect.runPromise(Effect.provide(Effect.scoped(program), TestWebAudio.layer())).then(console.log)
 * // Some("suspended")
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const states = (
  audioContext: AudioContext,
): Stream.Stream<AudioContextState, never, WebAudio> =>
  Stream.unwrap(WebAudio.useSync((audio) => audio.states(audioContext)));

/**
 * Decodes a whole audio file, resampled to the context's rate. Fails
 * `InvalidData` for bytes the agent can't read. `bytes` stays usable.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { WebAudio } from "@thomasfosterau/effect-platform-browser"
 * import { TestWebAudio } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const context = yield* WebAudio.context()
 *   return yield* Effect.flip(WebAudio.decode(context, new Uint8Array()))
 * })
 * Effect.runPromise(Effect.provide(Effect.scoped(program), TestWebAudio.layer())).then((error) =>
 *   console.log(error.reason), // "InvalidData"
 * )
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const decode = (
  audioContext: BaseAudioContext,
  bytes: Uint8Array,
): Effect.Effect<AudioBuffer, WebAudioError, WebAudio> =>
  WebAudio.use((audio) => audio.decode(audioContext, bytes));

/**
 * Loads an audio worklet module into a context, so an `AudioWorkletNode` can
 * name the processors it registers. Each context loads its own.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { WebAudio } from "@thomasfosterau/effect-platform-browser"
 * import { TestWebAudio } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const context = yield* WebAudio.context()
 *   yield* WebAudio.worklet(context, "/noise-gate.js")
 *   return yield* (yield* TestWebAudio.Control).modules
 * })
 * Effect.runPromise(Effect.provide(Effect.scoped(program), TestWebAudio.layer())).then(console.log)
 * // ["/noise-gate.js"]
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const worklet = (
  audioContext: BaseAudioContext,
  moduleUrl: string | URL,
): Effect.Effect<void, WebAudioError, WebAudio> =>
  WebAudio.use((audio) => audio.worklet(audioContext, moduleUrl));

/**
 * Runs the graph `build` makes offline, as fast as the machine can, and
 * answers what it played.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { WebAudio } from "@thomasfosterau/effect-platform-browser"
 * import { TestWebAudio } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const second = { numberOfChannels: 1, length: 48_000, sampleRate: 48_000 }
 * const program = WebAudio.render(second, (context) =>
 *   Effect.sync(() => {
 *     const source = context.createBufferSource()
 *     source.connect(context.destination)
 *     source.start()
 *   }),
 * )
 * Effect.runPromise(Effect.provide(program, TestWebAudio.layer())).then((buffer) =>
 *   console.log(buffer.duration), // 1
 * )
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const render = <E = never, R = never>(
  options: OfflineAudioContextOptions,
  build: (audioContext: OfflineAudioContext) => Effect.Effect<void, E, R>,
): Effect.Effect<AudioBuffer, WebAudioError | E, WebAudio | R> =>
  WebAudio.use((audio) => audio.render(options, build));

/**
 * What {@link levels} reads: the waveform (`"time"`, samples from −1 to 1),
 * or the spectrum (`"frequency"`, decibels per bin).
 *
 * @since 0.15.0
 * @category models
 */
export interface LevelsOptions {
  readonly kind?: "time" | "frequency";
}

/**
 * An analyser's reading at each animation frame, for a level meter or a
 * visualiser: the waveform unless `kind` is `"frequency"`. It stops reading
 * when the stream ends, and pauses with the frames of a hidden tab.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Layer from "effect/Layer"
 * import * as Stream from "effect/Stream"
 * import { WebAudio } from "@thomasfosterau/effect-platform-browser"
 * import { TestFrames, TestWebAudio } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const analyser = (yield* WebAudio.context()).createAnalyser()
 *   yield* (yield* TestWebAudio.Control).setLevel(0.5)
 *   const reading = yield* Effect.forkChild(Stream.runCollect(Stream.take(WebAudio.levels(analyser), 1)))
 *   yield* (yield* TestFrames.Control).frame()
 *   return yield* Fiber.join(reading)
 * })
 * const layer = Layer.merge(TestWebAudio.layer(), TestFrames.layer())
 * Effect.runPromise(Effect.provide(Effect.scoped(program), layer)).then(([samples]) =>
 *   console.log(Math.max(...samples)), // 0.5
 * )
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const levels = (
  analyser: AnalyserNode,
  options?: LevelsOptions,
): Stream.Stream<Float32Array, Frames.FramesError, Frames.Frames> =>
  Stream.map(Frames.ticks, () => {
    if (options?.kind === "frequency") {
      const bins = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(bins);
      return bins;
    }
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    return samples;
  });

/**
 * A source node playing a captured stream, such as
 * `MediaDevices.userMedia`'s, disconnected when the scope closes. Fails
 * `InvalidState` for a stream with no audio track. The stream's own scope
 * stops the microphone.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { MediaDevices, WebAudio } from "@thomasfosterau/effect-platform-browser"
 *
 * const microphone = Effect.gen(function* () {
 *   const devices = yield* MediaDevices.MediaDevices
 *   const stream = yield* devices.userMedia({ audio: true })
 *   const context = yield* WebAudio.context()
 *   const source = yield* WebAudio.fromMediaStream(context, stream)
 *   const analyser = context.createAnalyser()
 *   source.connect(analyser)
 *   return WebAudio.levels(analyser)
 * })
 * console.log(Effect.isEffect(microphone)) // true
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const fromMediaStream = (
  audioContext: AudioContext,
  stream: MediaStreamLike,
): Effect.Effect<MediaStreamAudioSourceNode, WebAudioError, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.try({
      try: () => mediaStreamSource(audioContext, stream),
      catch: toError,
    }),
    (source) => Effect.sync(() => source.disconnect()),
  );

/** Each Web Audio failure as `AudioOutput` says it. */
const OUTPUT_REASONS = {
  Unsupported: "Unsupported",
  NotAllowed: "NotAllowed",
  InvalidData: "NotSupported",
  InvalidState: "Failed",
  NotSupported: "Failed",
  LoadFailed: "Failed",
  Failed: "Failed",
} as const satisfies Record<WebAudioErrorReason, AudioOutputErrorReason>;

const toOutputError = (cause: WebAudioError): AudioOutputError => {
  const reason = OUTPUT_REASONS[cause.reason];
  return new AudioOutputError({ reason, cause, message: `audio output: ${reason}` });
};

/**
 * An `AudioOutput` that plays each clip through a context, into `destination`
 * (the context's own unless given): a gain, a panner or an analyser between
 * the clip and the speakers. Provide it to `LiveSpeech.speakerFromModel` to
 * hear a `SpeechModel` through the graph.
 *
 * The clip's media type is not used: the agent reads the format from the
 * bytes. Playing resumes a suspended context, and so fails `NotAllowed`
 * before a user gesture.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import { AudioOutput, WebAudio } from "@thomasfosterau/effect-platform-browser"
 * import { TestWebAudio } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const output = Layer.unwrap(
 *   Effect.map(WebAudio.context(), (context) => WebAudio.layerAudioOutput(context)),
 * )
 * const program = Effect.gen(function* () {
 *   yield* AudioOutput.play(new Uint8Array([1, 2, 3]), "audio/mpeg")
 *   return yield* (yield* TestWebAudio.Control).played
 * })
 * Effect.runPromise(
 *   Effect.provide(program, Layer.provideMerge(output, TestWebAudio.layer())),
 * ).then(console.log) // 1
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layerAudioOutput = (
  audioContext: AudioContext,
  destination: AudioNode = audioContext.destination,
): Layer.Layer<AudioOutput, never, WebAudio> =>
  Layer.effect(
    AudioOutput,
    WebAudio.useSync((audio) =>
      AudioOutput.of({
        supported: audio.supported,
        play: Effect.fnUntraced(function* (bytes) {
          const buffer = yield* Effect.mapError(
            Effect.andThen(audio.resume(audioContext), audio.decode(audioContext, bytes)),
            toOutputError,
          );
          yield* Effect.acquireUseRelease(
            Effect.sync(() => {
              const source = audioContext.createBufferSource();
              source.buffer = buffer;
              source.connect(destination);
              return source;
            }),
            (source) =>
              // Listen before starting, so an `ended` that fires at once is heard.
              Effect.raceFirst(
                once(source, "ended"),
                Effect.andThen(
                  Effect.sync(() => source.start()),
                  Effect.never,
                ),
              ),
            // Disconnected, it is silent, however much of the clip is left.
            (source) => Effect.sync(() => source.disconnect()),
          );
        }),
      }),
    ),
  );
