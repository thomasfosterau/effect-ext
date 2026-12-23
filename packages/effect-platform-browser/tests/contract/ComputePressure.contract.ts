/** What `ComputePressure` promises: the double's, and Chromium's. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ComputePressure } from "@thomasfosterau/effect-platform-worker-shared";

/**
 * Registers the contract over `layer`. `readable` says whether the machine
 * gives any reading at all.
 */
export const computePressureContract = <R>(
  label: string,
  layer: Layer.Layer<R>,
  readable: Effect.Effect<boolean> = Effect.succeed(true),
): void => {
  describe(`ComputePressure contract (${label})`, () => {
    it.live("says how busy the machine is now, each time it is asked", ({ skip }) =>
      Effect.gen(function* () {
        if (!(yield* readable)) skip("this machine gives no pressure readings");
        const now = Stream.runCollect(
          Stream.take(ComputePressure.pressure("cpu", { sampleInterval: "200 millis" }), 1),
        );
        const readings = [...(yield* now), ...(yield* now)];
        expect(readings).toHaveLength(2);
        expect(["nominal", "fair", "serious", "critical"]).toEqual(
          expect.arrayContaining(readings.map(({ state }) => state)),
        );
      }).pipe(Effect.provide(layer)),
    );
  });
};
