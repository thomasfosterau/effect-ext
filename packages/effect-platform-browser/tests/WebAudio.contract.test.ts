/** The Web Audio contract, held by the double over a timer's frames. */
import * as Layer from "effect/Layer";
import { Frames } from "@thomasfosterau/effect-platform-browser";
import { TestWebAudio } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { webAudioContract } from "./contract/WebAudio.contract.ts";

const timers: Array<ReturnType<typeof setTimeout>> = [];

webAudioContract(
  "double",
  Layer.merge(
    TestWebAudio.layer(),
    Layer.succeed(
      Frames.Frames,
      Frames.make({
        animation: {
          requestAnimationFrame: (callback) =>
            timers.push(setTimeout(() => callback(performance.now()), 1)) - 1,
          cancelAnimationFrame: (handle) => clearTimeout(timers[handle]),
        },
      }),
    ),
  ),
);
