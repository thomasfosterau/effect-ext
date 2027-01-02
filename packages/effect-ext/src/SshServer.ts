/**
 * An SSH 2.0 server over any Effect `Socket`: each shell or command runs a
 * handler of yours, and an {@link Authenticator} decides who signs in. It has
 * not been reviewed for public use yet.
 *
 * @since 0.20.0
 */
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import * as Aead from "effect/crypto/Aead";
import * as Cipher from "effect/crypto/Cipher";
import * as Digest from "effect/crypto/Digest";
import * as KeyAgreement from "effect/crypto/KeyAgreement";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as Socket from "effect/socket/Socket";
import * as Authentication from "./internal/ssh/authentication.ts";
import * as Connection from "./internal/ssh/connection.ts";
import {
  ClientDisconnected,
  InvalidTag,
  LimitReached,
  NoCommonAlgorithm,
  ProtocolError,
} from "./internal/ssh/errors.ts";
import * as Messages from "./internal/ssh/messages.ts";
import { MIN_PACKET_LIMIT } from "./internal/ssh/protection.ts";
import * as Transport from "./internal/ssh/transport.ts";
import * as Wire from "./internal/ssh/wire.ts";

export {
  /**
   * The connection ended before the client signed in, or while a session was
   * running.
   *
   * @example
   * ```ts
   * import { ClientDisconnected } from "@thomasfosterau/effect-ext/SshServer"
   *
   * console.log(new ClientDisconnected({ message: "the client disconnected" }).message) // "the client disconnected"
   * ```
   *
   * @since 0.20.0
   * @category errors
   */
  ClientDisconnected,
  /**
   * A packet's authentication tag did not match: it was altered or damaged on
   * the way.
   *
   * @example
   * ```ts
   * import { InvalidTag } from "@thomasfosterau/effect-ext/SshServer"
   *
   * console.log(new InvalidTag({}).message) // "a packet failed authentication"
   * ```
   *
   * @since 0.20.0
   * @category errors
   */
  InvalidTag,
  /**
   * The client reached one of the server's {@link Limits}.
   *
   * @example
   * ```ts
   * import { LimitReached } from "@thomasfosterau/effect-ext/SshServer"
   *
   * console.log(new LimitReached({ limit: "idleTime" }).message) // "limit reached: idleTime"
   * ```
   *
   * @since 0.20.0
   * @category errors
   */
  LimitReached,
  /**
   * The client supports none of the server's algorithms for one part of the
   * connection. `offered` is what it does support.
   *
   * @example
   * ```ts
   * import { NoCommonAlgorithm } from "@thomasfosterau/effect-ext/SshServer"
   *
   * console.log(new NoCommonAlgorithm({ kind: "host key", offered: ["ssh-rsa"] }).message) // "no common host key algorithm"
   * ```
   *
   * @since 0.20.0
   * @category errors
   */
  NoCommonAlgorithm,
  /**
   * The client broke the protocol: bytes that are not SSH, a malformed packet or
   * message, or one sent out of turn.
   *
   * @example
   * ```ts
   * import { ProtocolError } from "@thomasfosterau/effect-ext/SshServer"
   *
   * console.log(new ProtocolError({ message: "new keys out of turn" }).message) // "new keys out of turn"
   * ```
   *
   * @since 0.20.0
   * @category errors
   */
  ProtocolError,
};

/**
 * The host key is missing, is not an Ed25519 key, or cannot sign.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Signature from "effect/crypto/Signature"
 * import * as SshServer from "@thomasfosterau/effect-ext/SshServer"
 *
 * // A key from a configuration file, which may be missing or broken.
 * const start = (seed: Uint8Array) =>
 *   Signature.privateKey(Signature.ed25519, seed).pipe(
 *     Effect.mapError((cause) => new SshServer.InvalidHostKey({ message: "bad SSH_HOST_KEY", cause })),
 *     Effect.flatMap((hostKey) => SshServer.make({ hostKey })),
 *     Effect.provide(SshServer.layerWebCrypto),
 *   )
 * Effect.runPromise(Effect.flip(start(new Uint8Array(3)))).then(console.log)
 * ```
 *
 * @since 0.20.0
 * @category errors
 */
export class InvalidHostKey extends Schema.TaggedError<
  InvalidHostKey,
  { readonly brand: unique symbol }
>()("InvalidHostKey", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/**
 * Every way a connection can fail.
 *
 * @since 0.20.0
 * @category errors
 */
export type SshError =
  | ClientDisconnected
  | InvalidTag
  | LimitReached
  | NoCommonAlgorithm
  | ProtocolError;

/**
 * An `ssh-ed25519` public key: a client's, or the server's own.
 *
 * @since 0.20.0
 * @category models
 */
export interface PublicKey {
  /** As OpenSSH writes it in `authorized_keys`, without a comment: `ssh-ed25519 AAAAC3…`. */
  readonly text: string;
  /** As `ssh-keygen -l` prints it: `SHA256:…`. */
  readonly fingerprint: string;
}

/**
 * Who signed in.
 *
 * @since 0.20.0
 * @category models
 */
export interface Identity {
  /** What the client calls itself. With `none`, nothing backs it up. */
  readonly username: string;
  /** The key that proved it, if one did. */
  readonly publicKey: Option.Option<PublicKey>;
}

/**
 * A terminal's size, in characters and, if the client says, in pixels. Each is
 * at most 65,535, and any may be 0, for "unknown".
 *
 * @since 0.20.0
 * @category models
 */
export interface Size {
  readonly columns: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The terminal a client asked for.
 *
 * @since 0.20.0
 * @category models
 */
export interface Terminal {
  /** The client's `TERM`, such as `xterm-256color`. */
  readonly type: string;
  /** The size when the session started; `resizes` has the later ones. */
  readonly size: Size;
}

/**
 * One shell or command a client started.
 *
 * @since 0.20.0
 * @category models
 */
export interface Session {
  readonly identity: Identity;
  /** `None` when the client wants no terminal, as for most commands. */
  readonly terminal: Option.Option<Terminal>;
  /** Changes of the terminal's size. A slow reader sees only the latest. */
  readonly resizes: Stream.Stream<Size>;
  /** The variables the client sent. It chooses them: check before relying on one. */
  readonly environment: HashMap.HashMap<string, string>;
  /** The command to run; `None` for a shell. */
  readonly command: Option.Option<string>;
  /**
   * What the client types or pipes in, until it closes its side. Read it from
   * one place: two readers share the bytes between them. A client is held back
   * while the input is not read.
   */
  readonly input: Stream.Stream<Uint8Array>;
  /**
   * Writes to the client, waiting while the client is not ready for more. With
   * a terminal, a new line is `\r\n`.
   */
  readonly write: (data: Uint8Array | string) => Effect.Effect<void>;
  /** {@link Session.write}, to the client's standard error. */
  readonly writeError: (data: Uint8Array | string) => Effect.Effect<void>;
}

/**
 * Runs a session and succeeds with its exit status.
 *
 * Its `Scope` closes when it returns. If the client goes away or the
 * connection fails, the handler is interrupted, so it has no connection errors
 * to deal with. A defect is logged and ends the session with status 1.
 *
 * @since 0.20.0
 * @category models
 */
export type Handler<R = never> = (session: Session) => Effect.Effect<number, never, R>;

/**
 * Decides who may sign in. A method left out is not offered.
 *
 * {@link Server.serve} asks for it once per connection, so an application can
 * provide one that knows the client's address, to count failures or to refuse
 * an address outright.
 *
 * @since 0.20.0
 * @category services
 */
export class Authenticator extends Context.Service<
  Authenticator,
  {
    /** Lets a client in without proof of who it is. */
    readonly none?: (username: string) => Effect.Effect<boolean>;
    readonly password?: (username: string, password: Redacted.Redacted) => Effect.Effect<boolean>;
    /**
     * Whether `key` may sign in as `username`. Called when the client asks
     * whether to use the key, and again once it has proved it holds the key.
     */
    readonly publicKey?: (username: string, key: PublicKey) => Effect.Effect<boolean>;
  }
>()("@thomasfosterau/effect-ext/SshServer/Authenticator") {}

/**
 * An {@link Authenticator} that lets everyone in, under any name.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Authenticator, layerAnonymous } from "@thomasfosterau/effect-ext/SshServer"
 *
 * const program = Authenticator.use((authenticator) =>
 *   Effect.succeed(Object.keys(authenticator)),
 * ).pipe(Effect.provide(layerAnonymous))
 * Effect.runPromise(program).then(console.log) // ["none"]
 * ```
 *
 * @since 0.20.0
 * @category layers
 */
export const layerAnonymous: Layer.Layer<Authenticator> = /* @__PURE__ */ Layer.succeed(
  Authenticator,
  { none: () => Effect.succeed(true) },
);

/**
 * The cryptography a server uses.
 *
 * @since 0.20.0
 * @category services
 */
export type Crypto =
  | Aead.Aead
  | Cipher.Cipher
  | Digest.Digest
  | KeyAgreement.KeyAgreement
  | Mac.Mac
  | SecureRandom.SecureRandom
  | Signature.Signature;

/**
 * {@link Crypto} from the platform's Web Crypto.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Signature from "effect/crypto/Signature"
 * import * as SshServer from "@thomasfosterau/effect-ext/SshServer"
 *
 * const program = Signature.Signature.use((signature) =>
 *   signature.generateKeyPair(Signature.ed25519),
 * ).pipe(
 *   Effect.flatMap(({ privateKey }) => SshServer.make({ hostKey: privateKey })),
 *   Effect.provide(SshServer.layerWebCrypto),
 * )
 * Effect.runPromise(program).then((server) => console.log(server.publicKey.text.slice(0, 11)))
 * // "ssh-ed25519"
 * ```
 *
 * @since 0.20.0
 * @category layers
 */
export const layerWebCrypto: Layer.Layer<Crypto> = /* @__PURE__ */ Layer.mergeAll(
  Aead.layerWebCrypto,
  Cipher.layerWebCrypto,
  Digest.layerWebCrypto,
  KeyAgreement.layerWebCrypto,
  Mac.layerWebCrypto,
  Signature.layerWebCrypto,
).pipe(/* @__PURE__ */ Layer.provideMerge(SecureRandom.layerWebCrypto));

/**
 * What one client may use up. A connection that reaches one fails with
 * {@link LimitReached}. None of them is about a client's address, which a
 * `Socket` does not have: see {@link Server.serve}.
 *
 * @since 0.20.0
 * @category models
 */
export interface Limits {
  /** From connecting to being signed in, and for each later key exchange. Default 2 minutes. */
  readonly handshakeTime?: Duration.Input;
  /** With no data either way and nothing asked for. Default 15 minutes. */
  readonly idleTime?: Duration.Input;
  /** For the whole connection. Default 24 hours. */
  readonly connectionTime?: Duration.Input;
  /** Attempts to sign in that may fail. Default 6. */
  readonly authenticationAttempts?: number;
  /**
   * The longest packet read, in bytes. Default 35,000, which is also the
   * least: SSH requires it, and a smaller number means the same.
   */
  readonly packetSize?: number;
  /** Sessions open at once; the client is refused more. Default 10. */
  readonly sessions?: number;
  /** Bytes sent and received before the server changes keys. Default 1 GiB. */
  readonly rekeyAfter?: number;
}

/**
 * @since 0.20.0
 * @category models
 */
export interface Options {
  /**
   * The key clients know the server by. Generate it once and keep it: a client
   * that has connected before refuses a server whose key has changed.
   */
  readonly hostKey: Signature.PrivateKey<Signature.Ed25519>;
  readonly limits?: Limits;
}

/**
 * @since 0.20.0
 * @category models
 */
export interface Server {
  /** The host key's public half, for a `known_hosts` file or to show users. */
  readonly publicKey: PublicKey;
  /**
   * Serves one connection, running `handler` for each shell or command.
   *
   * Succeeds when a client that has signed in disconnects with no session
   * running, and closes the socket however it ends. Interrupting it
   * disconnects the client.
   *
   * A limit on a client's address goes around this call, where the address is
   * known: on Node, `NodeSocket.NetSocket` in `SocketServer.run`'s handler.
   *
   * On Node, give `NodeSocketServer.make` the option `noDelay: true`. Without
   * it, small writes such as the echo of each key can wait 40 ms for the last.
   */
  readonly serve: <R>(
    socket: Socket.Socket,
    handler: Handler<R>,
  ) => Effect.Effect<void, SshError, Authenticator | Exclude<R, Scope.Scope>>;
}

/** The RFC's disconnect reasons (RFC 4253 section 11.1). */
const BY_APPLICATION = 11;
const reasonOf: (failure: SshError) => number = Match.type<SshError>().pipe(
  Match.tagsExhaustive({
    ClientDisconnected: () => BY_APPLICATION,
    InvalidTag: () => 5,
    LimitReached: ({ limit }) => (limit === "authenticationAttempts" ? 14 : BY_APPLICATION),
    NoCommonAlgorithm: () => 3,
    ProtocolError: () => 2,
  }),
);

const limitAfter = (duration: Duration.Duration, limit: LimitReached["limit"]) => ({
  duration,
  orElse: () => Effect.fail(new LimitReached({ limit })),
});

const invalidHostKey = (message: string) => (cause: unknown) =>
  new InvalidHostKey({ message, cause });

/** Checks the host key by signing with it, and encodes its public half. */
const loadHostKey = Effect.fnUntraced(function* (
  privateKey: Signature.PrivateKey<Signature.Ed25519>,
) {
  const signature = yield* Signature.Signature;
  if (!Signature.isPrivateKey(privateKey) || !Predicate.isTagged(privateKey.algorithm, "Ed25519")) {
    return yield* new InvalidHostKey({ message: "the host key must be an Ed25519 private key" });
  }
  const publicKey = yield* signature
    .publicKeyOf(privateKey)
    .pipe(Effect.mapError(invalidHostKey("the host key has no public half")));
  const probe = Wire.encodeText("effect-ext");
  const works = yield* signature.sign(privateKey, probe).pipe(
    Effect.flatMap((signed) => signature.verify(publicKey, signed, probe)),
    Effect.mapError(invalidHostKey("the host key cannot sign")),
  );
  if (!works) {
    return yield* new InvalidHostKey({ message: "the host key cannot sign" });
  }
  const bytes = yield* Effect.mapError(
    Signature.toBytes(publicKey),
    invalidHostKey("the host key has no public half"),
  );

  const hostKey: Transport.HostKey = {
    blob: Authentication.keyBlob(bytes),
    sign: (hash) =>
      Effect.map(Effect.orDie(signature.sign(privateKey, hash)), (signed) =>
        Wire.encode(Messages.KeyBlob, { algorithm: Authentication.KEY_ALGORITHM, bytes: signed }),
      ),
  };
  return hostKey;
});

/**
 * Makes a server, failing if its host key cannot be used.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Signature from "effect/crypto/Signature"
 * import * as SshServer from "@thomasfosterau/effect-ext/SshServer"
 *
 * // 32 random bytes, generated once and kept secret.
 * const seed = new Uint8Array(32).fill(7)
 *
 * const program = Effect.gen(function* () {
 *   const hostKey = yield* Signature.privateKey(Signature.ed25519, seed)
 *   const server = yield* SshServer.make({ hostKey })
 *   return server.publicKey.fingerprint
 * }).pipe(Effect.provide(SshServer.layerWebCrypto))
 *
 * Effect.runPromise(program).then(console.log)
 * ```
 *
 * @since 0.20.0
 * @category constructors
 */
export const make = Effect.fnUntraced(function* ({
  hostKey: privateKey,
  limits = {},
}: Options): Effect.fn.Return<Server, InvalidHostKey, Crypto> {
  const crypto = Context.pick(
    Aead.Aead,
    Cipher.Cipher,
    Digest.Digest,
    KeyAgreement.KeyAgreement,
    Mac.Mac,
    SecureRandom.SecureRandom,
    Signature.Signature,
  )(yield* Effect.context<Crypto>());
  const hostKey = yield* loadHostKey(privateKey);
  const publicKey = yield* Authentication.describeKey(hostKey.blob);
  const handshakeTime = Duration.fromInputUnsafe(limits.handshakeTime ?? "2 minutes");
  const idleTime = Duration.fromInputUnsafe(limits.idleTime ?? "15 minutes");
  const connectionTime = Duration.fromInputUnsafe(limits.connectionTime ?? "24 hours");
  const packetSize = Math.max(MIN_PACKET_LIMIT, limits.packetSize ?? MIN_PACKET_LIMIT);

  const serveIn = Effect.fnUntraced(function* <R>(
    socket: Socket.Socket,
    handler: Handler<R>,
    ioScope: Scope.Scope,
  ) {
    const checks = yield* Authenticator;
    const failed = yield* Deferred.make<never, SshError>();
    const sessions = yield* Scope.make();
    const pull = yield* Socket.readerBytes(socket).pipe(
      Scope.provide(ioScope),
      Effect.mapError(Transport.disconnected),
    );
    const writer = yield* Scope.provide(socket.writer, ioScope);
    const transport = yield* Transport.make({
      pull,
      write: writer.write,
      hostKey,
      packetSize,
      rekeyAfter: limits.rekeyAfter ?? 2 ** 30,
      exchangeTime: handshakeTime,
      fail: (failure) => Effect.asVoid(Deferred.fail(failed, failure)),
    }).pipe(Effect.provideContext(crypto));

    let connection = Option.none<Connection.Connection<R>>();
    const main = Effect.gen(function* () {
      const identity = yield* transport.open.pipe(
        Effect.andThen(
          Authentication.authenticate(transport, checks, limits.authenticationAttempts ?? 6),
        ),
        Effect.provideContext(crypto),
        Effect.timeoutOrElse(limitAfter(handshakeTime, "handshakeTime")),
      );
      const signedIn = yield* Connection.make({
        transport,
        identity,
        handler,
        maxChannels: limits.sessions ?? 10,
        idleTime,
        scope: sessions,
      });
      connection = Option.some(signedIn);

      return yield* signedIn.run;
    }).pipe(
      Effect.raceFirst(Deferred.await(failed)),
      Effect.timeoutOrElse(limitAfter(connectionTime, "connectionTime")),
    );

    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const exit: Exit.Exit<never, SshError> = yield* Effect.exit(restore(main));
        const isIdle = Option.exists(connection, (signedIn) => !signedIn.isBusy());
        yield* transport.close;
        if (Option.isSome(connection)) yield* connection.value.release;
        yield* Scope.close(sessions, exit);
        const failure = Exit.findErrorOption(exit);
        const left = Option.exists(failure, Predicate.isTagged("ClientDisconnected"));
        if (Option.isNone(failure)) {
          yield* transport.goodbye(BY_APPLICATION, "the server is closing the connection");
        } else if (!left) {
          yield* transport.goodbye(reasonOf(failure.value), failure.value.message);
        }
        yield* Effect.timeoutOption(
          Effect.interruptible(Effect.ignore(writer.write(new Socket.CloseEvent()))),
          "1 second",
        );

        return left && isIdle ? undefined : yield* exit;
      }),
    );
  });

  return {
    publicKey,
    serve: <R>(socket: Socket.Socket, handler: Handler<R>) =>
      Effect.scopedWith((scope) =>
        serveIn(socket, (session) => Effect.scoped(handler(session)), scope),
      ),
  };
});
