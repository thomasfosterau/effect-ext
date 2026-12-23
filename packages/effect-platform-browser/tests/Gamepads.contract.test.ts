/** The gamepads contract, held by the double. */
import * as Layer from "effect/Layer";
import { TestFrames, TestGamepads } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { gamepadsContract } from "./contract/Gamepads.contract.ts";

gamepadsContract("double", Layer.merge(TestGamepads.layer(), TestFrames.layer()));
