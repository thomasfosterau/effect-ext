import { TestBroadcast } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { broadcastContract } from "./contract/Broadcast.contract.ts";

broadcastContract("double", TestBroadcast.layer);
