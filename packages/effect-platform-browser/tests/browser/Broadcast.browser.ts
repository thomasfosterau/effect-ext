import { Broadcast } from "@thomasfosterau/effect-platform-browser";
import { broadcastContract } from "../contract/Broadcast.contract.ts";

broadcastContract("browser", Broadcast.layer);
