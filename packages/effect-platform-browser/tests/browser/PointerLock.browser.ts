/** The pointer lock contract over each engine's own, and its refusal without a click. */
import * as Effect from "effect/Effect";
import { PointerLock } from "@thomasfosterau/effect-platform-browser";
import { pointerLockContract } from "../contract/PointerLock.contract.ts";
import { click } from "./click.ts";

pointerLockContract(
  "browser",
  { gesture: click, element: Effect.sync(() => document.body) },
  PointerLock.layer,
);
