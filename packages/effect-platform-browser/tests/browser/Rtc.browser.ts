/** The peer connection contract over each engine's own, plus what only real media and buffers show. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import { Rtc } from "@thomasfosterau/effect-platform-browser";
import { nextChannel, pair, rtcContract } from "../contract/Rtc.contract.ts";

const closedCleanly = ({ reason }: Socket.SocketError) =>
  Match.value(reason).pipe(
    Match.tag("SocketCloseError", ({ code }) => code === 1000),
    Match.orElse(() => false),
  );

describe.runIf("RTCPeerConnection" in globalThis)("Rtc", () => {
  rtcContract("browser", Rtc.layer);

  it.live("carries more than the browser will hold unsent, and closes after it", () =>
    Effect.gen(function* () {
      const { polite, impolite } = yield* pair;
      const total = yield* Effect.forkScoped(
        Effect.flatMap(nextChannel(impolite), ({ socket }) =>
          Socket.toStream(socket).pipe(
            Stream.catchIf(closedCleanly, () => Stream.empty),
            Stream.runFold(
              () => 0,
              (sum, bytes) => sum + bytes.length,
            ),
          ),
        ),
      );
      const { write } = yield* (yield* polite.channel("bulk")).writer;
      const chunk = new Uint8Array(16 * 1024);
      yield* Effect.forEach(Arr.range(1, 512), () => write(chunk), {
        concurrency: 1,
        discard: true,
      });
      yield* write(new Socket.CloseEvent());
      expect(yield* Fiber.join(total)).toBe(512 * chunk.length);
    }).pipe(Effect.scoped, Effect.provide(Rtc.layer)),
  );

  it.live("sends a track to a peer already connected", () =>
    Effect.gen(function* () {
      const canvas = document.createElement("canvas");
      canvas.getContext("2d");
      const video = canvas.captureStream();
      const track = yield* Effect.fromOption(Arr.head(video.getVideoTracks()));
      const { polite, impolite } = yield* pair;
      yield* polite.channel("first");
      yield* nextChannel(impolite);
      const sender = yield* polite.addTrack(track, video);
      const received = yield* Stream.runHead(impolite.tracks);
      expect(Option.map(received, (one) => [one.track.kind, one.streams.length])).toEqual(
        Option.some(["video", 1]),
      );
      yield* sender.replace(track.clone());
    }).pipe(Effect.scoped, Effect.provide(Rtc.layer)),
  );
});

describe.skipIf("RTCPeerConnection" in globalThis)("Rtc in a browser without it", () => {
  it.live("fails Unsupported", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Rtc.peer());
      expect(error.reason).toBe("Unsupported");
    }).pipe(Effect.scoped, Effect.provide(Rtc.layer)),
  );
});
