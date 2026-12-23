/** The picture-in-picture contract over Chromium's document windows, and refusals in every engine. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { PictureInPicture } from "@thomasfosterau/effect-platform-browser";
import { pictureInPictureContract } from "../contract/PictureInPicture.contract.ts";
import { click } from "./click.ts";

// Only a top-level page may open the window, and Vitest runs this one in a
// frame, so the contract borrows the page above. An engine without the API
// has nothing to hold to it.
const page: Option.Option<{
  readonly documentPictureInPicture?: PictureInPicture.DocumentPictureInPictureLike;
  readonly closed: boolean;
}> = Option.fromNullishOr(globalThis.top);

Option.map(
  Option.flatMap(page, ({ documentPictureInPicture }) =>
    Option.fromUndefinedOr(documentPictureInPicture),
  ),
  (document) =>
    pictureInPictureContract(
      "browser",
      click,
      Layer.succeed(PictureInPicture.PictureInPicture, PictureInPicture.make({ document })),
    ),
);

describe("PictureInPicture in the browser", () => {
  it.live("refuses a video with nothing to show", () =>
    Effect.gen(function* () {
      const video = document.createElement("video");
      const error = yield* Effect.flip(Effect.scoped(PictureInPicture.video(video)));
      expect(["InvalidState", "NotAllowed", "Unsupported"]).toContain(error.reason);
    }).pipe(Effect.provide(PictureInPicture.layer)),
  );
});
