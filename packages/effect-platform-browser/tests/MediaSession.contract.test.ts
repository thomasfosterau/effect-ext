/** The media session contract, held by the double. */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { TestMediaSession } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { mediaSessionContract } from "./contract/MediaSession.contract.ts";

mediaSessionContract(
  "double",
  TestMediaSession.Control.use(({ metadata }) =>
    Effect.map(
      metadata,
      Option.flatMap(({ title }) => Option.fromUndefinedOr(title)),
    ),
  ),
  TestMediaSession.layer({ unavailable: ["previousslide"] }),
);
