/**
 * WebRTC peer connections: {@link peer} opens one that closes with its scope,
 * {@link perfectNegotiation} keeps two agreed over any signalling the caller
 * has, and each data channel is an `effect/socket` `Socket`, so
 * `effect-ext`'s `SocketApi` speaks over it.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import type { EventTargetLike } from "@thomasfosterau/effect-platform-worker-shared/PlatformAdapter";
import { reasonOf, watch } from "./internal/dom.ts";
import { ambientPeerConnection } from "./internal/globals.ts";
import type { MediaStreamLike, MediaStreamTrackLike } from "./MediaDevices.ts";

/**
 * The slice of an `RTCDataChannel` this module uses.
 *
 * @since 0.15.0
 * @category models
 */
export interface DataChannelLike extends EventTargetLike {
  readonly label: string;
  readonly readyState: RTCDataChannelState;
  readonly bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  binaryType: BinaryType;
  send(data: string | Uint8Array): void;
  close(): void;
}

/**
 * The slice of an `RTCRtpSender` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface SenderLike {
  replaceTrack(track: MediaStreamTrackLike | null): Promise<void>;
}

/**
 * The slice of an `RTCPeerConnection` this module uses.
 *
 * @since 0.15.0
 * @category models
 */
export interface PeerConnectionLike extends EventTargetLike {
  readonly connectionState: RTCPeerConnectionState;
  readonly signalingState: RTCSignalingState;
  readonly localDescription: Pick<RTCSessionDescription, "type" | "sdp"> | null;
  createOffer(options?: RTCOfferOptions): Promise<RTCSessionDescriptionInit>;
  setLocalDescription(description?: RTCSessionDescriptionInit): Promise<void>;
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>;
  addIceCandidate(candidate: RTCIceCandidateInit): Promise<void>;
  createDataChannel(label: string, init?: RTCDataChannelInit): DataChannelLike;
  addTrack(track: MediaStreamTrackLike, ...streams: ReadonlyArray<MediaStreamLike>): SenderLike;
  removeTrack(sender: SenderLike): void;
  close(): void;
}

/**
 * The `RTCPeerConnection` constructor {@link make} calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface PeerConnectionConstructorLike {
  new (config?: RTCConfiguration): PeerConnectionLike;
}

/**
 * An offer or an answer, plain data that any signalling can carry.
 *
 * @since 0.15.0
 * @category models
 */
export const Description = Schema.Struct({
  type: Schema.Literals(["offer", "answer", "pranswer", "rollback"]),
  sdp: Schema.String,
});

/**
 * An offer or an answer.
 *
 * @since 0.15.0
 * @category models
 */
export type Description = typeof Description.Type;

/**
 * An address the other peer may reach this one at.
 *
 * @since 0.15.0
 * @category models
 */
export const Candidate = Schema.Struct({
  candidate: Schema.optionalKey(Schema.String),
  sdpMid: Schema.optionalKey(Schema.NullOr(Schema.String)),
  sdpMLineIndex: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  usernameFragment: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

/**
 * An address the other peer may reach this one at.
 *
 * @since 0.15.0
 * @category models
 */
export type Candidate = typeof Candidate.Type;

/**
 * What {@link perfectNegotiation} sends the other peer and receives from it.
 * It encodes to JSON, so it also fits a `WorkerMessaging.endpoint` or a
 * `SocketApi`.
 *
 * @since 0.15.0
 * @category models
 */
export const Signal = Schema.Union([
  Schema.TaggedStruct("Description", { description: Description }),
  Schema.TaggedStruct("Candidate", { candidate: Candidate }),
]);

/**
 * What {@link perfectNegotiation} sends the other peer and receives from it.
 *
 * @since 0.15.0
 * @category models
 */
export type Signal = typeof Signal.Type;

/**
 * How the two peers reach each other before they are connected. A
 * `WorkerMessaging.Endpoint` and a `SocketApi.Connection` of {@link Signal}
 * both are one.
 *
 * @since 0.15.0
 * @category models
 */
export interface Signalling<E = never, R = never> {
  readonly send: (signal: Signal) => Effect.Effect<void, E, R>;
  readonly messages: Stream.Stream<Signal, E, R>;
}

/**
 * A track being sent. `replace` switches it to another (the other camera,
 * say) without negotiating again.
 *
 * @since 0.15.0
 * @category models
 */
export interface Sender {
  readonly replace: (track: MediaStreamTrackLike) => Effect.Effect<void, RtcError>;
}

/**
 * A data channel the other peer opened.
 *
 * @since 0.15.0
 * @category models
 */
export interface RemoteChannel {
  readonly label: string;
  readonly socket: Socket.Socket;
}

/**
 * A track the other peer sends, and the streams it put it in.
 *
 * @since 0.15.0
 * @category models
 */
export interface RemoteTrack {
  readonly track: MediaStreamTrackLike;
  readonly streams: ReadonlyArray<MediaStreamLike>;
}

/**
 * One end of a peer connection.
 *
 * `iceCandidates`, `negotiationNeeded`, `channels` and `tracks` keep what
 * happens before they run. Each value goes to one reader, so run each stream
 * once. {@link perfectNegotiation} reads the first two. Every stream ends
 * when the peer closes.
 *
 * - `iceCandidates` — each address to send the other peer. It carries on
 *   after gathering completes, as a connection may gather again.
 * - `negotiationNeeded` — the peers must agree again, as after a first
 *   channel or a new track.
 * - `connectionState` — the state now, then each change.
 * - `signalingState` — where the peers are in agreeing.
 * - `offer` — makes an offer and applies it here.
 * - `answer` — applies the other peer's offer, then makes an answer and
 *   applies it here. An offer made here meanwhile is taken back.
 * - `accept` — applies the other peer's answer.
 * - `addCandidate` — an address from the other peer's `iceCandidates`.
 * - `channel` — opens a data channel, which closes with its scope.
 * - `channels` — each channel the other peer opens.
 * - `addTrack` — sends a track until the scope closes.
 * - `tracks` — each track the other peer sends.
 * - `closed` — waits for the peer to close.
 *
 * A channel's socket connects when its `reader` is acquired, and closing
 * that scope closes the channel for good. A write waits while the browser
 * has more than 1 MiB still to send, and closing still sends the rest.
 * Chromium loses what is sent and closed before the other peer's channel has
 * opened, so wait for a reply before closing a short-lived one. A channel that either side closes ends
 * with code 1000; one lost with its connection fails with a
 * `SocketReadError`.
 *
 * @since 0.15.0
 * @category models
 */
export interface Peer {
  readonly iceCandidates: Stream.Stream<Candidate>;
  readonly negotiationNeeded: Stream.Stream<void>;
  readonly connectionState: Stream.Stream<RTCPeerConnectionState>;
  readonly signalingState: Effect.Effect<RTCSignalingState>;
  readonly offer: (options?: RTCOfferOptions) => Effect.Effect<Description, RtcError>;
  readonly answer: (offer: Description) => Effect.Effect<Description, RtcError>;
  readonly accept: (answer: Description) => Effect.Effect<void, RtcError>;
  readonly addCandidate: (candidate: Candidate) => Effect.Effect<void, RtcError>;
  readonly channel: (
    label: string,
    init?: RTCDataChannelInit,
  ) => Effect.Effect<Socket.Socket, RtcError, Scope.Scope>;
  readonly channels: Stream.Stream<RemoteChannel>;
  readonly addTrack: (
    track: MediaStreamTrackLike,
    ...streams: ReadonlyArray<MediaStreamLike>
  ) => Effect.Effect<Sender, RtcError, Scope.Scope>;
  readonly tracks: Stream.Stream<RemoteTrack>;
  readonly closed: Effect.Effect<void>;
}

/**
 * The call that failed.
 *
 * @since 0.15.0
 * @category errors
 */
export type RtcOperation =
  | "peer"
  | "offer"
  | "answer"
  | "accept"
  | "addCandidate"
  | "channel"
  | "addTrack"
  | "replace";

/**
 * Why a call failed.
 *
 * - `Unsupported` — the context has no `RTCPeerConnection`.
 * - `InvalidState` — the peer is closed, or the call does not fit
 *   `signalingState` (an answer when no offer was made).
 * - `Negotiation` — the browser refused the description or the candidate.
 * - `Failed` — anything else, bad options included; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type RtcErrorReason = "Unsupported" | "InvalidState" | "Negotiation" | "Failed";

/**
 * A peer connection call failed.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Rtc } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.flip(Rtc.peer())
 * Effect.runPromise(Effect.scoped(Effect.provide(program, Rtc.layer))).then((error) =>
 *   console.log(error.message), // "rtc.peer: Unsupported" under Node
 * )
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class RtcError extends Schema.TaggedError<RtcError, { readonly brand: unique symbol }>()(
  "RtcError",
  {
    operation: Schema.Literals([
      "peer",
      "offer",
      "answer",
      "accept",
      "addCandidate",
      "channel",
      "addTrack",
      "replace",
    ]),
    reason: Schema.Literals(["Unsupported", "InvalidState", "Negotiation", "Failed"]),
    cause: Schema.Unknown,
  },
) {
  override get message(): string {
    return `rtc.${this.operation}: ${this.reason}`;
  }
}

const REASONS = {
  InvalidStateError: "InvalidState",
  OperationError: "Negotiation",
  InvalidAccessError: "Negotiation",
  SyntaxError: "Negotiation",
} as const satisfies Partial<Record<string, RtcErrorReason>>;

const failure =
  (operation: RtcOperation) =>
  (cause: unknown): RtcError =>
    new RtcError({ operation, reason: reasonOf(cause, REASONS, "Failed"), cause });

const call = <A>(operation: RtcOperation, run: () => Promise<A>): Effect.Effect<A, RtcError> =>
  Effect.tryPromise({ try: run, catch: failure(operation) });

const attempt = <A>(operation: RtcOperation, run: () => A): Effect.Effect<A, RtcError> =>
  Effect.try({ try: run, catch: failure(operation) });

/** The bytes a channel may hold unsent before a write waits, and to wait for. */
const HIGH_WATER = 1024 * 1024;
const LOW_WATER = 256 * 1024;

const closeError = (code: number): Socket.SocketError =>
  new Socket.SocketError({ reason: new Socket.SocketCloseError({ code }) });

const readError = (cause: unknown): Socket.SocketError =>
  new Socket.SocketError({ reason: new Socket.SocketReadError({ cause }) });

const writeError = (cause: unknown): Socket.SocketError =>
  new Socket.SocketError({ reason: new Socket.SocketWriteError({ cause }) });

type Listeners = ReadonlyArray<readonly [type: string, onEvent: (event: any) => void]>;

const attach = (target: EventTargetLike, listeners: Listeners) =>
  Array.forEach(listeners, ([type, onEvent]) => target.addEventListener(type, onEvent));

const detach = (target: EventTargetLike, listeners: Listeners) =>
  Array.forEach(listeners, ([type, onEvent]) => target.removeEventListener(type, onEvent));

/** Ends a channel's socket: how the peer closes those its connection takes down. */
type End = (error: Socket.SocketError) => void;

/**
 * `channel` as a socket. It listens from the moment this runs, before the
 * browser delivers anything, and is in `live` until it ends.
 */
const socketOf = Effect.fnUntraced(function* (
  channel: DataChannelLike,
  live: MutableHashSet.MutableHashSet<End>,
) {
  const inbox = yield* Queue.unbounded<string | Uint8Array, Socket.SocketError>();
  const opened = yield* Deferred.make<void, Socket.SocketError>();
  const flowing = yield* Latch.make(true);
  const ended = yield* Deferred.make<void, Socket.SocketError>();
  const onOpen = () => {
    Deferred.doneUnsafe(opened, Effect.void);
  };
  const end: End = (error) => {
    detach(channel, listeners);
    MutableHashSet.remove(live, end);
    Deferred.doneUnsafe(opened, Effect.fail(error));
    Deferred.doneUnsafe(ended, Effect.fail(error));
    Queue.failCauseUnsafe(inbox, Cause.fail(error));
    Latch.openUnsafe(flowing);
  };
  const listeners: Listeners = [
    ["open", onOpen],
    [
      "message",
      ({ data }: { readonly data: string | ArrayBuffer }) => {
        Queue.offerUnsafe(inbox, data instanceof ArrayBuffer ? new Uint8Array(data) : data);
      },
    ],
    ["bufferedamountlow", () => Latch.openUnsafe(flowing)],
    ["error", (event: unknown) => end(readError(event))],
    ["close", () => end(closeError(1000))],
  ];
  channel.binaryType = "arraybuffer";
  channel.bufferedAmountLowThreshold = LOW_WATER;
  attach(channel, listeners);
  MutableHashSet.add(live, end);
  if (channel.readyState === "open") onOpen();

  const stillOpen = Effect.suspend(() =>
    Deferred.isDoneUnsafe(ended) ? Deferred.await(ended) : Effect.void,
  );
  const send = (data: string | Uint8Array) =>
    Effect.gen(function* () {
      yield* Deferred.await(opened);
      yield* Latch.await(flowing);
      yield* stillOpen;
      yield* Effect.try({ try: () => channel.send(data), catch: writeError });
      if (channel.bufferedAmount <= HIGH_WATER) return;
      Latch.closeUnsafe(flowing);
      yield* Latch.await(flowing);
      yield* stillOpen;
    });
  const release = Effect.sync(() => {
    channel.close();
    end(closeError(1006));
  });
  return {
    release,
    socket: Socket.make({
      reader: Effect.gen(function* () {
        yield* Effect.addFinalizer(() => release);
        yield* Deferred.await(opened);

        return { pull: Queue.takeAll(inbox), upgrade: Socket.SocketUpgradeError.unsupported };
      }),
      writer: Effect.succeed({
        write: (chunk) =>
          Socket.isCloseEvent(chunk) ? Effect.sync(() => channel.close()) : send(chunk),
        writeAll: (chunks) => Effect.forEach(chunks, send, { concurrency: 1, discard: true }),
      }),
    }),
  };
});

const senderOf = (sender: SenderLike): Sender => ({
  replace: (track) => call("replace", () => sender.replaceTrack(track)),
});

/** The connection's description as plain data: the platform's own can't be cloned. */
const localDescription = (operation: RtcOperation, connection: PeerConnectionLike) =>
  Effect.suspend(() =>
    Effect.fromOption(Option.fromNullOr(connection.localDescription), () =>
      failure(operation)(undefined),
    ),
  ).pipe(Effect.map(({ type, sdp }): Description => ({ type, sdp })));

const open = Effect.fnUntraced(function* (
  Connection: PeerConnectionConstructorLike,
  config?: RTCConfiguration,
) {
  const context = yield* Effect.context();
  const closed = yield* Deferred.make<void>();
  const iceCandidates = yield* Queue.unbounded<Candidate, Cause.Done>();
  const negotiationNeeded = yield* Queue.sliding<void, Cause.Done>(1);
  const channels = yield* Queue.unbounded<RemoteChannel, Cause.Done>();
  const tracks = yield* Queue.unbounded<RemoteTrack, Cause.Done>();
  const live = MutableHashSet.empty<End>();
  const listeners: Listeners = [
    [
      "icecandidate",
      ({ candidate }: { readonly candidate: Pick<RTCIceCandidate, "toJSON"> | null }) => {
        // `null` only says that gathering is over.
        if (candidate !== null) Queue.offerUnsafe(iceCandidates, candidate.toJSON());
      },
    ],
    ["negotiationneeded", () => Queue.offerUnsafe(negotiationNeeded, undefined)],
    [
      "datachannel",
      ({ channel }: { readonly channel: DataChannelLike }) => {
        // Runs to its end before this returns, so no message is missed.
        Effect.runForkWith(context)(
          Effect.flatMap(socketOf(channel, live), ({ socket }) =>
            Queue.offer(channels, { label: channel.label, socket }),
          ),
        );
      },
    ],
    [
      "track",
      ({ track, streams }: RemoteTrack) => {
        Queue.offerUnsafe(tracks, { track, streams });
      },
    ],
  ];
  const connection = yield* Effect.acquireRelease(
    Effect.map(
      attempt("peer", () => new Connection(config)),
      (self) => {
        attach(self, listeners);
        return self;
      },
    ),
    (self) =>
      Effect.sync(() => {
        detach(self, listeners);
        self.close();
        Queue.endUnsafe(iceCandidates);
        Queue.endUnsafe(negotiationNeeded);
        Queue.endUnsafe(channels);
        Queue.endUnsafe(tracks);
        // The browser closes the channels without telling them.
        Array.forEach(Array.fromIterable(live), (end) => end(closeError(1006)));
        Deferred.doneUnsafe(closed, Effect.void);
      }),
  );

  const describe = (operation: RtcOperation) =>
    Effect.andThen(
      call(operation, () => connection.setLocalDescription()),
      localDescription(operation, connection),
    );
  const self: Peer = {
    iceCandidates: Stream.fromQueue(iceCandidates),
    negotiationNeeded: Stream.fromQueue(negotiationNeeded),
    connectionState: Stream.interruptWhen(
      watch(connection, ["connectionstatechange"], () => connection.connectionState),
      Deferred.await(closed),
    ),
    signalingState: Effect.sync(() => connection.signalingState),
    offer: (options) =>
      options === undefined
        ? describe("offer")
        : call("offer", async () => {
            await connection.setLocalDescription(await connection.createOffer(options));
          }).pipe(Effect.andThen(localDescription("offer", connection))),
    answer: (offer) =>
      Effect.andThen(
        call("answer", () => connection.setRemoteDescription(offer)),
        describe("answer"),
      ),
    accept: (answer) => call("accept", () => connection.setRemoteDescription(answer)),
    addCandidate: (candidate) => call("addCandidate", () => connection.addIceCandidate(candidate)),
    channel: (label, init) =>
      Effect.map(
        Effect.acquireRelease(
          Effect.flatMap(
            attempt("channel", () => connection.createDataChannel(label, init)),
            (channel) => socketOf(channel, live),
          ),
          ({ release }) => release,
        ),
        ({ socket }) => socket,
      ),
    channels: Stream.fromQueue(channels),
    addTrack: (track, ...streams) =>
      Effect.map(
        Effect.acquireRelease(
          attempt("addTrack", () => connection.addTrack(track, ...streams)),
          // A closed connection refuses, and sends nothing anyway.
          (sender) => Effect.ignore(attempt("addTrack", () => connection.removeTrack(sender))),
        ),
        senderOf,
      ),
    tracks: Stream.fromQueue(tracks),
    closed: Deferred.await(closed),
  };
  return self;
});

/**
 * The WebRTC service. Provide {@link layer} in a page, or `TestRtc.layer`
 * from `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — whether the context has `RTCPeerConnection`.
 * - `peer` — opens a connection that closes with its scope.
 *
 * @since 0.15.0
 * @category services
 */
export class Rtc extends Context.Service<
  Rtc,
  {
    readonly supported: boolean;
    readonly peer: (config?: RTCConfiguration) => Effect.Effect<Peer, RtcError, Scope.Scope>;
  }
>()("@thomasfosterau/effect-platform-browser/Rtc") {}

/**
 * Builds the {@link Rtc} service over an `RTCPeerConnection` constructor;
 * `undefined` builds the unsupported service. {@link layer} passes the
 * ambient one.
 *
 * @example
 * ```ts
 * import { Rtc } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(Rtc.make().supported) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (Connection?: PeerConnectionConstructorLike): Rtc["Service"] =>
  Rtc.of({
    supported: Connection !== undefined,
    peer: (config) =>
      Connection === undefined
        ? Effect.fail(new RtcError({ operation: "peer", reason: "Unsupported", cause: undefined }))
        : open(Connection, config),
  });

/**
 * The {@link Rtc} service over the ambient `RTCPeerConnection`; reports
 * `supported: false` where there is none, as in a worker.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Rtc } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.map(Rtc.Rtc, (rtc) => rtc.supported)
 * Effect.runPromise(Effect.provide(program, Rtc.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<Rtc> = Layer.sync(Rtc, () =>
  make(Option.getOrUndefined(ambientPeerConnection())),
);

/**
 * Opens a peer connection, closed when the scope closes.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Rtc } from "@thomasfosterau/effect-platform-browser"
 * import { TestRtc } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * // Without `perfectNegotiation`: one offer, one answer.
 * const program = Effect.gen(function* () {
 *   const ours = yield* Rtc.peer({ iceServers: [{ urls: "stun:stun.example.com" }] })
 *   const theirs = yield* Rtc.peer()
 *   yield* ours.channel("chat")
 *   yield* ours.accept(yield* theirs.answer(yield* ours.offer()))
 *   return yield* ours.signalingState
 * })
 * Effect.runPromise(Effect.scoped(Effect.provide(program, TestRtc.layer()))).then(console.log) // "stable"
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const peer = (config?: RTCConfiguration): Effect.Effect<Peer, RtcError, Rtc | Scope.Scope> =>
  Effect.flatMap(Rtc, (rtc) => rtc.peer(config));

/**
 * Keeps two peers agreed, however often either of them adds a channel or a
 * track, by the "perfect negotiation" pattern: run it at both ends, one
 * `polite` and one not. When both make an offer at once, the polite peer
 * takes its own back. It returns when the peer closes, so fork it.
 *
 * Both ends must be listening to `signalling` before either opens a channel,
 * unless the signalling keeps what it sends.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Rtc } from "@thomasfosterau/effect-platform-browser"
 * import { TestRtc } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 * import { channel, endpoint } from "@thomasfosterau/effect-platform-worker-shared/WorkerMessaging"
 *
 * const signals = { send: Rtc.Signal, receive: Rtc.Signal }
 * const program = Effect.gen(function* () {
 *   const [near, far] = yield* channel
 *   const ours = yield* Rtc.peer()
 *   const theirs = yield* Rtc.peer()
 *   yield* Effect.forkScoped(
 *     Rtc.perfectNegotiation(ours, endpoint(near, signals), { polite: true }),
 *   )
 *   yield* Effect.forkScoped(
 *     Rtc.perfectNegotiation(theirs, endpoint(far, signals), { polite: false }),
 *   )
 *   yield* ours.channel("chat")
 *   return yield* Stream.runHead(Stream.map(theirs.channels, ({ label }) => label))
 * })
 * Effect.runPromise(Effect.scoped(Effect.provide(program, TestRtc.layer()))).then(console.log)
 * // Some("chat")
 * ```
 *
 * @since 0.15.0
 * @category negotiation
 */
export const perfectNegotiation = Effect.fnUntraced(function* <E, R>(
  self: Peer,
  signalling: Signalling<E, R>,
  options: { readonly polite: boolean },
) {
  // One step at a time: a description is applied and answered before another
  // is made, and sent before the candidates that follow from it.
  const step = Semaphore.withPermit(yield* Semaphore.make(1));
  let ignoring = false;

  const send = (description: Description) => signalling.send({ _tag: "Description", description });

  const offers = Stream.runForEach(self.negotiationNeeded, () =>
    step(
      Effect.gen(function* () {
        // The browser asks again once a negotiation already under way is done.
        if ((yield* self.signalingState) !== "stable") return;
        yield* send(yield* self.offer());
      }),
    ),
  );

  const candidates = Stream.runForEach(self.iceCandidates, (candidate) =>
    step(signalling.send({ _tag: "Candidate", candidate })),
  );

  const onOffer = Effect.fnUntraced(function* (offer: Description) {
    ignoring = !options.polite && (yield* self.signalingState) !== "stable";
    if (!ignoring) yield* send(yield* self.answer(offer));
  });

  const onCandidate = (candidate: Candidate) =>
    self.addCandidate(candidate).pipe(
      Effect.catch((error) =>
        // Those of an offer we ignored don't fit the one we kept.
        ignoring ? Effect.void : Effect.logWarning("rtc: dropped a candidate", error),
      ),
    );

  const inbound = Stream.runForEach(
    Stream.interruptWhen(signalling.messages, self.closed),
    (signal) =>
      step(
        Match.value(signal).pipe(
          Match.withReturnType<Effect.Effect<void, RtcError | E, R>>(),
          Match.tag("Description", ({ description }) =>
            description.type === "offer" ? onOffer(description) : self.accept(description),
          ),
          Match.tag("Candidate", ({ candidate }) => onCandidate(candidate)),
          Match.exhaustive,
        ),
      ),
  );

  yield* Effect.all([offers, candidates, inbound], { concurrency: "unbounded", discard: true });
});
