import * as Layer from "effect/Layer";
import {
  Frames,
  MediaQuery,
  Navigator,
  PageVisibility,
} from "@thomasfosterau/effect-platform-browser";
import { uiSourcesContract } from "../contract/UiSources.contract.ts";

uiSourcesContract(
  "browser",
  Layer.mergeAll(MediaQuery.layer, PageVisibility.layer, Navigator.layer, Frames.layer),
);
