/**
 * The SSH transport layer (RFC 4253): the version exchange, packets, and key
 * exchange, which happens inside {@link Transport.receive} whenever either
 * side asks for it.
 *
 * @internal
 */
import type * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Digest from "effect/crypto/Digest";
import * as KeyAgreement from "effect/crypto/KeyAgreement";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Socket from "effect/socket/Socket";
import {
  ClientDisconnected,
  type InvalidTag,
  LimitReached,
  type NoCommonAlgorithm,
  ProtocolError,
} from "./errors.ts";
import * as Messages from "./messages.ts";
import * as Negotiation from "./negotiation.ts";
import * as Protection from "./protection.ts";
import * as Wire from "./wire.ts";

export type Failure =
  | ClientDisconnected
  | InvalidTag
  | LimitReached
  | NoCommonAlgorithm
  | ProtocolError;

/** The services a connection needs besides what signs with the host key. */
type Services = Protection.Services | Digest.Digest | KeyAgreement.KeyAgreement;

const VERSION = "SSH-2.0-effect_ext";
/** RFC 4253 section 4.2, with its CR LF. */
const MAX_VERSION_LENGTH = 255;
/** Far below the 2^32 packets after which a sequence number repeats. */
const MAX_PACKETS_PER_KEY = 2 ** 30;
/** Replies held back while a key exchange is running. */
const MAX_DEFERRED = 1024;
const LF = 10;
const CR = 13;
const NEW_KEYS = 21;

export interface HostKey {
  /** The public key as the client gets it. */
  readonly blob: Uint8Array;
  /** Signs an exchange hash. The whole signature blob. */
  readonly sign: (hash: Uint8Array) => Effect.Effect<Uint8Array>;
}

export interface Options {
  readonly pull: Effect.Effect<Array.NonEmptyReadonlyArray<Uint8Array>, Socket.SocketError>;
  readonly write: (bytes: Uint8Array) => Effect.Effect<void, Socket.SocketError>;
  readonly hostKey: HostKey;
  readonly packetSize: number;
  readonly rekeyAfter: number;
  /** How long a key exchange may take once it has begun. */
  readonly exchangeTime: Duration.Duration;
  /** Ends the connection from a fiber other than the one that reads. */
  readonly fail: (failure: Failure) => Effect.Effect<void>;
}

export interface Received {
  readonly sequence: number;
  readonly payload: Uint8Array;
}

export interface Transport {
  /** Exchanges identification strings and begins the first key exchange. Call it once, first. */
  readonly open: Effect.Effect<void, Failure>;
  /** The next message for the layers above. Only one fiber may call it. */
  readonly receive: Effect.Effect<Received, Failure>;
  /**
   * Sends a message from any fiber but the reading one, waiting out a key
   * exchange. `next` is called when the message is certain to be sent.
   */
  readonly send: (next: () => Option.Option<Uint8Array>) => Effect.Effect<void>;
  /** Sends a message from the reading fiber, which cannot wait for a key exchange it must read. */
  readonly reply: (payload: Uint8Array) => Effect.Effect<void, LimitReached>;
  /** The first exchange hash, which authentication signs. */
  readonly sessionId: () => Uint8Array;
  /** Drops everything sent from now on, and frees whoever is waiting to send. */
  readonly close: Effect.Effect<void>;
  /** Tells the client why it is being disconnected, if it is still reading. */
  readonly goodbye: (reason: number, description: string) => Effect.Effect<void>;
}

export const disconnected = (cause: Socket.SocketError): ClientDisconnected =>
  cause.reason._tag === "SocketCloseError"
    ? new ClientDisconnected({ message: "the client closed the connection" })
    : new ClientDisconnected({ message: "the connection was lost", cause });

const protocolError = (message: string): Effect.Effect<never, ProtocolError> =>
  Effect.fail(new ProtocolError({ message }));

export const expectFields = <A>(
  type: Messages.Message<A>,
  payload: Uint8Array,
): Effect.Effect<A, ProtocolError> =>
  Option.match(Messages.decode(type, payload), {
    onNone: () => protocolError(`malformed message ${type.id}`),
    onSome: Effect.succeed,
  });

/** What has been received and not read yet. */
const makeInput = (pull: Options["pull"]) => {
  let buffered: Uint8Array = new Uint8Array(0);

  const more = Effect.mapError(pull, disconnected);

  /** The next `size` bytes, left in place. */
  const peek = (size: number): Effect.Effect<Uint8Array, ClientDisconnected> =>
    buffered.length >= size
      ? Effect.succeed(buffered.subarray(0, size))
      : Effect.gen(function* () {
          const parts = [buffered];
          let length = buffered.length;
          while (length < size) {
            for (const chunk of yield* more) {
              parts.push(chunk);
              length += chunk.length;
            }
          }

          buffered = Wire.concat(parts);
          return buffered.subarray(0, size);
        });

  const skip = (size: number): void => {
    buffered = buffered.subarray(size);
  };

  return { peek, skip };
};

type Input = ReturnType<typeof makeInput>;

/** The client's identification string, without its line ending. */
const readVersion = Effect.fnUntraced(function* (input: Input) {
  for (let size = 1; size <= MAX_VERSION_LENGTH; size++) {
    const line = yield* input.peek(size);
    if (line[size - 1] !== LF) continue;
    const version = line.slice(0, line[size - 2] === CR ? size - 2 : size - 1);
    input.skip(size);
    const text = Option.getOrElse(Wire.decodeText(version), () => "");
    if (/^SSH-(?:2\.0|1\.99)-[\x20-\x7e]*$/.test(text)) return version;
    return yield* protocolError("the client did not identify itself as SSH 2.0");
  }
  return yield* protocolError("the client's identification string is too long");
});

/** A key exchange that has begun: the server's `KEXINIT`, then the client's, then the new keys. */
interface Exchange {
  readonly started: number;
  readonly ours: Uint8Array;
  theirs: Option.Option<{
    readonly payload: Uint8Array;
    readonly agreement: Negotiation.Agreement;
  }>;
  skipNext: boolean;
  opener: Option.Option<Protection.Opener>;
}

export const make = Effect.fnUntraced(function* (options: Options) {
  const services = yield* Effect.context<Services>();
  const digest = yield* Digest.Digest;
  const agreement = yield* KeyAgreement.KeyAgreement;
  const random = yield* SecureRandom.SecureRandom;
  const closed = yield* Deferred.make<void>();
  const lock = Semaphore.makeUnsafe(1);
  /** Open unless a key exchange holds back everything else. */
  const gate = Latch.makeUnsafe(true);
  const input = makeInput(options.pull);
  const deferred: Array<Uint8Array> = [];

  let isClosed = false;
  let opener = Protection.plainOpener(options.packetSize);
  let sealer = yield* Protection.plainSealer;
  let sequenceIn = 0;
  let sequenceOut = 0;
  let bytes = 0;
  let packets = 0;
  let strict = false;
  let receivedNewKeys = false;
  let clientVersion: Uint8Array = new Uint8Array(0);
  let sessionId: Uint8Array = new Uint8Array(0);
  let exchange = Option.none<Exchange>();

  const sha256 = (data: Uint8Array): Effect.Effect<Uint8Array> =>
    Effect.orDie(digest.digest(Digest.sha256, data));

  const write = (data: Uint8Array): Effect.Effect<void> =>
    Effect.raceFirst(
      // A fiber that is being interrupted, or must not be, can still be left
      // writing to a client that stopped reading: `close` ends the wait.
      Effect.interruptible(options.write(data)),
      Deferred.await(closed),
    ).pipe(Effect.catch((error) => options.fail(disconnected(error))));

  /** The next packet to write. The caller holds the lock, and cannot be interrupted. */
  const seal = (payload: Uint8Array): Effect.Effect<Uint8Array> =>
    Effect.suspend(() => {
      const sequence = sequenceOut;
      sequenceOut = (sequenceOut + 1) >>> 0;
      packets++;
      bytes += payload.length;
      return sealer.seal(sequence, payload);
    });

  /** Seals and writes one packet, as {@link seal}'s caller. */
  const put = (payload: Uint8Array): Effect.Effect<void> => Effect.flatMap(seal(payload), write);

  const locked = <A>(effect: Effect.Effect<A>): Effect.Effect<A> =>
    lock.withPermits(1)(Effect.uninterruptible(effect));

  /**
   * Sends the server's `KEXINIT` and holds everything else back, unless that
   * was done while the caller waited for the lock, which it holds.
   */
  const begin = Effect.gen(function* () {
    if (Option.isSome(exchange)) return exchange.value;
    gate.closeUnsafe();
    const cookie = yield* Effect.orDie(random.randomBytes(16));
    const ours = Messages.encode(Messages.KexInit, Negotiation.offer(cookie, !receivedNewKeys));
    const begun: Exchange = {
      started: yield* Clock.currentTimeMillis,
      ours,
      theirs: Option.none(),
      skipNext: false,
      opener: Option.none(),
    };
    exchange = Option.some(begun);
    yield* put(ours);

    return begun;
  });

  const isExchanging = (): boolean => Option.isSome(exchange);

  /** Begins a key exchange once the keys have protected enough. */
  const rekey: Effect.Effect<void> = Effect.suspend(() =>
    !isExchanging() && (bytes >= options.rekeyAfter || packets >= MAX_PACKETS_PER_KEY)
      ? locked(Effect.suspend(() => (isClosed ? Effect.void : Effect.asVoid(begin))))
      : Effect.void,
  );

  const send = (next: () => Option.Option<Uint8Array>): Effect.Effect<void> =>
    gate.await.pipe(
      Effect.andThen(
        locked(
          Effect.suspend(() => {
            if (isClosed) return Effect.succeed(true);
            // A key exchange may have begun while this fiber waited.
            if (!gate.isOpen()) return Effect.succeed(false);
            return Effect.as(
              Option.match(next(), { onNone: () => Effect.void, onSome: put }),
              true,
            );
          }),
        ),
      ),
      Effect.flatMap((sent) => (sent ? rekey : send(next))),
    );

  const reply = (payload: Uint8Array): Effect.Effect<void, LimitReached> =>
    Effect.flatMap(
      locked(
        Effect.suspend(() => {
          if (gate.isOpen()) return Effect.as(put(payload), true);
          return Effect.succeed(deferred.push(payload) <= MAX_DEFERRED);
        }),
      ),
      (accepted) =>
        accepted ? Effect.void : Effect.fail(new LimitReached({ limit: "pendingReplies" })),
    );

  const onKexInit = Effect.fnUntraced(function* (payload: Uint8Array) {
    const current = yield* locked(begin);
    if (Option.isSome(current.theirs)) {
      return yield* protocolError("a second key exchange before the first finished");
    }
    const client = yield* expectFields(Messages.KexInit, payload);
    const agreed = yield* Effect.fromResult(Negotiation.negotiate(client));
    if (!receivedNewKeys) {
      strict = agreed.strict;
      // Strict key exchange (OpenSSH's PROTOCOL, section 1.10): nothing may
      // be slipped in before the first packets are protected.
      if (strict && sequenceIn !== 1) {
        return yield* protocolError("a message before the first key exchange");
      }
    }
    current.theirs = Option.some({ payload, agreement: agreed });
    current.skipNext = agreed.skipGuess;
  });

  const onKexEcdhInit = Effect.fnUntraced(function* (payload: Uint8Array) {
    const current = Option.getOrUndefined(exchange);
    const theirs = Option.getOrUndefined(current?.theirs ?? Option.none());
    if (current === undefined || theirs === undefined || Option.isSome(current.opener)) {
      return yield* protocolError("a key exchange message out of turn");
    }
    if (current.skipNext) {
      current.skipNext = false;
      return;
    }
    const { publicKey } = yield* expectFields(Messages.KexEcdhInit, payload);
    const pair = yield* Effect.orDie(agreement.generateKeyPair(KeyAgreement.x25519));
    const secret = yield* KeyAgreement.publicKey(KeyAgreement.x25519, publicKey).pipe(
      Effect.flatMap((peer) => agreement.deriveSharedSecret(pair.privateKey, peer)),
      Effect.mapError(() => new ProtocolError({ message: "invalid key exchange public key" })),
    );
    // RFC 8731 section 3: a low order public key gives an all-zero secret.
    if (secret.every((octet) => octet === 0)) {
      return yield* protocolError("invalid key exchange public key");
    }
    const serverPublicKey = yield* Effect.orDie(KeyAgreement.toBytes(pair.publicKey));
    const shared = Wire.mpint(secret);
    const hash = yield* sha256(
      Wire.concat([
        Wire.encode(exchangeHashFields, {
          clientVersion: clientVersion,
          serverVersion: Wire.encodeText(VERSION),
          clientInit: theirs.payload,
          serverInit: current.ours,
          hostKey: options.hostKey.blob,
          clientPublicKey: publicKey,
          serverPublicKey,
        }),
        shared,
      ]),
    );
    const first = !receivedNewKeys;
    if (first) sessionId = hash;
    const signature = yield* options.hostKey.sign(hash);

    // RFC 4253 section 7.2. SHA-256 is as long as the longest key needed.
    const derive = (letter: string) =>
      sha256(Wire.concat([shared, hash, Wire.encodeText(letter), sessionId]));
    const keysIn = { iv: yield* derive("A"), key: yield* derive("C"), mac: yield* derive("E") };
    const keysOut = { iv: yield* derive("B"), key: yield* derive("D"), mac: yield* derive("F") };
    current.opener = Option.some(
      yield* Effect.provideContext(
        Protection.opener(theirs.agreement.in, keysIn, options.packetSize),
        services,
      ),
    );
    const nextSealer = yield* Effect.provideContext(
      Protection.sealer(theirs.agreement.out, keysOut),
      services,
    );

    yield* locked(
      Effect.gen(function* () {
        const answer = [
          yield* seal(
            Messages.encode(Messages.KexEcdhReply, {
              hostKey: options.hostKey.blob,
              publicKey: serverPublicKey,
              signature,
            }),
          ),
          yield* seal(Messages.encode(Messages.NewKeys, {})),
        ];
        sealer = nextSealer;
        if (strict) sequenceOut = 0;
        if (first && theirs.agreement.extInfo) answer.push(yield* seal(SIGNATURE_ALGORITHMS));
        for (const held of deferred.splice(0)) answer.push(yield* seal(held));
        // In one write: Nagle's algorithm would hold a second one back until
        // the client's delayed acknowledgement of the first.
        yield* write(Wire.concat(answer));
        gate.openUnsafe();
      }),
    );
  });

  const onNewKeys = Effect.suspend(() => {
    const next = Option.flatMap(exchange, (current) => current.opener);
    if (Option.isNone(next)) return protocolError("new keys out of turn");
    opener = next.value;
    if (strict) sequenceIn = 0;
    bytes = 0;
    packets = 0;
    exchange = Option.none();
    return Effect.void;
  });

  const readPacket: Effect.Effect<Received, Failure> = Effect.gen(function* () {
    const size = yield* opener.length(yield* input.peek(opener.headLength));
    const packet = yield* input.peek(size);

    input.skip(size);
    const sequence = sequenceIn;
    sequenceIn = (sequenceIn + 1) >>> 0;
    packets++;
    bytes += size;
    return { sequence, payload: yield* opener.open(sequence, packet) };
  });

  /** {@link readPacket}, in what is left of a running key exchange's time. */
  const read: Effect.Effect<Received, Failure> = Effect.suspend(() =>
    Option.match(exchange, {
      onNone: () => readPacket,
      onSome: ({ started }) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          Effect.timeoutOrElse(readPacket, {
            duration: Duration.subtract(options.exchangeTime, Duration.millis(now - started)),
            orElse: () => Effect.fail(new LimitReached({ limit: "handshakeTime" })),
          }),
        ),
    }),
  );

  const open = Effect.gen(function* () {
    yield* write(Wire.encodeText(`${VERSION}\r\n`));
    yield* locked(begin);
    clientVersion = yield* readVersion(input);
  });

  /** Handles a message the transport owns; `false` if it is for the layers above. */
  const handle = Effect.fnUntraced(function* ({ payload }: Received) {
    const id = payload[0] ?? 0;
    switch (id) {
      case Messages.Disconnect.id: {
        yield* expectFields(Messages.Disconnect, payload);
        return yield* new ClientDisconnected({ message: "the client disconnected" });
      }
      case Messages.IGNORE:
      case Messages.Unimplemented.id:
      case Messages.DEBUG: {
        return strict && !receivedNewKeys
          ? yield* protocolError("a message during the first key exchange")
          : true;
      }
      case Messages.KexInit.id: {
        yield* onKexInit(payload);
        return true;
      }
      case Messages.KexEcdhInit.id: {
        yield* onKexEcdhInit(payload);
        return true;
      }
      case NEW_KEYS: {
        yield* expectFields(Messages.NewKeys, payload);
        yield* onNewKeys;
        receivedNewKeys = true;
        return true;
      }
    }
    // Once the client has sent `KEXINIT`, only the key exchange may follow.
    if (!receivedNewKeys || Option.exists(exchange, (current) => Option.isSome(current.theirs))) {
      return yield* protocolError(`message ${id} during a key exchange`);
    }

    return false;
  });

  const receive: Effect.Effect<Received, Failure> = Effect.gen(function* () {
    while (true) {
      yield* rekey;
      const received = yield* read;
      if (!(yield* handle(received))) return received;
    }
  });

  const close = Effect.suspend(() => {
    isClosed = true;
    gate.openUnsafe();
    return Effect.asVoid(Deferred.succeed(closed, undefined));
  });

  const goodbye = (reason: number, description: string): Effect.Effect<void> =>
    Effect.timeoutOption(
      Effect.interruptible(
        lock.withPermits(1)(
          Effect.suspend(() =>
            sealer.seal(
              sequenceOut,
              Messages.encode(Messages.Disconnect, {
                reason,
                description: Wire.encodeText(description),
                language: new Uint8Array(0),
              }),
            ),
          ).pipe(Effect.flatMap(options.write), Effect.ignore),
        ),
      ),
      "1 second",
    ).pipe(Effect.asVoid);

  const transport: Transport = {
    open,
    receive,
    send,
    reply,
    sessionId: () => sessionId,
    close,
    goodbye,
  };
  return transport;
});

const exchangeHashFields = Wire.struct({
  clientVersion: Wire.string,
  serverVersion: Wire.string,
  clientInit: Wire.string,
  serverInit: Wire.string,
  hostKey: Wire.string,
  clientPublicKey: Wire.string,
  serverPublicKey: Wire.string,
});

/** The client key types the server verifies (RFC 8308 section 3.1). */
const SIGNATURE_ALGORITHMS = /* @__PURE__ */ Messages.encode(Messages.ExtInfo, {
  count: 1,
  extensions: /* @__PURE__ */ Wire.concat([
    /* @__PURE__ */ Wire.encode(Wire.text, "server-sig-algs"),
    /* @__PURE__ */ Wire.encode(Wire.text, "ssh-ed25519"),
  ]),
});
