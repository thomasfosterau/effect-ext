/** The motion contract, held by the double. */
import { TestMotion } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { motionContract } from "./contract/Motion.contract.ts";

motionContract(
  "double",
  TestMotion.Control.use((control) => control.tilt({ beta: 45 })),
  TestMotion.layer(),
);
