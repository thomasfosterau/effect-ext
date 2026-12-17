import { TestPageVisibility } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { pageVisibilityContract } from "./contract/PageVisibility.contract.ts";

pageVisibilityContract("double", TestPageVisibility.layer());
