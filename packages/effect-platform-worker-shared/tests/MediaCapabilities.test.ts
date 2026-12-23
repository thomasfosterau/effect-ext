import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { MediaCapabilities } from "@thomasfosterau/effect-platform-worker-shared";
import { installGlobals } from "./globals.ts";

const audio = { contentType: "audio/webm; codecs=opus" };

/** As the platform's: its methods read `this`, and its answers carry more than the three flags. */
class FakeCapabilities {
  readonly answer = { supported: true, smooth: true, powerEfficient: false, configuration: {} };
  decodingInfo(this: FakeCapabilities, { type }: MediaDecodingConfiguration) {
    return type === "file"
      ? Promise.resolve(this.answer)
      : Promise.reject(new TypeError("not a configuration"));
  }
  encodingInfo(this: FakeCapabilities) {
    return Promise.reject(new DOMException("odd", "UnknownError"));
  }
}
installGlobals({ navigator: { mediaCapabilities: new FakeCapabilities() } });

describe("MediaCapabilities", () => {
  it.effect("asks the ambient navigator, and says why it did not answer", () =>
    Effect.gen(function* () {
      const answers = yield* Effect.all(
        [
          MediaCapabilities.decodingInfo({ type: "file", audio }),
          MediaCapabilities.decodingInfo({ type: "webrtc", audio }),
          MediaCapabilities.encodingInfo({ type: "record", audio }),
        ],
        { concurrency: 1, mode: "result" },
      );
      expect(answers.map(Result.mapError(({ reason }) => reason))).toStrictEqual([
        Result.succeed({ supported: true, smooth: true, powerEfficient: false }),
        Result.fail("InvalidRequest"),
        Result.fail("Failed"),
      ]);
    }),
  );

  it.effect("fails Unsupported without the API", () =>
    Effect.gen(function* () {
      const missing = MediaCapabilities.make();
      const errors = yield* Effect.all(
        [
          Effect.flip(missing.decodingInfo({ type: "file", audio })),
          Effect.flip(missing.encodingInfo({ type: "record", audio })),
        ],
        { concurrency: 1 },
      );
      expect(errors.map(({ reason }) => reason)).toStrictEqual(["Unsupported", "Unsupported"]);
    }),
  );
});
