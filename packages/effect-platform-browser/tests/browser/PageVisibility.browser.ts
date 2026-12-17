import { PageVisibility } from "@thomasfosterau/effect-platform-browser";
import { pageVisibilityContract } from "../contract/PageVisibility.contract.ts";

pageVisibilityContract("browser", PageVisibility.layer);
