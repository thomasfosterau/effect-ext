import { TestNavigation } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { navigationContract } from "./contract/Navigation.contract.ts";

navigationContract("double, Navigation API", TestNavigation.layer());
navigationContract("double, history", TestNavigation.layer({ api: "history" }));
