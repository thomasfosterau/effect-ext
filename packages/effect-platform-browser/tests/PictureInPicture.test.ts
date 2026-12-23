import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { PictureInPicture } from "@thomasfosterau/effect-platform-browser";
import { TestPictureInPicture } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const attempts = (video: PictureInPicture.VideoLike) =>
  Effect.all(
    [
      Effect.flip(Effect.scoped(PictureInPicture.video(video))),
      Effect.flip(Effect.scoped(PictureInPicture.documentWindow())),
    ],
    { concurrency: 1 },
  ).pipe(Effect.map((errors) => errors.map(({ reason }) => reason)));

describe("PictureInPicture.video", () => {
  it.effect("floats the video for the scope", () =>
    Effect.gen(function* () {
      const control = yield* TestPictureInPicture.Control;
      const during = yield* Effect.scoped(
        Effect.andThen(PictureInPicture.video(control.video()), control.floating),
      );
      expect(during).toStrictEqual({ video: true, window: false });
      expect(yield* control.floating).toStrictEqual({ video: false, window: false });
    }).pipe(Effect.provide(TestPictureInPicture.layer())),
  );

  it.effect("does not send back a video that took its place, nor one already gone", () =>
    Effect.gen(function* () {
      const control = yield* TestPictureInPicture.Control;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* PictureInPicture.video(control.video());
              yield* Effect.forkDetach(
                Effect.scoped(
                  Effect.andThen(PictureInPicture.video(control.video()), Effect.never),
                ),
                { startImmediately: true },
              );
              yield* Effect.yieldNow;
            }),
          );
          expect(yield* control.floating).toStrictEqual({ video: true, window: false });
        }),
      );
      yield* Effect.scoped(Effect.andThen(PictureInPicture.video(control.video()), control.close));
      expect(yield* control.floating).toStrictEqual({ video: false, window: false });
    }).pipe(Effect.provide(TestPictureInPicture.layer())),
  );

  it.effect("says why a request was refused", () =>
    Effect.gen(function* () {
      const control = yield* TestPictureInPicture.Control;
      const refused = yield* Effect.forEach(
        ["NotAllowedError", "InvalidStateError", "OddError"],
        (name) =>
          Effect.andThen(
            control.refuseNext(name),
            Effect.flip(Effect.scoped(PictureInPicture.video(control.video()))),
          ),
        { concurrency: 1 },
      );
      expect(refused.map(({ reason }) => reason)).toStrictEqual([
        "NotAllowed",
        "InvalidState",
        "Failed",
      ]);
    }).pipe(Effect.provide(TestPictureInPicture.layer())),
  );

  it.effect("is Unsupported for an element that cannot float, and without either API", () =>
    Effect.gen(function* () {
      const plain = yield* Effect.flip(Effect.scoped(PictureInPicture.video(new EventTarget())));
      expect(plain.reason).toBe("Unsupported");
      const { control } = TestPictureInPicture.make();
      const missing = yield* attempts(control.video()).pipe(
        Effect.provide(TestPictureInPicture.layer({ video: false, document: false })),
      );
      expect(missing).toStrictEqual(["Unsupported", "Unsupported"]);
    }).pipe(Effect.provide(TestPictureInPicture.layer())),
  );
});

describe("PictureInPicture.documentWindow", () => {
  it.effect("closes the window open before it", () =>
    Effect.gen(function* () {
      const control = yield* TestPictureInPicture.Control;
      const first = yield* PictureInPicture.documentWindow();
      const second = yield* PictureInPicture.documentWindow({ width: 100, height: 50 });
      expect(yield* control.floating).toStrictEqual({ video: false, window: true });
      expect([first.closed, second.closed]).toStrictEqual([true, false]);
      yield* PictureInPicture.closed(first);
      expect(yield* control.requested).toStrictEqual([{}, { width: 100, height: 50 }]);
    }).pipe(Effect.scoped, Effect.provide(TestPictureInPicture.layer())),
  );
});
