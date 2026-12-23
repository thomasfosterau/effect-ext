/** The pointer lock contract, held by the double. */
import { identity } from "effect/Function";
import { TestPointerLock } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { pointerLockContract } from "./contract/PointerLock.contract.ts";

pointerLockContract(
  "double",
  {
    fromClick: identity,
    element: TestPointerLock.Control.useSync((control) => control.element()),
  },
  TestPointerLock.layer(),
);
