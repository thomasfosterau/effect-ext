import * as Layer from "effect/Layer";
import { Frames, Gamepads } from "@thomasfosterau/effect-platform-browser";
import { gamepadsContract } from "../contract/Gamepads.contract.ts";

gamepadsContract("browser", Layer.merge(Gamepads.layer, Frames.layer));
