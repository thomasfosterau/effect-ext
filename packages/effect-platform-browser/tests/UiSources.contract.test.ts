import * as Layer from "effect/Layer";
import {
  TestFrames,
  TestMediaQuery,
  TestNavigator,
  TestPageVisibility,
} from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { uiSourcesContract } from "./contract/UiSources.contract.ts";

uiSourcesContract(
  "doubles",
  Layer.mergeAll(
    TestMediaQuery.layer(),
    TestPageVisibility.layer(),
    TestNavigator.layer(),
    TestFrames.layer(),
  ),
);
