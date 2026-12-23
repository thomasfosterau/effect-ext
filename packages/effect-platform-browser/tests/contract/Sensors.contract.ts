/** What `Sensors` promises of a device without one: the double's, and each engine's. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Sensors } from "@thomasfosterau/effect-platform-worker-shared";

/** Registers the contract over `layer`, where nothing can be read. */
export const sensorsContract = <R>(label: string, layer: Layer.Layer<R>): void => {
  describe(`Sensors contract (${label})`, () => {
    it.live("fails, rather than staying silent, where there is nothing to read", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(Stream.runHead(Sensors.readings("Gyroscope")));
        expect(["Unsupported", "NotReadable", "NotAllowed"]).toContain(error.reason);
      }).pipe(Effect.provide(layer)),
    );
  });
};
