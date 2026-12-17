import { Locks } from "@thomasfosterau/effect-platform-browser";
import { locksContract } from "../contract/Locks.contract.ts";

locksContract("browser", Locks.layer);
