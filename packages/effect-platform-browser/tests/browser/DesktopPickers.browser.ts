/**
 * Desktop Chromium has all three services and the others none. Each needs a
 * gesture or a permission the suite does not give, so what an engine shows here
 * is how it refuses.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { EyeDropper, LocalFonts, Screens } from "@thomasfosterau/effect-platform-browser";

const reasons = Effect.gen(function* () {
  const color = yield* Effect.flip(EyeDropper.pick);
  const fonts = yield* Effect.flip(LocalFonts.query());
  const screens = yield* Effect.flip(Stream.runDrain(Screens.details));

  return [color.reason, fonts.reason, screens.reason];
}).pipe(Effect.provide([EyeDropper.layer, LocalFonts.layer, Screens.layer]));

describe.runIf("EyeDropper" in globalThis)("the desktop pickers", () => {
  it.live("are refused without a user gesture", () =>
    Effect.gen(function* () {
      expect(yield* reasons).toStrictEqual(["NotAllowed", "NotAllowed", "NotAllowed"]);
    }),
  );

  it.live("read one screen as not extended", () =>
    Effect.gen(function* () {
      expect(yield* Screens.isExtended).toBe(false);
    }).pipe(Effect.provide(Screens.layer)),
  );
});

describe.skipIf("EyeDropper" in globalThis)("the desktop pickers in a browser without them", () => {
  it.live("are unsupported", () =>
    Effect.gen(function* () {
      expect(yield* reasons).toStrictEqual(["Unsupported", "Unsupported", "Unsupported"]);
    }),
  );
});
