/** What `MediaSession` promises over a session: the double's, and each browser's. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { MediaSession } from "@thomasfosterau/effect-platform-browser";

/** Registers the contract over `layer`; `title` reads what the session shows now. */
export const mediaSessionContract = <R>(
  label: string,
  title: Effect.Effect<Option.Option<string>, never, R>,
  layer: Layer.Layer<R | MediaSession.MediaSession>,
): void => {
  describe(`MediaSession contract (${label})`, () => {
    it.live("shows metadata for the scope, and leaves later metadata alone", () =>
      Effect.gen(function* () {
        const during = yield* Effect.scoped(
          Effect.andThen(MediaSession.setMetadata({ title: "one" }), title),
        );
        const after = yield* title;
        const replaced = yield* Effect.scoped(
          Effect.gen(function* () {
            yield* Effect.scoped(
              Effect.gen(function* () {
                yield* MediaSession.setMetadata({ title: "two" });
                const later = yield* Effect.forkDetach(
                  Effect.scoped(
                    Effect.andThen(
                      MediaSession.setMetadata({ title: "three", artwork: [] }),
                      Effect.never,
                    ),
                  ),
                );
                yield* Effect.sleep("10 millis");
                yield* Effect.addFinalizer(() => Effect.void);

                return later;
              }),
            );
            return yield* title;
          }),
        );
        expect({ during, after, replaced }).toStrictEqual({
          during: Option.some("one"),
          after: Option.none(),
          replaced: Option.some("three"),
        });
      }).pipe(Effect.provide(layer)),
    );

    it.live("refuses a position past the end, and takes a live stream and a reset", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          MediaSession.setPosition({ duration: "1 minute", position: "2 minutes" }),
        );
        expect(error.reason).toBe("InvalidRequest");
        yield* MediaSession.setPosition({ duration: "Infinity", position: "2 minutes" });
        yield* MediaSession.setPosition({ duration: "1 minute", playbackRate: 2 });
        yield* MediaSession.setPosition({});
      }).pipe(Effect.provide(layer)),
    );

    it.live("keeps listening when the agent lacks one of the controls", () =>
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          Stream.runDrain(MediaSession.actions(["play", "skipad", "previousslide", "hangup"])),
        );
        yield* Effect.sleep("10 millis");
        expect(fiber.pollUnsafe()).toBeUndefined();
        yield* Fiber.interrupt(fiber);
      }).pipe(Effect.provide(layer)),
    );
  });
};
