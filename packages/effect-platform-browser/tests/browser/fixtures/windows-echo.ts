/** The other page of the windows contract: runs in an iframe, and answers its parent. */
import * as Effect from "effect/Effect";
import { Windows } from "@thomasfosterau/effect-platform-browser";
import { echo } from "./echo.ts";

// `location.origin` is `"null"` in a page made with `srcdoc`; its own origin is not.
Effect.runFork(Effect.scoped(echo(parent, self.origin)).pipe(Effect.provide(Windows.layer)));
