import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { AudioOutput, WebAudio } from "@thomasfosterau/effect-platform-browser";
import {
  observe,
  TestFrames,
  TestWebAudio,
} from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const run = (options?: TestWebAudio.Options) => Effect.provide(TestWebAudio.layer(options));

const clip = Uint8Array.of(1, 2, 3);

/** An `AudioOutput` through a context of its own, by way of a gain node. */
const throughGain = Layer.unwrap(
  Effect.map(WebAudio.context(), (context) =>
    WebAudio.layerAudioOutput(context, context.createGain()),
  ),
);

const track = (kind: string) =>
  Object.assign(new EventTarget(), {
    kind,
    id: kind,
    label: kind,
    readyState: "live" as const,
    stop: () => {},
  });

const refuse = (): never => {
  throw new DOMException("no such rate", "NotSupportedError");
};

const play = (bytes: Uint8Array) => Effect.result(AudioOutput.play(bytes, "audio/mpeg"));

describe("WebAudio.resume", () => {
  it.effect("is NotAllowed while the page may not start audio", () =>
    Effect.gen(function* () {
      const context = yield* WebAudio.context();
      const refused = yield* Effect.forkChild(Effect.flip(WebAudio.resume(context)));
      yield* TestClock.adjust("1 second");
      expect((yield* Fiber.join(refused)).reason).toBe("NotAllowed");
    }).pipe(Effect.scoped, run({ allow: false })),
  );

  it.effect("waits for a slow device once the user has touched the page", () =>
    Effect.gen(function* () {
      const control = yield* TestWebAudio.Control;
      const fake = yield* WebAudio.WebAudio;
      const context = yield* fake.context();
      const touched = WebAudio.make({
        context: () => context,
        offline: (options) => new OfflineAudioContext(options),
        activation: { hasBeenActive: true },
      });
      const waiting = yield* Effect.forkChild(touched.resume(context));
      yield* TestClock.adjust("1 minute");
      expect(waiting.pollUnsafe()).toBeUndefined();
      yield* control.setAllowed(true);
      yield* Fiber.join(waiting);
      expect(context.state).toBe("running");
    }).pipe(Effect.scoped, run({ allow: false })),
  );
});

describe("WebAudio", () => {
  it.effect("follows an interruption and its end", () =>
    Effect.gen(function* () {
      const control = yield* TestWebAudio.Control;
      const context = yield* WebAudio.context({ sampleRate: 44_100 });
      yield* control.setAllowed(true);
      yield* WebAudio.resume(context);
      const states = yield* observe(WebAudio.states(context), 3);
      yield* control.setState("interrupted");
      yield* control.setState("interrupted");
      yield* control.setState("running");
      expect(yield* Fiber.join(states)).toStrictEqual(["running", "interrupted", "running"]);
      yield* Effect.tryPromise({ try: () => context.suspend(), catch: String });
      expect(context.state).toBe("suspended");
      expect(context.sampleRate).toBe(44_100);
    }).pipe(Effect.scoped, run()),
  );

  it.effect("loads worklets into a context, and closes one already closed", () =>
    Effect.gen(function* () {
      const control = yield* TestWebAudio.Control;
      const during = yield* Effect.scoped(
        Effect.gen(function* () {
          const context = yield* WebAudio.context();
          yield* WebAudio.worklet(context, new URL("https://example.com/gate.js"));
          const open = yield* control.open;
          yield* Effect.tryPromise({ try: () => context.close(), catch: String });

          return open;
        }),
      );
      expect([during, yield* control.open]).toStrictEqual([1, 0]);
      expect(yield* control.modules).toStrictEqual(["https://example.com/gate.js"]);
    }).pipe(run()),
  );

  it.effect("connects a captured stream, and refuses one with no audio", () =>
    Effect.gen(function* () {
      const context = yield* WebAudio.context();
      const microphone = { id: "mic", getTracks: () => [track("audio")] };
      const node = yield* WebAudio.fromMediaStream(context, microphone);
      expect(node.mediaStream).toBe(microphone);
      const camera = { id: "cam", getTracks: () => [track("video")] };
      const error = yield* Effect.flip(WebAudio.fromMediaStream(context, camera));
      expect(error.reason).toBe("InvalidState");
    }).pipe(Effect.scoped, run()),
  );

  it.effect("stops reading levels when the stream ends", () =>
    Effect.gen(function* () {
      const frames = yield* TestFrames.Control;
      yield* (yield* TestWebAudio.Control).setLevel(-30);
      const analyser = (yield* WebAudio.context()).createAnalyser();
      const reading = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(WebAudio.levels(analyser, { kind: "frequency" }), 1)),
      );
      yield* frames.frame();
      expect((yield* Fiber.join(reading))[0]?.[0]).toBe(-30);
      expect((yield* frames.pending).frames).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(TestWebAudio.layer(), TestFrames.layer()))),
  );

  it.effect("fails every call without the API, or without worklets", () =>
    Effect.gen(function* () {
      const context = yield* WebAudio.context();
      const missing = WebAudio.make();
      const errors = yield* Effect.forEach(
        [
          Effect.scoped(missing.context()),
          missing.resume(context),
          missing.decode(context, clip),
          missing.worklet(context, "/gate.js"),
          missing.render({ length: 1, sampleRate: 48_000 }, () => Effect.void),
          WebAudio.worklet(Object.create(context, { audioWorklet: { value: undefined } }), "/x.js"),
        ],
        (call) => Effect.flip(Effect.asVoid(call)),
        { concurrency: 1 },
      );
      expect(errors.map(({ reason }) => reason)).toStrictEqual(errors.map(() => "Unsupported"));
      expect(yield* Stream.runCollect(missing.states(context))).toStrictEqual([]);
      expect(TestWebAudio.make({ supported: false }).webAudio.supported).toBe(false);
    }).pipe(Effect.scoped, run()),
  );

  it.effect("says what a constructor refused", () =>
    Effect.gen(function* () {
      const audio = WebAudio.make({ context: refuse, offline: refuse });
      const errors = yield* Effect.all(
        [
          Effect.flip(Effect.scoped(audio.context({ sampleRate: 1 }))),
          Effect.flip(audio.render({ length: 1, sampleRate: 1 }, () => Effect.void)),
        ],
        { concurrency: 1 },
      );
      expect(errors.map(({ reason }) => reason)).toStrictEqual(["NotSupported", "NotSupported"]);
    }),
  );
});

describe("WebAudio.layerAudioOutput", () => {
  it.effect("plays a clip to its end, and stops one that is interrupted", () =>
    Effect.gen(function* () {
      const control = yield* TestWebAudio.Control;
      const first = yield* Effect.forkChild(AudioOutput.play(clip, "audio/mpeg"));
      yield* TestClock.adjust("1 millis");
      expect(yield* control.playing).toBe(1);
      yield* control.finish;
      yield* Fiber.join(first);
      const second = yield* Effect.forkChild(AudioOutput.play(clip, "audio/mpeg"));
      yield* TestClock.adjust("1 millis");
      yield* Fiber.interrupt(second);
      expect([yield* control.playing, yield* control.played]).toStrictEqual([0, 2]);
    }).pipe(Effect.provide(Layer.provideMerge(throughGain, TestWebAudio.layer({ hold: true })))),
  );

  it.effect("plays into the context's own destination by default", () =>
    Effect.gen(function* () {
      const control = yield* TestWebAudio.Control;
      const context = yield* WebAudio.context();
      yield* AudioOutput.play(clip, "audio/mpeg").pipe(
        Effect.provide(WebAudio.layerAudioOutput(context)),
      );
      expect(yield* control.played).toBe(1);
    }).pipe(Effect.scoped, run()),
  );

  it.effect("reports bad audio and a page that may not play as AudioOutput does", () =>
    Effect.gen(function* () {
      const bad = yield* play(new Uint8Array());
      yield* (yield* TestWebAudio.Control).setAllowed(false);
      yield* (yield* TestWebAudio.Control).setState("suspended");
      const refused = yield* Effect.forkChild(play(clip));
      yield* TestClock.adjust("1 second");
      const reasons = [bad, yield* Fiber.join(refused)].map(
        Result.mapError(({ reason }) => reason),
      );
      expect(reasons).toStrictEqual([Result.fail("NotSupported"), Result.fail("NotAllowed")]);
    }).pipe(Effect.provide(Layer.provideMerge(throughGain, TestWebAudio.layer()))),
  );
});
