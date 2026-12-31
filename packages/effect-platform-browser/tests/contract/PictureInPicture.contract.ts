/** What `PictureInPicture` promises of a window: the double's, and Chromium's. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import { PictureInPicture } from "@thomasfosterau/effect-platform-browser";

/** Registers the contract over `layer`; `gesture` is the click a window needs. */
export const pictureInPictureContract = <R>(
  label: string,
  gesture: Effect.Effect<void>,
  layer: Layer.Layer<R | PictureInPicture.PictureInPicture>,
): void => {
  describe(`PictureInPicture contract (${label})`, () => {
    it.live("opens a window for the scope", () =>
      Effect.gen(function* () {
        yield* gesture;
        const [window, during, waiting] = yield* Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* PictureInPicture.documentWindow({ width: 300, height: 200 });
            const fiber = yield* Effect.forkDetach(PictureInPicture.closed(opened), {
              startImmediately: true,
            });

            return [opened, opened.closed, fiber] as const;
          }),
        );
        yield* Fiber.join(waiting);
        yield* PictureInPicture.closed(window);
        expect({ during, after: window.closed }).toStrictEqual({ during: false, after: true });
      }).pipe(Effect.provide(layer)),
    );
  });
};
