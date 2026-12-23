/** The pointer lock contract, held by the double. */
import * as Effect from "effect/Effect";
import { TestPointerLock } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { pointerLockContract } from "./contract/PointerLock.contract.ts";

pointerLockContract(
  "double",
  {
    gesture: Effect.void,
    element: TestPointerLock.Control.useSync((control) => control.element()),
  },
  TestPointerLock.layer(),
);
