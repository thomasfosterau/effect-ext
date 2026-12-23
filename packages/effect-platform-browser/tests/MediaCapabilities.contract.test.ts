/** The media capabilities contract, held by the double, and what only it can say. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { MediaCapabilities } from "@thomasfosterau/effect-platform-worker-shared";
import { TestMediaCapabilities } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { mediaCapabilitiesContract } from "./contract/MediaCapabilities.contract.ts";

mediaCapabilitiesContract("double", TestMediaCapabilities.layer());

const audio = { contentType: "audio/flac" };
const none = { supported: false, smooth: false, powerEfficient: false };

describe("TestMediaCapabilities", () => {
  it.effect("gives the scripted answers", () =>
    Effect.gen(function* () {
      expect(yield* MediaCapabilities.encodingInfo({ type: "record", audio })).toStrictEqual(none);
    }).pipe(Effect.provide(TestMediaCapabilities.layer({ encoding: () => none }))),
  );

  it.effect("builds the unsupported service when asked", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(MediaCapabilities.decodingInfo({ type: "file", audio }));
      expect(error.reason).toBe("Unsupported");
    }).pipe(Effect.provide(TestMediaCapabilities.layer({ supported: false }))),
  );
});
