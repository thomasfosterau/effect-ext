/** The motion contract over each engine's window, with an event made here for a tilt. */
import * as Effect from "effect/Effect";
import { Motion } from "@thomasfosterau/effect-platform-browser";
import { motionContract } from "../contract/Motion.contract.ts";

motionContract(
  "browser",
  Effect.sync(() => {
    // Safari's `DeviceOrientationEvent` has no constructor.
    const tilt = Object.assign(new Event("deviceorientation"), { alpha: 0, beta: 45, gamma: 0 });
    globalThis.dispatchEvent(tilt);
  }),
  Motion.layer,
);
