import * as Layer from "effect/Layer";
import { sensorsContract } from "../contract/Sensors.contract.ts";

// No machine that runs this suite has a gyroscope.
sensorsContract("browser", Layer.empty);
