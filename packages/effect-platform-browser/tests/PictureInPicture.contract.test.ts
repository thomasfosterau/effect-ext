/** The picture-in-picture contract, held by the double. */
import * as Effect from "effect/Effect";
import { TestPictureInPicture } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { pictureInPictureContract } from "./contract/PictureInPicture.contract.ts";

pictureInPictureContract("double", Effect.void, TestPictureInPicture.layer());
