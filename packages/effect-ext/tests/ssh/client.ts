/**
 * An SSH client for the server's tests, joined to it in memory. It does as it
 * is told, in any order, so a test can break each rule in turn.
 *
 * @module
 */
// The tests call these on what `connect` infers, which fallow does not trace.
// fallow-ignore-file unused-class-member
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Digest from "effect/crypto/Digest";
import * as KeyAgreement from "effect/crypto/KeyAgreement";
import * as Signature from "effect/crypto/Signature";
import * as Socket from "effect/socket/Socket";
import type * as SshServer from "@thomasfosterau/effect-ext/SshServer";
import * as Messages from "../../src/internal/ssh/messages.ts";
import type { KexInit } from "../../src/internal/ssh/negotiation.ts";
import * as Protection from "../../src/internal/ssh/protection.ts";
import * as Wire from "../../src/internal/ssh/wire.ts";

type Bytes = Queue.Queue<Uint8Array, Socket.SocketError>;

const closedError = () =>
  new Socket.SocketError({ reason: new Socket.SocketCloseError({ code: 1000 }) });

const end = (queue: Bytes) => Queue.fail(queue, closedError());

const bytesOf = (data: Uint8Array | string): Uint8Array =>
  Predicate.isString(data) ? Wire.encodeText(data) : data;

/** The first cipher and MAC of an offer. */
const suite = (cipher: ReadonlyArray<string>, mac: ReadonlyArray<string>): Protection.Suite =>
  // SAFETY: a test that gets as far as keys offers ones the server has.
  ({ cipher: cipher[0], mac: mac[0] }) as Protection.Suite;

/** A socket that reads from one queue and writes to the other. */
const socketOf = (incoming: Bytes, outgoing: Bytes): Socket.Socket =>
  Socket.make({
    reader: Effect.succeed({
      pull: Queue.takeAll(incoming),
      upgrade: Socket.SocketUpgradeError.unsupported,
    }),
    writer: Effect.succeed({
      write: (chunk) =>
        Socket.isCloseEvent(chunk)
          ? Effect.asVoid(end(outgoing))
          : Effect.asVoid(Queue.offer(outgoing, bytesOf(chunk))),
      writeAll: (chunks) => Effect.asVoid(Queue.offerAll(outgoing, chunks.map(bytesOf))),
    }),
  });

export const defaultOffer: KexInit = {
  cookie: new Uint8Array(16),
  keyExchange: ["curve25519-sha256", "ext-info-c", "kex-strict-c-v00@openssh.com"],
  hostKey: ["ssh-ed25519"],
  cipherIn: ["aes128-gcm@openssh.com"],
  cipherOut: ["aes128-gcm@openssh.com"],
  macIn: ["hmac-sha2-256"],
  macOut: ["hmac-sha2-256"],
  compressionIn: ["none"],
  compressionOut: ["none"],
  languageIn: [],
  languageOut: [],
  guessFollows: false,
  reserved: 0,
};

const CLIENT_VERSION = "SSH-2.0-test";

export class Client {
  readonly incoming: Bytes;
  readonly outgoing: Bytes;
  /** How the server's side ended. */
  readonly served: Fiber.Fiber<void, SshServer.SshError>;
  sessionId: Uint8Array = new Uint8Array(0);
  /** The server's host key blob. */
  hostKey: Uint8Array = new Uint8Array(0);
  buffered: Uint8Array = new Uint8Array(0);
  opener = Protection.plainOpener(2 ** 20);
  sealer: Option.Option<Protection.Sealer> = Option.none();
  sequenceIn = 0;
  sequenceOut = 0;
  serverInit: Uint8Array = new Uint8Array(0);

  constructor(incoming: Bytes, outgoing: Bytes, served: Fiber.Fiber<void, SshServer.SshError>) {
    this.incoming = incoming;
    this.outgoing = outgoing;
    this.served = served;
  }

  /** Sends bytes as they are. */
  raw(bytes: Uint8Array) {
    return Queue.offer(this.outgoing, bytes);
  }

  take(size: number): Effect.Effect<Uint8Array, Socket.SocketError> {
    return Effect.gen({ self: this }, function* () {
      while (this.buffered.length < size) {
        this.buffered = Wire.concat([this.buffered, yield* Queue.take(this.incoming)]);
      }

      const taken = this.buffered.slice(0, size);
      this.buffered = this.buffered.slice(size);
      return taken;
    });
  }

  /** A packet as it goes on the wire. */
  seal(payload: Uint8Array) {
    return Effect.gen({ self: this }, function* () {
      const sealer = Option.isSome(this.sealer) ? this.sealer.value : yield* Protection.plainSealer;
      return yield* sealer.seal(this.sequenceOut++, payload);
    });
  }

  sendPayload(payload: Uint8Array) {
    return Effect.flatMap(this.seal(payload), (packet) => this.raw(packet));
  }

  send<A>(type: Messages.Message<A>, value: A) {
    return this.sendPayload(Messages.encode(type, value));
  }

  /** The server's next message. */
  get receive() {
    return Effect.gen({ self: this }, function* () {
      const head = yield* this.take(this.opener.headLength);
      const size = yield* this.opener.length(head);
      const packet = Wire.concat([head, yield* this.take(size - head.length)]);
      return yield* this.opener.open(this.sequenceIn++, packet);
    });
  }

  /** The server's next message, which must be a `type`. */
  expect<A>(type: Messages.Message<A>) {
    return Effect.flatMap(this.receive, (payload) =>
      payload[0] === type.id
        ? Effect.orDie(Effect.fromOption(Messages.decode(type, payload)))
        : Effect.die(new Error(`expected message ${type.id}, got ${payload[0]}`)),
    );
  }

  /** Exchanges version lines and reads the server's `KEXINIT`. */
  get greet() {
    return Effect.gen({ self: this }, function* () {
      yield* this.raw(Wire.encodeText(`${CLIENT_VERSION}\r\n`));
      const version = yield* this.take("SSH-2.0-effect_ext\r\n".length);
      this.serverInit = yield* this.receive;

      return version;
    });
  }

  /** Runs a key exchange from the client's `KEXINIT`, with the server's already read. */
  exchange(offer: KexInit = defaultOffer) {
    return Effect.gen({ self: this }, function* () {
      const clientInit = Messages.encode(Messages.KexInit, offer);
      yield* this.sendPayload(clientInit);
      yield* this.finishExchange(clientInit, offer);
    });
  }

  finishExchange(clientInit: Uint8Array, offer: KexInit = defaultOffer) {
    return Effect.gen({ self: this }, function* () {
      const digest = yield* Digest.Digest;
      const agreement = yield* KeyAgreement.KeyAgreement;
      const pair = yield* agreement.generateKeyPair(KeyAgreement.x25519);
      const publicKey = yield* KeyAgreement.toBytes(pair.publicKey);
      yield* this.send(Messages.KexEcdhInit, { publicKey });
      const reply = yield* this.expect(Messages.KexEcdhReply);
      const peer = yield* KeyAgreement.publicKey(KeyAgreement.x25519, reply.publicKey);
      const secret = Wire.mpint(yield* agreement.deriveSharedSecret(pair.privateKey, peer));
      const hash = yield* digest.digest(
        Digest.sha256,
        Wire.concat([
          ...[
            Wire.encodeText(CLIENT_VERSION),
            Wire.encodeText("SSH-2.0-effect_ext"),
            clientInit,
            this.serverInit,
            reply.hostKey,
            publicKey,
            reply.publicKey,
          ].map((field) => Wire.encode(Wire.string, field)),
          secret,
        ]),
      );
      // A real client gives up on a host whose signature is wrong.
      const signature = yield* Signature.Signature;
      const hostKey = Option.getOrThrow(Wire.decode(Messages.KeyBlob, reply.hostKey));
      const signed = Option.getOrThrow(Wire.decode(Messages.KeyBlob, reply.signature));
      const valid = yield* signature.verify(
        yield* Signature.publicKey(Signature.ed25519, hostKey.bytes),
        signed.bytes,
        hash,
      );
      if (!valid) return yield* Effect.die(new Error("the host key's signature is wrong"));
      this.hostKey = reply.hostKey;
      const first = this.sessionId.byteLength === 0;
      if (first) this.sessionId = hash;

      const derive = (letter: string) =>
        digest.digest(
          Digest.sha256,
          Wire.concat([secret, hash, Wire.encodeText(letter), this.sessionId]),
        );
      const out = { iv: yield* derive("A"), key: yield* derive("C"), mac: yield* derive("E") };
      const into = { iv: yield* derive("B"), key: yield* derive("D"), mac: yield* derive("F") };
      const strict = offer.keyExchange.includes("kex-strict-c-v00@openssh.com");
      this.strict = first ? strict : this.strict;

      yield* this.expect(Messages.NewKeys);
      this.opener = yield* Protection.opener(suite(offer.cipherOut, offer.macOut), into, 2 ** 20);
      if (this.strict) this.sequenceIn = 0;
      yield* this.send(Messages.NewKeys, {});
      this.sealer = Option.some(yield* Protection.sealer(suite(offer.cipherIn, offer.macIn), out));
      if (this.strict) this.sequenceOut = 0;
      if (first && offer.keyExchange.includes("ext-info-c")) {
        yield* this.expect(Messages.ExtInfo);
      }
    });
  }
  strict = false;

  /** Connects and agrees on keys. */
  handshake(offer?: KexInit) {
    return Effect.andThen(this.greet, this.exchange(offer));
  }

  get requestAuthentication() {
    return Effect.andThen(
      this.send(Messages.ServiceRequest, { service: "ssh-userauth" }),
      this.expect(Messages.ServiceAccept),
    );
  }

  /** Asks to sign in; the answer is for the caller to read. */
  authenticate(method: string, fields: Uint8Array = new Uint8Array(0), username = "alice") {
    return this.send(Messages.UserAuthRequest, {
      username,
      service: "ssh-connection",
      method,
      fields,
    });
  }

  /** Connects and signs in with `none`. */
  login(offer?: KexInit) {
    return Effect.gen({ self: this }, function* () {
      yield* this.handshake(offer);
      yield* this.requestAuthentication;
      yield* this.authenticate("none");
      yield* this.expect(Messages.UserAuthSuccess);
    });
  }

  /** Opens a session channel, and gives the server's number for it. */
  openChannel(options: { readonly window?: number; readonly maxPacket?: number } = {}) {
    return Effect.gen({ self: this }, function* () {
      yield* this.send(Messages.ChannelOpen, {
        type: "session",
        sender: 7,
        window: options.window ?? 2 ** 21,
        maxPacket: options.maxPacket ?? 2 ** 15,
        fields: new Uint8Array(0),
      });
      const { sender } = yield* this.expect(Messages.ChannelOpenConfirmation);

      return sender;
    });
  }

  request(recipient: number, type: string, fields: Uint8Array = new Uint8Array(0)) {
    return this.send(Messages.ChannelRequest, { recipient, type, wantReply: true, fields });
  }

  /** Makes a channel request, and tells whether the server accepted it. */
  ask(recipient: number, type: string, fields?: Uint8Array) {
    return Effect.gen({ self: this }, function* () {
      yield* this.request(recipient, type, fields);
      const [id] = yield* this.receive;
      if (id === Messages.ChannelSuccess.id) return true;
      if (id === Messages.ChannelFailure.id) return false;
      return yield* Effect.die(new Error(`expected an answer, got message ${id}`));
    });
  }

  exec(recipient: number, command: string) {
    return this.ask(recipient, "exec", Wire.encode(Messages.ExecFields, { command }));
  }

  data(recipient: number, data: string | Uint8Array) {
    return this.send(Messages.ChannelData, {
      recipient,
      data: bytesOf(data),
    });
  }

  /** Reads a session's output to its end, and its exit status. */
  get output() {
    return Effect.gen({ self: this }, function* () {
      const out: Array<Uint8Array> = [];
      const error: Array<Uint8Array> = [];
      let status = Option.none<number>();
      while (true) {
        const payload = yield* this.receive;
        switch (payload[0]) {
          case Messages.ChannelData.id:
            out.push(Option.getOrThrow(Messages.decode(Messages.ChannelData, payload)).data);
            break;
          case Messages.ChannelExtendedData.id:
            error.push(
              Option.getOrThrow(Messages.decode(Messages.ChannelExtendedData, payload)).data,
            );
            break;
          case Messages.ChannelRequest.id: {
            const { fields } = Option.getOrThrow(Messages.decode(Messages.ChannelRequest, payload));
            status = Option.map(
              Wire.decode(Messages.ExitStatusFields, fields),
              (exit) => exit.status,
            );
            break;
          }
          case Messages.ChannelClose.id:
            return {
              out: new TextDecoder().decode(Wire.concat(out)),
              error: new TextDecoder().decode(Wire.concat(error)),
              status: Option.getOrUndefined(status),
            };
        }
      }
    });
  }

  /** Hangs up without a goodbye. */
  get hangUp() {
    return end(this.outgoing);
  }
}

/** Serves one connection, and gives the client at its other end. */
export const connect = Effect.fnUntraced(function* <R>(
  server: SshServer.Server,
  handler: SshServer.Handler<R>,
) {
  const toServer: Bytes = yield* Queue.unbounded<Uint8Array, Socket.SocketError>();
  const toClient: Bytes = yield* Queue.unbounded<Uint8Array, Socket.SocketError>();
  const served = yield* Effect.forkScoped(server.serve(socketOf(toServer, toClient), handler));

  return new Client(toClient, toServer, served);
});
