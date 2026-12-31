/**
 * WebRTC within one process, for tests of code that uses `Rtc`:
 * {@link layer} provides the real adapter over in-memory connections, which
 * reach each other once their descriptions and a candidate are exchanged,
 * plus {@link Control} to break them.
 *
 * It carries data channels and hands over tracks. It has no media, no
 * `negotiated` channels, and no unordered or lossy ones.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import type { MediaStreamLike, MediaStreamTrackLike } from "../MediaDevices.ts";
import {
  type DataChannelLike,
  make as makeRtc,
  type PeerConnectionLike,
  Rtc,
  type SenderLike,
} from "../Rtc.ts";

/**
 * The in-memory network's setup: `supported: false` builds the unsupported
 * service.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
}

/**
 * Drives the in-memory network.
 *
 * - `sever` — every connection is lost, as when the network goes: each peer
 *   turns `"failed"`, and its channels fail.
 * - `states` — each peer's connection state, in the order they were opened.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly sever: Effect.Effect<void>;
    readonly states: Effect.Effect<ReadonlyArray<RTCPeerConnectionState>>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/RtcControl") {}

/**
 * What {@link make} builds: the `Rtc` service over the in-memory network,
 * and the {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly rtc: Rtc["Service"];
  readonly control: Control["Service"];
}

const refusal = (name: string, message: string) => Promise.reject(new DOMException(message, name));

const refuse = (name: string, message: string): never => {
  throw new DOMException(message, name);
};

class FakeChannel extends EventTarget implements DataChannelLike {
  readyState: RTCDataChannelState = "connecting";
  readonly bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  binaryType: BinaryType = "arraybuffer";
  twin = Option.none<FakeChannel>();
  readonly label: string;
  constructor(label: string) {
    super();
    this.label = label;
  }
  open(twin: FakeChannel): void {
    this.twin = Option.some(twin);
    this.readyState = "open";
    this.dispatchEvent(new Event("open"));
  }
  send(data: string | Uint8Array): void {
    const copy = Predicate.isString(data) ? data : new Uint8Array(data).buffer;
    queueMicrotask(() => {
      Option.map(this.twin, (twin) =>
        twin.dispatchEvent(new MessageEvent("message", { data: copy })),
      );
    });
  }
  close(): void {
    // After what was sent, which goes in microtasks of its own.
    queueMicrotask(() => {
      Option.map(this.twin, (twin) => twin.end());
      this.end();
    });
  }
  end(): void {
    if (this.readyState === "closed") return;
    this.readyState = "closed";
    this.dispatchEvent(new Event("close"));
  }
  lose(): void {
    this.dispatchEvent(
      Object.assign(new Event("error"), { error: new DOMException("lost", "OperationError") }),
    );
    this.end();
  }
}

interface FakeSender extends SenderLike {
  readonly track: MediaStreamTrackLike;
  readonly streams: ReadonlyArray<MediaStreamLike>;
}

/** The peers of one network, found by the number in their descriptions. */
class FakePeer extends EventTarget implements PeerConnectionLike {
  connectionState: RTCPeerConnectionState = "new";
  signalingState: RTCSignalingState = "stable";
  localDescription: PeerConnectionLike["localDescription"] = null;
  remote = Option.none<FakePeer>();
  /** Whether a candidate of the other peer's has arrived. */
  reachable = false;
  #gathered = false;
  /** Whether something was added that no description has yet mentioned. */
  #unsaid = false;
  /** Channels and tracks to give the other peer once connected. */
  #waiting: ReadonlyArray<(remote: FakePeer) => void> = [];
  readonly channels: Array<FakeChannel> = [];
  readonly #network: Array<FakePeer>;
  readonly #sdp: string;
  constructor(network: Array<FakePeer>) {
    super();
    this.#network = network;
    this.#sdp = `peer ${network.length}`;
    network.push(this);
  }

  createOffer(): Promise<RTCSessionDescriptionInit> {
    return Promise.resolve({ type: "offer", sdp: this.#sdp });
  }

  setLocalDescription(description?: RTCSessionDescriptionInit): Promise<void> {
    if (this.connectionState === "closed") return refusal("InvalidStateError", "closed");
    const answering = this.signalingState === "have-remote-offer";
    const type = description?.type ?? (answering ? "answer" : "offer");
    this.localDescription = { type, sdp: this.#sdp };
    this.#unsaid = false;
    this.#gather();
    return this.#become(answering ? "stable" : "have-local-offer");
  }

  setRemoteDescription({ type, sdp }: RTCSessionDescriptionInit): Promise<void> {
    if (this.connectionState === "closed") return refusal("InvalidStateError", "closed");
    if (type === "answer" && this.signalingState !== "have-local-offer") {
      return refusal("InvalidStateError", "no offer to answer");
    }
    const remote = Array.findFirst(this.#network, (one) => one.#sdp === sdp);
    if (Option.isNone(remote)) return refusal("OperationError", "not a description");
    this.remote = remote;
    // The offer made here is rolled back, so what it said is unsaid.
    if (type === "offer" && this.signalingState === "have-local-offer") this.#unsaid = true;
    return this.#become(type === "offer" ? "have-remote-offer" : "stable");
  }

  addIceCandidate({ candidate }: RTCIceCandidateInit): Promise<void> {
    if (Option.isNone(this.remote)) return refusal("InvalidStateError", "no remote description");
    if (candidate !== this.remote.value.#sdp) return refusal("OperationError", "not a candidate");
    this.reachable = true;
    this.#connect();
    return Promise.resolve();
  }

  createDataChannel(label: string, init?: RTCDataChannelInit): FakeChannel {
    if (this.connectionState === "closed") refuse("InvalidStateError", "closed");
    if (init?.negotiated === true) refuse("NotSupportedError", "no negotiated channels here");
    const channel = new FakeChannel(label);
    this.channels.push(channel);
    this.#give((remote) => {
      const twin = new FakeChannel(label);
      remote.channels.push(twin);
      remote.dispatchEvent(Object.assign(new Event("datachannel"), { channel: twin }));
      twin.open(channel);
      channel.open(twin);
    }, this.channels.length === 1);
    return channel;
  }

  addTrack(track: MediaStreamTrackLike, ...streams: ReadonlyArray<MediaStreamLike>): FakeSender {
    if (this.connectionState === "closed") refuse("InvalidStateError", "closed");
    this.#give((remote) => {
      remote.dispatchEvent(Object.assign(new Event("track"), { track, streams }));
    }, true);
    return { track, streams, replaceTrack: () => Promise.resolve() };
  }

  removeTrack(): void {
    if (this.connectionState === "closed") refuse("InvalidStateError", "closed");
    this.#need();
  }

  close(): void {
    this.connectionState = "closed";
    this.signalingState = "closed";
    Array.forEach(this.channels, (channel) => {
      channel.readyState = "closed";
      Option.map(channel.twin, (twin) => twin.lose());
    });
    Option.map(this.remote, (remote) => remote.turn("disconnected"));
  }

  /** Changes state, unless closed. */
  turn(state: RTCPeerConnectionState): void {
    if (this.connectionState === "closed" || this.connectionState === state) return;
    this.connectionState = state;
    this.dispatchEvent(new Event("connectionstatechange"));
  }

  #give(give: (remote: FakePeer) => void, negotiate: boolean): void {
    this.#waiting = Array.append(this.#waiting, give);
    if (negotiate) this.#need();
    else this.#connect();
  }

  /** Says that negotiation is needed, once stable. */
  #need(): void {
    this.#unsaid = true;
    queueMicrotask(() => this.#ask());
  }

  #ask(): void {
    if (this.#unsaid && this.signalingState === "stable") {
      this.dispatchEvent(new Event("negotiationneeded"));
    }
  }

  #gather(): void {
    if (this.#gathered) return;
    this.#gathered = true;
    const candidate = { candidate: this.#sdp, sdpMid: "0", sdpMLineIndex: 0 };
    queueMicrotask(() => {
      this.dispatchEvent(
        Object.assign(new Event("icecandidate"), { candidate: { toJSON: () => candidate } }),
      );
      this.dispatchEvent(Object.assign(new Event("icecandidate"), { candidate: null }));
    });
  }

  #become(state: RTCSignalingState): Promise<void> {
    this.signalingState = state;
    queueMicrotask(() => this.#ask());
    this.#connect();
    return Promise.resolve();
  }

  /** Whether both ends agree, and one can reach the other. */
  #agrees(remote: FakePeer): boolean {
    return (
      this.signalingState === "stable" &&
      remote.signalingState === "stable" &&
      Option.contains(remote.remote, this) &&
      (this.reachable || remote.reachable)
    );
  }

  #connect(): void {
    Option.map(
      Option.filter(this.remote, (remote) => this.#agrees(remote)),
      (remote) => {
        Array.forEach([this, remote], (one) => one.turn("connected"));
        this.#deliver(remote);
        remote.#deliver(this);
      },
    );
  }

  #deliver(remote: FakePeer): void {
    const waiting = this.#waiting;
    this.#waiting = [];
    Array.forEach(waiting, (give) => give(remote));
  }
}

/**
 * Builds the `Rtc` service over a fresh in-memory network, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestRtc } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { rtc, control } = TestRtc.make()
 * const program = Effect.andThen(rtc.peer(), control.states)
 * Effect.runPromise(Effect.scoped(program)).then(console.log) // ["new"]
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const network: Array<FakePeer> = [];
  class Connection extends FakePeer {
    constructor() {
      super(network);
    }
  }
  return {
    rtc: makeRtc(options?.supported === false ? undefined : Connection),
    control: Control.of({
      sever: Effect.sync(() =>
        Array.forEach(network, (one) => {
          one.turn("failed");
          Array.forEach(one.channels, (channel) => channel.lose());
        }),
      ),
      states: Effect.sync(() => Array.map(network, (one) => one.connectionState)),
    }),
  };
};

/**
 * {@link make}, as a layer providing both the `Rtc` service and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Rtc } from "@thomasfosterau/effect-platform-browser"
 * import { TestRtc } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.map(Rtc.Rtc, (rtc) => rtc.supported)
 * Effect.runPromise(Effect.provide(program, TestRtc.layer())).then(console.log) // true
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Rtc | Control> =>
  Layer.syncContext(() => {
    const { rtc, control } = make(options);
    return Context.make(Rtc, rtc).pipe(Context.add(Control, control));
  });
