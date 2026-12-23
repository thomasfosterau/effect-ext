/** The motion contract over each engine that has the events, with an event made here for a tilt. */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Motion } from "@thomasfosterau/effect-platform-browser";
import { motionContract } from "../contract/Motion.contract.ts";

// An engine without the events has nothing to hold to it.
Option.map(
  Option.fromUndefinedOr<typeof globalThis.DeviceOrientationEvent>(
    globalThis.DeviceOrientationEvent,
  ),
  (Tilt) =>
    motionContract(
      "browser",
      Effect.sync(() => {
        globalThis.dispatchEvent(new Tilt("deviceorientation", { beta: 45 }));
      }),
      Motion.layer,
    ),
);
