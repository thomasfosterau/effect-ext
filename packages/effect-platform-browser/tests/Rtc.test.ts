/** `Rtc` where the contract does not reach: failures, tracks, back-pressure and ignored offers. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import { Rtc } from "@thomasfosterau/effect-platform-browser";
import { TestRtc } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { negotiate, nextChannel, pair } from "./contract/Rtc.contract.ts";

const track = Object.assign(new EventTarget(), {
  id: "1",
  kind: "video",
  label: "camera",
  readyState: "live" as const,
  stop: () => {},
});

const CANDIDATE = { candidate: "a", sdpMid: "0", sdpMLineIndex: 0 };

/** A channel whose buffer the test fills and drains. */
class StubChannel extends EventTarget {
  readonly label = "stub";
  readyState: RTCDataChannelState = "open";
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  binaryType: BinaryType = "blob";
  readonly sent: Array<string | Uint8Array> = [];
  send(data: string | Uint8Array): void {
    if (data === "refused") throw new TypeError("refused");
    this.sent.push(data);
    this.bufferedAmount = 2 * 1024 * 1024;
  }
  close(): void {}
}

/** The service over a connection that holds one `StubChannel` and never has a description. */
const stubbed = (channel: StubChannel) => {
  class Connection extends EventTarget implements Rtc.PeerConnectionLike {
    readonly connectionState = "new";
    readonly signalingState = "stable";
    readonly localDescription = null;
    createOffer = () => Promise.reject(new DOMException("no", "OperationError"));
    setLocalDescription = async () => {};
    setRemoteDescription = async () => {};
    addIceCandidate = async () => {};
    createDataChannel = () => channel;
    addTrack = () => ({ replaceTrack: async () => {} });
    removeTrack = () => {};
    close = () => {};
  }
  return Rtc.make(Connection);
};

const text = (chunk: string | Uint8Array) =>
  chunk instanceof Uint8Array ? new TextDecoder().decode(chunk) : chunk;

/** Why a waiting read of `far`'s channel to `near` fails once `lose` has run. */
const failure = (far: Rtc.Peer, near: Rtc.Peer, lose: Effect.Effect<void>) =>
  Effect.gen(function* () {
    yield* far.channel("chat");
    const { socket } = yield* nextChannel(near);
    const { pull } = yield* socket.reader;
    const pulling = yield* Effect.forkChild(Effect.flip(pull), { startImmediately: true });
    yield* lose;

    return (yield* Fiber.join(pulling)).reason._tag;
  });

describe("Rtc", () => {
  it.effect("says why a call does not fit", () =>
    Effect.gen(function* () {
      const peer = yield* Rtc.peer();
      const answer = yield* Effect.flip(peer.accept({ type: "answer", sdp: "peer 0" }));
      expect(answer.message).toBe("rtc.accept: InvalidState");
      const offer = yield* Effect.flip(peer.answer({ type: "offer", sdp: "nonsense" }));
      expect(offer.reason).toBe("Negotiation");
      yield* (yield* Rtc.peer()).offer();
      yield* peer.answer({ type: "offer", sdp: "peer 1" });
      const candidate = yield* Effect.flip(peer.addCandidate(CANDIDATE));
      expect(candidate.reason).toBe("Negotiation");
      const channel = yield* Effect.flip(peer.channel("c", { negotiated: true, id: 1 }));
      expect(channel.reason).toBe("Failed");
      const closed = yield* Effect.scoped(Rtc.peer());
      const errors = yield* Effect.all(
        [
          Effect.flip(closed.offer()),
          Effect.flip(closed.accept({ type: "answer", sdp: "peer 0" })),
          Effect.flip(closed.channel("late")),
          Effect.flip(closed.addTrack(track)),
        ],
        { concurrency: 1 },
      );
      expect(errors.map(({ reason }) => reason)).toEqual(Array(4).fill("InvalidState"));
    }).pipe(Effect.scoped, Effect.provide(TestRtc.layer())),
  );

  it.effect("makes an offer with options, and fails one the browser won't make", () =>
    Effect.gen(function* () {
      const peer = yield* Rtc.peer();
      expect(yield* peer.offer({ iceRestart: true })).toEqual({ type: "offer", sdp: "peer 0" });
      const stub = yield* stubbed(new StubChannel()).peer();
      const refused = yield* Effect.flip(stub.offer({ iceRestart: true }));
      const missing = yield* Effect.flip(stub.offer());
      expect([refused.reason, missing.reason]).toEqual(["Negotiation", "Failed"]);
    }).pipe(Effect.scoped, Effect.provide(TestRtc.layer())),
  );

  it.effect("sends a track, switches it, and takes it back with the scope", () =>
    Effect.gen(function* () {
      const { polite, impolite } = yield* pair;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const sender = yield* polite.addTrack(track);
          expect(yield* Stream.runHead(impolite.tracks)).toEqual(
            Option.some({ track, streams: [] }),
          );
          yield* sender.replace(track);
        }),
      );
      const scope = yield* Scope.make();
      yield* Effect.scoped(
        Effect.flatMap(Rtc.peer(), (peer) => Scope.provide(peer.addTrack(track), scope)),
      );
      // The peer is gone, so there is nothing left to take back.
      expect(yield* Effect.exit(Scope.close(scope, Exit.void))).toEqual(Exit.void);
    }).pipe(Effect.scoped, Effect.provide(TestRtc.layer())),
  );

  it.effect("fails the channels of a connection that is lost", () =>
    Effect.gen(function* () {
      const control = yield* TestRtc.Control;
      const { polite, impolite } = yield* pair;
      expect(yield* failure(polite, impolite, control.sever)).toBe("SocketReadError");
      expect(yield* control.states).toEqual(["failed", "failed"]);
    }).pipe(Effect.scoped, Effect.provide(TestRtc.layer())),
  );

  it.effect("fails the channels of a peer that the other closes", () =>
    Effect.gen(function* () {
      const control = yield* TestRtc.Control;
      const scope = yield* Scope.make();
      const far = yield* Scope.provide(Rtc.peer(), scope);
      const near = yield* Rtc.peer();
      yield* negotiate(far, near);
      expect(yield* failure(far, near, Scope.close(scope, Exit.void))).toBe("SocketReadError");
      expect(yield* control.states).toEqual(["closed", "disconnected"]);
    }).pipe(Effect.scoped, Effect.provide(TestRtc.layer())),
  );

  it.effect("holds writes while the browser has too much unsent", () =>
    Effect.gen(function* () {
      const channel = new StubChannel();
      const peer = yield* stubbed(channel).peer();
      const socket = yield* peer.channel("bulk");
      const writer = yield* socket.writer;
      const writing = yield* Effect.forkChild(
        writer.writeAll(["one", new TextEncoder().encode("two")]),
        { startImmediately: true },
      );
      yield* Effect.yieldNow;
      expect(channel.sent.map(text)).toEqual(["one"]);
      const drain = Effect.sync(() => {
        channel.bufferedAmount = 0;
        channel.dispatchEvent(new Event("bufferedamountlow"));
      });
      yield* drain;
      yield* Effect.repeat(Effect.yieldNow, { times: 10 });
      expect(channel.sent.map(text)).toEqual(["one", "two"]);
      yield* drain;
      yield* Fiber.join(writing);
      const refused = yield* Effect.flip(writer.write("refused"));
      expect(refused.reason._tag).toBe("SocketWriteError");
      // What is held back when the channel closes will never go.
      const held = yield* Effect.forkChild(Effect.flip(writer.write("three")), {
        startImmediately: true,
      });
      yield* Effect.yieldNow;
      channel.dispatchEvent(new Event("close"));
      expect((yield* Fiber.join(held)).reason._tag).toBe("SocketCloseError");
      expect((yield* Effect.flip(writer.write("four"))).reason._tag).toBe("SocketCloseError");
    }).pipe(Effect.scoped),
  );

  it.effect("opens a second channel without negotiating again", () =>
    Effect.gen(function* () {
      const { polite, impolite } = yield* pair;
      yield* polite.channel("one");
      const labels = yield* Effect.forkChild(
        Stream.runCollect(
          Stream.take(
            Stream.map(impolite.channels, ({ label }) => label),
            2,
          ),
        ),
        { startImmediately: true },
      );
      yield* Stream.runHead(Stream.filter(polite.connectionState, (now) => now === "connected"));
      yield* polite.channel("two");
      expect(yield* Fiber.join(labels)).toEqual(["one", "two"]);
    }).pipe(Effect.scoped, Effect.provide(TestRtc.layer())),
  );

  it.effect("keeps what a channel says before anyone reads", () =>
    Effect.gen(function* () {
      const { polite, impolite } = yield* pair;
      const ours = yield* polite.channel("chat");
      const theirs = yield* nextChannel(impolite);
      const { write } = yield* ours.writer;
      yield* write("early");
      yield* write(new TextEncoder().encode("bytes"));
      yield* write(new Socket.CloseEvent());
      yield* Effect.repeat(Effect.yieldNow, { times: 10 });
      const { pull } = yield* theirs.socket.reader;
      expect((yield* pull).map(text)).toEqual(["early", "bytes"]);
      expect((yield* Effect.flip(pull)).reason).toMatchObject({ code: 1000 });
    }).pipe(Effect.scoped, Effect.provide(TestRtc.layer())),
  );

  it.effect("ignores an offer that crosses the impolite peer's, and its candidates", () =>
    Effect.gen(function* () {
      const inbox = yield* Queue.unbounded<Rtc.Signal>();
      const sent = yield* Queue.unbounded<Rtc.Signal>();
      const peer = yield* Rtc.peer();
      yield* Effect.forkScoped(
        Rtc.perfectNegotiation(
          peer,
          {
            send: (signal) => Effect.asVoid(Queue.offer(sent, signal)),
            messages: Stream.fromQueue(inbox),
          },
          { polite: false },
        ),
      );
      yield* peer.channel("ours");
      expect(yield* Queue.take(sent)).toMatchObject({ description: { type: "offer" } });
      yield* Queue.offerAll(inbox, [
        { _tag: "Description", description: { type: "offer", sdp: "peer 0" } },
        { _tag: "Candidate", candidate: CANDIDATE },
      ]);
      yield* Effect.repeat(Effect.yieldNow, { times: 20 });
      expect(yield* peer.signalingState).toBe("have-local-offer");
    }).pipe(Effect.scoped, Effect.provide(TestRtc.layer())),
  );

  it.effect("makes no offer while another is being agreed", () =>
    Effect.gen(function* () {
      const sent = yield* Queue.unbounded<Rtc.Signal>();
      const peer = yield* Rtc.peer();
      yield* Effect.forkScoped(
        Rtc.perfectNegotiation(
          { ...peer, signalingState: Effect.succeed("have-remote-offer") },
          { send: (signal) => Effect.asVoid(Queue.offer(sent, signal)), messages: Stream.empty },
          { polite: true },
        ),
      );
      yield* peer.channel("ours");
      yield* Effect.repeat(Effect.yieldNow, { times: 20 });
      expect(yield* Queue.size(sent)).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(TestRtc.layer())),
  );

  it.effect("carries on after a candidate that does not fit", () =>
    Effect.gen(function* () {
      const peer = yield* Rtc.peer();
      const fiber = yield* Effect.forkScoped(
        Rtc.perfectNegotiation(
          peer,
          {
            send: () => Effect.void,
            messages: Stream.make({ _tag: "Candidate", candidate: CANDIDATE }),
          },
          { polite: true },
        ),
      );
      yield* Effect.repeat(Effect.yieldNow, { times: 20 });
      expect(fiber.pollUnsafe()).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(TestRtc.layer())),
  );

  it.effect("fails Unsupported where there are no peer connections", () =>
    Effect.gen(function* () {
      expect((yield* Rtc.Rtc).supported).toBe(false);
      expect((yield* Effect.flip(Rtc.peer())).reason).toBe("Unsupported");
    }).pipe(Effect.scoped, Effect.provide(TestRtc.layer({ supported: false }))),
  );
});
