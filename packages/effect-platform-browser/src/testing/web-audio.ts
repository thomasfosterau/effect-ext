/**
 * In-memory Web Audio for tests of code that uses `WebAudio`: {@link layer}
 * provides the real adapter over fake contexts, plus {@link Control} to
 * refuse a resume, drive the state, and set what an analyser reads.
 *
 * The contexts have only what the package and a simple player use: `state`,
 * `destination`, `sampleRate`, `createBufferSource`, `createAnalyser`,
 * `createGain`, `createMediaStreamSource`, `decodeAudioData` and
 * `audioWorklet`. They make no sound: a source ends as soon as it starts.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { make as makeWebAudio, WebAudio } from "../WebAudio.ts";

/**
 * The in-memory setup: `supported` (default `true`) removes the API when
 * `false`; `allow` (default `true`) is whether a context may start, and
 * `hold` (default `false`) keeps each source playing until
 * `Control.finish`.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly allow?: boolean;
  readonly hold?: boolean;
}

/**
 * Drives the fake contexts.
 *
 * - `setAllowed` — whether `resume` starts a context, as a user gesture
 *   allows it; a pending `resume` settles once it does.
 * - `setState` — puts every open context in a state, as a phone call or the
 *   system would.
 * - `setLevel` — the sample, or the decibels, every analyser bin reads.
 * - `finish` — ends every playing source.
 * - `open` — how many contexts are not closed.
 * - `playing` — how many sources are playing.
 * - `played` — how many sources have been started.
 * - `modules` — the worklet modules loaded.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly setAllowed: (allowed: boolean) => Effect.Effect<void>;
    readonly setState: (state: AudioContextState) => Effect.Effect<void>;
    readonly setLevel: (level: number) => Effect.Effect<void>;
    readonly finish: Effect.Effect<void>;
    readonly open: Effect.Effect<number>;
    readonly playing: Effect.Effect<number>;
    readonly played: Effect.Effect<number>;
    readonly modules: Effect.Effect<ReadonlyArray<string>>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/WebAudioControl") {}

/**
 * What {@link make} builds: the `WebAudio` service over fake contexts, and
 * the {@link Control} that drives them.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly webAudio: WebAudio["Service"];
  readonly control: Control["Service"];
}

/** What every fake context of one fixture shares. */
class Hardware {
  allowed: boolean;
  level = 0;
  played = 0;
  readonly hold: boolean;
  readonly modules: Array<string> = [];
  readonly contexts: Array<FakeContext> = [];
  playing: Array<FakeSource> = [];
  constructor(options?: Options) {
    this.allowed = options?.allow ?? true;
    this.hold = options?.hold ?? false;
  }
}

class FakeNode extends EventTarget {
  connect<A>(destination: A): A {
    return destination;
  }
  disconnect(): void {}
}

class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  readonly #hardware: Hardware;
  constructor(hardware: Hardware) {
    super();
    this.#hardware = hardware;
  }
  get frequencyBinCount(): number {
    return this.fftSize / 2;
  }
  getFloatTimeDomainData(samples: Float32Array): void {
    samples.fill(this.#hardware.level);
  }
  getFloatFrequencyData(bins: Float32Array): void {
    bins.fill(this.#hardware.level);
  }
}

class FakeSource extends FakeNode {
  buffer: AudioBuffer | null = null;
  readonly #hardware: Hardware;
  constructor(hardware: Hardware) {
    super();
    this.#hardware = hardware;
  }
  start(): void {
    this.#hardware.played += 1;
    this.#hardware.playing.push(this);
    if (!this.#hardware.hold) queueMicrotask(() => this.stop());
  }
  stop(): void {
    this.disconnect();
    this.dispatchEvent(new Event("ended"));
  }
  override disconnect(): void {
    this.#hardware.playing = Array.filter(this.#hardware.playing, (source) => source !== this);
  }
}

const buffer = (length: number, sampleRate: number, numberOfChannels: number) => ({
  length,
  sampleRate,
  numberOfChannels,
  duration: length / sampleRate,
  getChannelData: () => new Float32Array(length),
});

class FakeContext extends EventTarget {
  state: AudioContextState = "suspended";
  readonly currentTime = 0;
  readonly sampleRate: number;
  readonly destination = new FakeNode();
  readonly audioWorklet: { addModule: (url: string | URL) => Promise<void> };
  readonly #hardware: Hardware;
  #waiting: Array<() => void> = [];
  constructor(hardware: Hardware, sampleRate = 48_000) {
    super();
    this.#hardware = hardware;
    this.sampleRate = sampleRate;
    this.audioWorklet = {
      addModule: (url) => {
        hardware.modules.push(`${url}`);
        return Promise.resolve();
      },
    };
  }
  enter(state: AudioContextState): void {
    if (this.state === state || this.state === "closed") return;
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }
  /** Settles the pending `resume`s, once the page may start audio. */
  start(): void {
    const waiting = this.#waiting;
    this.#waiting = [];
    if (Array.isArrayNonEmpty(waiting)) this.enter("running");
    Array.forEach(waiting, (settle) => settle());
  }
  resume(): Promise<void> {
    if (this.state === "closed") return refuse("InvalidStateError");
    if (this.state === "running") return Promise.resolve();
    return new Promise((settle) => {
      this.#waiting.push(settle);
      if (this.#hardware.allowed) this.start();
    });
  }
  suspend(): Promise<void> {
    this.enter("suspended");
    return Promise.resolve();
  }
  close(): Promise<void> {
    if (this.state === "closed") return refuse("InvalidStateError");
    this.enter("closed");
    return Promise.resolve();
  }
  /** One frame per byte: enough to tell clips apart. A single byte is no audio file. */
  decodeAudioData(data: ArrayBuffer) {
    return data.byteLength === 1
      ? refuse("EncodingError")
      : Promise.resolve(buffer(data.byteLength, this.sampleRate, 1));
  }
  createBufferSource() {
    return new FakeSource(this.#hardware);
  }
  createAnalyser() {
    return new FakeAnalyser(this.#hardware);
  }
  createGain() {
    return Object.assign(new FakeNode(), { gain: { value: 1 } });
  }
  createMediaStreamSource(mediaStream: { getTracks(): ReadonlyArray<{ kind: string }> }) {
    if (!Array.some(mediaStream.getTracks(), ({ kind }) => kind === "audio")) {
      throw new DOMException("no audio track", "InvalidStateError");
    }
    return Object.assign(new FakeNode(), { mediaStream });
  }
}

const refuse = (name: string): Promise<never> => Promise.reject(new DOMException("refused", name));

class FakeOfflineContext extends FakeContext {
  readonly #options: OfflineAudioContextOptions;
  constructor(hardware: Hardware, options: OfflineAudioContextOptions) {
    super(hardware, options.sampleRate);
    this.#options = options;
  }
  startRendering() {
    const { length, sampleRate, numberOfChannels = 1 } = this.#options;
    return Promise.resolve(buffer(length, sampleRate, numberOfChannels));
  }
}

/**
 * Builds fake audio hardware: the `WebAudio` service over it, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestWebAudio } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { webAudio, control } = TestWebAudio.make()
 * const program = Effect.andThen(Effect.scoped(webAudio.context()), control.open)
 * Effect.runPromise(program).then(console.log) // 0
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const hardware = new Hardware(options);
  return {
    webAudio: makeWebAudio(
      options?.supported === false
        ? undefined
        : {
            context: (init) => {
              const context = new FakeContext(hardware, init?.sampleRate);
              hardware.contexts.push(context);
              return context as unknown as AudioContext;
            },
            offline: (init) =>
              new FakeOfflineContext(hardware, init) as unknown as OfflineAudioContext,
          },
    ),
    control: Control.of({
      setAllowed: (allowed) =>
        Effect.sync(() => {
          hardware.allowed = allowed;
          if (allowed) Array.forEach(hardware.contexts, (context) => context.start());
        }),
      setState: (state) =>
        Effect.sync(() => Array.forEach(hardware.contexts, (context) => context.enter(state))),
      setLevel: (level) =>
        Effect.sync(() => {
          hardware.level = level;
        }),
      finish: Effect.sync(() => Array.forEach(hardware.playing, (source) => source.stop())),
      open: Effect.sync(() => Array.countBy(hardware.contexts, ({ state }) => state !== "closed")),
      playing: Effect.sync(() => hardware.playing.length),
      played: Effect.sync(() => hardware.played),
      modules: Effect.sync(() => Array.copy(hardware.modules)),
    }),
  };
};

/**
 * Provides `WebAudio` over fresh fake hardware, and its {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { WebAudio } from "@thomasfosterau/effect-platform-browser"
 * import { TestWebAudio } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestWebAudio.Control
 *   const context = yield* WebAudio.context()
 *   yield* control.setState("interrupted")
 *   return context.state
 * })
 * Effect.runPromise(Effect.provide(Effect.scoped(program), TestWebAudio.layer())).then(console.log)
 * // "interrupted"
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<WebAudio | Control> =>
  Layer.syncContext(() => {
    const { webAudio, control } = make(options);
    return Context.make(WebAudio, webAudio).pipe(Context.add(Control, control));
  });
