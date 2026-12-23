/** The pointer lock contract over each engine's own. */
import * as Effect from "effect/Effect";
import { PointerLock } from "@thomasfosterau/effect-platform-browser";
import { pointerLockContract } from "../contract/PointerLock.contract.ts";
import { fromClick } from "./click.ts";

pointerLockContract(
  "browser",
  { fromClick, element: Effect.sync(() => document.body) },
  PointerLock.layer,
);
