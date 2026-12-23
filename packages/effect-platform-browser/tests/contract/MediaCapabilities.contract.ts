/** What `MediaCapabilities` promises: over the double's answers, and in each browser. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MediaCapabilities } from "@thomasfosterau/effect-platform-worker-shared";

/** Registers the contract over `layer`. */
export const mediaCapabilitiesContract = (label: string, layer: Layer.Layer<never>): void => {
  describe(`MediaCapabilities contract (${label})`, () => {
    it.live("says how well a codec every engine plays is handled", () =>
      Effect.gen(function* () {
        const { supported } = yield* MediaCapabilities.MediaCapabilities;
        const audio = { contentType: 'audio/webm; codecs="opus"' };
        const info = yield* MediaCapabilities.decodingInfo({ type: "file", audio });
        expect({ api: supported, codec: info.supported }).toStrictEqual({ api: true, codec: true });
      }).pipe(Effect.provide(layer)),
    );
  });
};
