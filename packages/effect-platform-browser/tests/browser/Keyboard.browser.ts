/** The keyboard contract over Chromium's own, and `Unsupported` elsewhere. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Keyboard } from "@thomasfosterau/effect-platform-browser";
import { keyboardContract } from "../contract/Keyboard.contract.ts";

// Only a top-level page may lock keys, and Vitest runs this one in a frame,
// so the contract borrows the page above.
const page: Option.Option<{
  readonly navigator: { readonly keyboard?: Keyboard.KeyboardLike; readonly onLine: boolean };
}> = Option.fromNullishOr(globalThis.top);

Option.match(
  Option.flatMap(page, ({ navigator }) => Option.fromUndefinedOr(navigator.keyboard)),
  {
    onSome: (keyboard) =>
      keyboardContract("browser", Layer.succeed(Keyboard.Keyboard, Keyboard.make(keyboard))),
    onNone: () =>
      describe("Keyboard in a browser without it", () => {
        it.live("fails Unsupported", () =>
          Effect.gen(function* () {
            expect((yield* Effect.flip(Keyboard.layoutMap)).reason).toBe("Unsupported");
          }).pipe(Effect.provide(Keyboard.layer)),
        );
      }),
  },
);
