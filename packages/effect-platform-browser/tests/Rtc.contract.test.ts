/** The peer connection contract over the in-memory double. */
import { TestRtc } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { rtcContract } from "./contract/Rtc.contract.ts";

rtcContract("double", TestRtc.layer());
