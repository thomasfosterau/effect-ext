import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MediaCapabilities } from "@thomasfosterau/effect-platform-worker-shared";
import { mediaCapabilitiesContract } from "../contract/MediaCapabilities.contract.ts";

mediaCapabilitiesContract("browser", Layer.empty);

describe("MediaCapabilities in the browser", () => {
  it.live("fails InvalidRequest for a configuration with neither audio nor video", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(MediaCapabilities.decodingInfo({ type: "file" }));
      expect(error.reason).toBe("InvalidRequest");
    }),
  );
});
