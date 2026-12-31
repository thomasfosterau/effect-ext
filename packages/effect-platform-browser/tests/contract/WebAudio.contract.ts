/**
 * What `WebAudio` promises of an audio context: the double's, and each
 * browser's. No case needs the context to start, which takes a click.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { type Frames, WebAudio } from "@thomasfosterau/effect-platform-browser";

/** A tenth of a second of silence, as a WAV file: 8000 Hz, 8-bit, mono. */
export const silence = (): Uint8Array => {
  const samples = 800;
  const bytes = new Uint8Array(44 + samples).fill(128);
  const view = new DataView(bytes.buffer);
  const ascii = new TextEncoder();
  bytes.set(ascii.encode("RIFF"), 0);
  view.setUint32(4, 36 + samples, true);
  bytes.set(ascii.encode("WAVEfmt "), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  bytes.set(ascii.encode("data"), 36);
  view.setUint32(40, samples, true);
  return bytes;
};

/** Registers the contract over `layer`, whose frames run by themselves. */
export const webAudioContract = (
  label: string,
  layer: Layer.Layer<WebAudio.WebAudio | Frames.Frames>,
): void => {
  describe(`WebAudio contract (${label})`, () => {
    it.live("closes the context with its scope, which ends its states", () =>
      Effect.gen(function* () {
        const [context, states] = yield* Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* WebAudio.context();
            const fiber = yield* Effect.forkDetach(Stream.runLast(WebAudio.states(opened)), {
              startImmediately: true,
            });
            yield* Effect.sleep("20 millis");

            return [opened, fiber] as const;
          }),
        );
        expect(yield* Fiber.join(states)).toStrictEqual(Option.some("closed"));
        expect(context.state).toBe("closed");
        expect((yield* Effect.flip(WebAudio.resume(context))).reason).toBe("InvalidState");
      }).pipe(Effect.provide(layer)),
    );

    it.live("decodes a file without taking its bytes, and refuses what is not audio", () =>
      Effect.gen(function* () {
        const context = yield* WebAudio.context();
        const bytes = silence();
        const buffer = yield* WebAudio.decode(context, bytes);
        expect({
          channels: buffer.numberOfChannels,
          left: bytes.byteLength,
          samples: buffer.getChannelData(0).length,
        }).toStrictEqual({
          samples: buffer.length,
          channels: 1,
          left: 844,
        });
        const errors = yield* Effect.forEach(
          [new Uint8Array(), new Uint8Array(1)],
          (nothing) => Effect.flip(WebAudio.decode(context, nothing)),
          { concurrency: 1 },
        );
        expect(errors.map(({ reason }) => reason)).toStrictEqual(["InvalidData", "InvalidData"]);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.live("renders a graph offline", () =>
      Effect.gen(function* () {
        const buffer = yield* WebAudio.render(
          { numberOfChannels: 2, length: 4800, sampleRate: 48_000 },
          (context) =>
            Effect.sync(() => {
              context.createBufferSource().connect(context.destination);
            }),
        );
        expect([buffer.duration, buffer.numberOfChannels]).toStrictEqual([0.1, 2]);
        const mono = yield* WebAudio.render({ length: 1, sampleRate: 48_000 }, () => Effect.void);
        expect(mono.numberOfChannels).toBe(1);
        const error = yield* Effect.flip(
          WebAudio.render({ length: 1, sampleRate: 48_000 }, () => Effect.fail("no graph")),
        );
        expect(error).toBe("no graph");
      }).pipe(Effect.provide(layer)),
    );

    it.live("reads an analyser once per frame", () =>
      Effect.gen(function* () {
        const context = yield* WebAudio.context();
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        const time = yield* Stream.runCollect(Stream.take(WebAudio.levels(analyser), 2));
        const bins = yield* Stream.runCollect(
          Stream.take(WebAudio.levels(analyser, { kind: "frequency" }), 1),
        );
        expect({
          time: time.map(({ length }) => length),
          bins: bins.map(({ length }) => length),
          fresh: time[0] !== time[1],
        }).toStrictEqual({ time: [256, 256], bins: [128], fresh: true });
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
  });
};
