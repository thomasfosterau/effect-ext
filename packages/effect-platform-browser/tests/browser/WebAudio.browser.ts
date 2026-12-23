/** The Web Audio contract over real contexts, and what only a browser shows. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { AudioOutput, Frames, WebAudio } from "@thomasfosterau/effect-platform-browser";
import { silence, webAudioContract } from "../contract/WebAudio.contract.ts";
import { click } from "./click.ts";

webAudioContract("browser", Layer.merge(WebAudio.layer, Frames.layer));

describe("WebAudio in the browser", () => {
  it.live("loads a worklet module, and says when one does not load", () =>
    Effect.gen(function* () {
      const context = yield* WebAudio.context();
      yield* WebAudio.worklet(context, "data:text/javascript,registerProcessor");
      const error = yield* Effect.flip(WebAudio.worklet(context, "/no-such-worklet.js"));
      expect(error.reason).toBe("LoadFailed");
    }).pipe(Effect.scoped, Effect.provide(WebAudio.layer)),
  );

  it.live("starts after a click, and plays a clip to its end", ({ skip }) =>
    Effect.gen(function* () {
      const context = yield* WebAudio.context();
      const before = navigator.userActivation.hasBeenActive;
      yield* click;
      const started = yield* Effect.timeoutOption(WebAudio.resume(context), "5 seconds");
      // Firefox waits for an audio device, which a CI machine does not have.
      if (Option.isNone(started)) skip("the context never started: no audio device");
      expect({ before, state: context.state }).toStrictEqual({ before: false, state: "running" });
      yield* AudioOutput.play(silence(), "audio/wav").pipe(
        Effect.provide(WebAudio.layerAudioOutput(context)),
      );
    }).pipe(Effect.scoped, Effect.provide(WebAudio.layer)),
  );
});
