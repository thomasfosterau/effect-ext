import { TestLocks } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { locksContract } from "./contract/Locks.contract.ts";

locksContract("double", TestLocks.layer());
