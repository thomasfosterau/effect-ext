/**
 * WebTransport: a session with an HTTP/3 server, with any number of streams
 * in both directions and unreliable datagrams. {@link connect} opens one
 * that closes with its scope.
 *
 * {@link WebTransportClient} is a context reference that defaults, on first
 * read, to the ambient `WebTransport`.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

/**
 * A pair of platform streams, as a `WebTransport` gives them.
 *
 * @since 0.15.0
 * @category models
 */
export interface DuplexLike {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
}

/**
 * How a session ended.
 *
 * @since 0.15.0
 * @category models
 */
export interface CloseInfoLike {
  readonly closeCode?: number;
  readonly reason?: string;
}

/**
 * The slice of a `WebTransport`'s `datagrams` this module uses. Browsers are
 * moving from `writable` to `createWritable`.
 *
 * @since 0.15.0
 * @category models
 */
export interface DatagramsLike {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable?: WritableStream<Uint8Array>;
  createWritable?(): WritableStream<Uint8Array>;
}

/**
 * The slice of a `WebTransport` this module uses.
 *
 * @since 0.15.0
 * @category models
 */
export interface WebTransportLike {
  readonly ready: Promise<unknown>;
  readonly closed: Promise<CloseInfoLike>;
  readonly datagrams: DatagramsLike;
  readonly incomingBidirectionalStreams: ReadableStream<DuplexLike>;
  readonly incomingUnidirectionalStreams: ReadableStream<ReadableStream<Uint8Array>>;
  createBidirectionalStream(): Promise<DuplexLike>;
  createUnidirectionalStream(): Promise<WritableStream<Uint8Array>>;
  close(): void;
}

/**
 * The `WebTransport` constructor {@link make} calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface WebTransportConstructorLike {
  new (url: string | URL, options?: WebTransportOptions): WebTransportLike;
}

/**
 * Why a call failed.
 *
 * - `Unsupported` — the agent has no `WebTransport`.
 * - `InvalidUrl` — not an absolute `https:` URL, or it has a fragment.
 * - `Network` — no session: the server can't be reached, or refused it.
 * - `Closed` — the session is over.
 * - `StreamReset` — the server gave up on this stream alone; `code` is its
 *   reason.
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type TransportErrorReason =
  | "Unsupported"
  | "InvalidUrl"
  | "Network"
  | "Closed"
  | "StreamReset"
  | "Failed";

/**
 * A session, or one of its streams, failed.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { WebTransport } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const program = Effect.flip(Effect.scoped(WebTransport.connect("https://example.com/live")))
 * Effect.runPromise(program).then((error) => console.log(error.reason)) // "Unsupported" under Node
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class TransportError extends Schema.TaggedError<
  TransportError,
  { readonly brand: unique symbol }
>()("TransportError", {
  reason: Schema.Literals([
    "Unsupported",
    "InvalidUrl",
    "Network",
    "Closed",
    "StreamReset",
    "Failed",
  ]),
  code: Schema.Option(Schema.Finite),
  cause: Schema.Unknown,
}) {
  override get message(): string {
    return `web transport: ${this.reason}`;
  }
}

/**
 * A stream in both directions. Finishing `writable` tells the server there
 * is no more; failing it resets the stream.
 *
 * @since 0.15.0
 * @category models
 */
export interface BidirectionalStream {
  readonly readable: Stream.Stream<Uint8Array, TransportError>;
  readonly writable: Sink.Sink<void, Uint8Array, never, TransportError>;
}

/**
 * A session with a server.
 *
 * - `openBidirectional`, `openUnidirectional` — opens a stream. When the
 *   scope closes, a side not yet finished is reset.
 * - `incomingBidirectional`, `incomingUnidirectional` — each stream the
 *   server opens. Run each of them once.
 * - `datagrams` — messages that may be lost, repeated or late: `incoming`
 *   gives each that arrives, and `send` hands one over without waiting for
 *   the server. The browser drops one that is too big.
 * - `closed` — waits for the session to end, and gives the server's `code`
 *   and `reason`. It fails with `Closed` if the session was lost.
 *
 * What comes from the server ends when the session does, and fails if the
 * session was lost.
 *
 * @since 0.15.0
 * @category models
 */
export interface Session {
  readonly openBidirectional: Effect.Effect<BidirectionalStream, TransportError, Scope.Scope>;
  readonly incomingBidirectional: Stream.Stream<BidirectionalStream, TransportError>;
  readonly openUnidirectional: Effect.Effect<
    Sink.Sink<void, Uint8Array, never, TransportError>,
    TransportError,
    Scope.Scope
  >;
  readonly incomingUnidirectional: Stream.Stream<
    Stream.Stream<Uint8Array, TransportError>,
    TransportError
  >;
  readonly datagrams: {
    readonly incoming: Stream.Stream<Uint8Array, TransportError>;
    readonly send: (bytes: Uint8Array) => Effect.Effect<void, TransportError>;
  };
  readonly closed: Effect.Effect<
    { readonly code: number; readonly reason: string },
    TransportError
  >;
}

/**
 * The WebTransport client: `supported` is whether the agent has one, and
 * `connect` opens a session that closes with its scope.
 *
 * @since 0.15.0
 * @category services
 */
export interface WebTransportService {
  readonly supported: boolean;
  readonly connect: (
    url: string | URL,
    options?: WebTransportOptions,
  ) => Effect.Effect<Session, TransportError, Scope.Scope>;
}

const transportError = (reason: TransportErrorReason, cause: unknown): TransportError =>
  new TransportError({
    reason,
    cause,
    code:
      Predicate.hasProperty(cause, "streamErrorCode") && Predicate.isNumber(cause.streamErrorCode)
        ? Option.some(cause.streamErrorCode)
        : Option.none(),
  });

/** An error once connected: a `WebTransportError` says whether the stream or the session failed. */
const onError = (cause: unknown): TransportError => {
  if (Predicate.hasProperty(cause, "source")) {
    return transportError(cause.source === "stream" ? "StreamReset" : "Closed", cause);
  }
  return transportError(
    Predicate.hasProperty(cause, "name") && cause.name === "InvalidStateError"
      ? "Closed"
      : "Failed",
    cause,
  );
};

const readable = (stream: ReadableStream<Uint8Array>) =>
  Stream.fromReadableStream({ evaluate: () => stream, onError });

const writable = (stream: WritableStream<Uint8Array>) =>
  Sink.fromWritableStream({ evaluate: () => stream, onError });

const duplex = (stream: DuplexLike): BidirectionalStream => ({
  readable: readable(stream.readable),
  writable: writable(stream.writable),
});

/** Gives a side up. It rejects when the side is finished or in use, and is then not ours to end. */
const abandon = (run: () => Promise<void>) =>
  Effect.ignore(Effect.tryPromise({ try: run, catch: onError }));

const NO_CODE = 0;

/**
 * A {@link Session} over a `WebTransport` already made, once it is ready.
 * It is closed when the scope closes. {@link connect} calls this.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { WebTransport } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const answers = Promise.resolve({ closeCode: 0, reason: "bye" })
 * const transport: WebTransport.WebTransportLike = {
 *   ready: Promise.resolve(),
 *   closed: answers,
 *   datagrams: { readable: new ReadableStream(), writable: new WritableStream() },
 *   incomingBidirectionalStreams: new ReadableStream(),
 *   incomingUnidirectionalStreams: new ReadableStream(),
 *   createBidirectionalStream: async () => new TransformStream(),
 *   createUnidirectionalStream: async () => new WritableStream(),
 *   close: () => {},
 * }
 * const program = Effect.flatMap(WebTransport.session(transport), ({ closed }) => closed)
 * Effect.runPromise(Effect.scoped(program)).then(console.log) // { code: 0, reason: "bye" }
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const session = Effect.fnUntraced(function* (transport: WebTransportLike) {
  const ending = yield* Deferred.make<
    { readonly code: number; readonly reason: string },
    TransportError
  >();
  // Handled at once, so that a lost session is never an unhandled rejection.
  transport.closed.then(
    ({ closeCode = NO_CODE, reason = "" }) =>
      Deferred.doneUnsafe(ending, Effect.succeed({ code: closeCode, reason })),
    (cause) => Deferred.doneUnsafe(ending, Effect.fail(transportError("Closed", cause))),
  );
  yield* Effect.addFinalizer(() => Effect.sync(() => transport.close()));
  yield* Effect.tryPromise({
    try: () => transport.ready,
    catch: (cause) => transportError("Network", cause),
  });
  const closed = Deferred.await(ending);

  /** The server's side: the platform fails it even when the session ends well. */
  const incoming = <A>(stream: ReadableStream<A>) =>
    Stream.fromReadableStream({ evaluate: () => stream, onError, releaseLockOnEnd: true }).pipe(
      Stream.catchIf(
        ({ reason }) => reason === "Closed",
        () => Stream.drain(Stream.fromEffect(closed)),
      ),
    );

  const { datagrams } = transport;
  const outgoing = (datagrams.createWritable?.() ?? datagrams.writable)?.getWriter();

  const self: Session = {
    openBidirectional: Effect.map(
      Effect.acquireRelease(
        Effect.tryPromise({ try: () => transport.createBidirectionalStream(), catch: onError }),
        (stream) =>
          Effect.andThen(
            abandon(() => stream.writable.abort()),
            abandon(() => stream.readable.cancel()),
          ),
      ),
      duplex,
    ),
    incomingBidirectional: Stream.map(incoming(transport.incomingBidirectionalStreams), duplex),
    openUnidirectional: Effect.map(
      Effect.acquireRelease(
        Effect.tryPromise({ try: () => transport.createUnidirectionalStream(), catch: onError }),
        (stream) => abandon(() => stream.abort()),
      ),
      writable,
    ),
    incomingUnidirectional: Stream.map(incoming(transport.incomingUnidirectionalStreams), readable),
    datagrams: {
      incoming: incoming(datagrams.readable),
      send: (bytes) =>
        outgoing === undefined
          ? Effect.fail(transportError("Unsupported", undefined))
          : Effect.tryPromise({ try: () => outgoing.write(bytes), catch: onError }),
    },
    closed,
  };
  return self;
});

/**
 * Builds the client over a `WebTransport` constructor; with none, every
 * `connect` fails `Unsupported`.
 *
 * @example
 * ```ts
 * import { WebTransport } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * console.log(WebTransport.make().supported) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (Transport?: WebTransportConstructorLike): WebTransportService => ({
  supported: Transport !== undefined,
  connect: (url, options) =>
    Transport === undefined
      ? Effect.fail(transportError("Unsupported", undefined))
      : Effect.flatMap(
          Effect.try({
            try: () => new Transport(url, options),
            catch: (cause) =>
              transportError(
                Predicate.hasProperty(cause, "name") && cause.name === "SyntaxError"
                  ? "InvalidUrl"
                  : "Failed",
                cause,
              ),
          }),
          session,
        ),
});

/**
 * The WebTransport client, defaulting to one over the ambient `WebTransport`.
 * Provide `TestWebTransport.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * @since 0.15.0
 * @category references
 */
export const WebTransportClient: Context.Reference<WebTransportService> =
  /*#__PURE__*/ Context.Reference("@thomasfosterau/effect-platform-worker-shared/WebTransport", {
    defaultValue: () => {
      const scope: Partial<Pick<typeof globalThis, "WebTransport">> = globalThis;
      return make(scope.WebTransport);
    },
  });

/**
 * Opens a session with the server at `url`, closed when the scope closes.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { WebTransport } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const ask = (question: string) =>
 *   Effect.scoped(
 *     Effect.gen(function* () {
 *       const session = yield* WebTransport.connect("https://example.com/ask")
 *       const { readable, writable } = yield* session.openBidirectional
 *       yield* Stream.run(Stream.encodeText(Stream.make(question)), writable)
 *       return yield* Stream.mkString(Stream.decodeText(readable))
 *     }),
 *   )
 * Effect.runPromise(Effect.flip(ask("why?"))).then((error) => console.log(error.reason))
 * // "Unsupported" under Node
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const connect = (
  url: string | URL,
  options?: WebTransportOptions,
): Effect.Effect<Session, TransportError, Scope.Scope> =>
  WebTransportClient.use((client) => client.connect(url, options));
