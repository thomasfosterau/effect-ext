/** What `Motion` promises of a device with the events: the double's, and each engine's. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Motion } from "@thomasfosterau/effect-platform-browser";

/** Registers the contract over `layer`; `tilt` holds the device at 45° front to back. */
export const motionContract = <R>(
  label: string,
  tilt: Effect.Effect<void, never, R>,
  layer: Layer.Layer<R | Motion.Motion>,
): void => {
  describe(`Motion contract (${label})`, () => {
    it.live("answers for the permission, and reads each tilt", () =>
      Effect.gen(function* () {
        // Granted unless the engine has a prompt, which a machine without one denies.
        expect(["granted", "denied"]).toContain(yield* Motion.requestPermission);
        const tilted = Stream.filter(Motion.orientation(), ({ beta }) => Option.contains(beta, 45));
        const first = yield* Effect.forkChild(Stream.runHead(tilted), { startImmediately: true });
        yield* tilt;
        expect(Option.isSome(yield* Fiber.join(first))).toBe(true);
      }).pipe(Effect.provide(layer)),
    );
  });
};
