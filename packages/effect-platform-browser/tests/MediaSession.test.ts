import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { MediaSession } from "@thomasfosterau/effect-platform-browser";
import { TestMediaSession } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const listen = (actions: ReadonlyArray<MediaSession.Action>, count: number) =>
  Effect.forkChild(Stream.runCollect(Stream.take(MediaSession.actions(actions), count)), {
    startImmediately: true,
  });

describe("MediaSession.actions", () => {
  it.effect("emits each press, and removes every handler when the stream ends", () =>
    Effect.gen(function* () {
      const control = yield* TestMediaSession.Control;
      const pressed = yield* listen(["play", "seekto", "seekforward"], 3);
      const during = yield* control.controls;
      yield* control.press("play");
      yield* control.press("seekto", { seekTime: 90, fastSeek: true });
      yield* control.press("seekforward", { seekOffset: 10 });
      const press = { seekTime: Option.none(), seekOffset: Option.none(), fastSeek: false };
      expect(yield* Fiber.join(pressed)).toStrictEqual([
        { ...press, action: "play" },
        {
          ...press,
          action: "seekto",
          seekTime: Option.some(Duration.seconds(90)),
          fastSeek: true,
        },
        { ...press, action: "seekforward", seekOffset: Option.some(Duration.seconds(10)) },
      ]);
      expect(during).toStrictEqual(["play", "seekto", "seekforward"]);
      expect(yield* control.controls).toStrictEqual([]);
      expect(yield* control.press("play")).toBe(false);
    }).pipe(Effect.provide(TestMediaSession.layer())),
  );

  it.effect("leaves a control to the stream that took it last", () =>
    Effect.gen(function* () {
      const control = yield* TestMediaSession.Control;
      const first = yield* listen(["play", "pause"], 1);
      const second = yield* listen(["play"], 1);
      yield* Fiber.interrupt(first);
      expect(yield* control.controls).toStrictEqual(["play"]);
      yield* control.press("play");
      expect(yield* Fiber.join(second)).toHaveLength(1);
    }).pipe(Effect.provide(TestMediaSession.layer())),
  );
});

describe("MediaSession", () => {
  it.effect("tells the session what is playing and how far through it is", () =>
    Effect.gen(function* () {
      const control = yield* TestMediaSession.Control;
      yield* MediaSession.setPlaybackState("playing");
      yield* MediaSession.setPosition({ duration: "5 minutes", position: "30 seconds" });
      expect(yield* control.playbackState).toBe("playing");
      expect(yield* control.position).toStrictEqual({ duration: 300, position: 30 });
    }).pipe(Effect.provide(TestMediaSession.layer())),
  );

  it.effect("shows no position for a live stream the agent can't describe", () =>
    Effect.gen(function* () {
      const control = yield* TestMediaSession.Control;
      yield* MediaSession.setPosition({ duration: "5 minutes", position: "30 seconds" });
      yield* MediaSession.setPosition({ duration: "Infinity", position: "30 seconds" });
      expect(yield* control.position).toStrictEqual({});
    }).pipe(Effect.provide(TestMediaSession.layer({ liveStreams: false }))),
  );

  it.effect("does nothing without the API", () =>
    Effect.gen(function* () {
      const control = yield* TestMediaSession.Control;
      expect(yield* Stream.runCollect(MediaSession.actions(["play"]))).toStrictEqual([]);
      yield* Effect.scoped(MediaSession.setMetadata({ title: "one" }));
      yield* MediaSession.setPlaybackState("playing");
      yield* MediaSession.setPosition({ position: "1 minute" });
      expect(yield* control.playbackState).toBe("none");
      expect(yield* control.position).toStrictEqual({});
    }).pipe(Effect.provide(TestMediaSession.layer({ supported: false }))),
  );
});
