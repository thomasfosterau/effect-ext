/** The windows contract, held by the double. */
import * as Effect from "effect/Effect";
import { Windows } from "@thomasfosterau/effect-platform-browser";
import { TestWindows } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { echo } from "./browser/fixtures/echo.ts";
import { windowsContract } from "./contract/Windows.contract.ts";

windowsContract(
  "double",
  Effect.gen(function* () {
    const { self, other } = yield* TestWindows.Control;
    yield* echo(other.peer, self.origin).pipe(
      Effect.provideService(Windows.Windows, other.windows),
      Effect.forkScoped,
    );

    return {
      self: self.window,
      origin: self.origin,
      peer: self.peer,
      peerOrigin: other.origin,
    };
  }),
  TestWindows.layer(),
);
