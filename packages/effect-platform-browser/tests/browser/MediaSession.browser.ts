import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { MediaSession } from "@thomasfosterau/effect-platform-browser";
import { mediaSessionContract } from "../contract/MediaSession.contract.ts";

mediaSessionContract(
  "browser",
  Effect.sync(() =>
    Option.map(Option.fromNullishOr(navigator.mediaSession.metadata), ({ title }) => title),
  ),
  MediaSession.layer,
);
