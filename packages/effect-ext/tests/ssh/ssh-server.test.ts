import { describe, expect, layer } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as KeyAgreement from "effect/crypto/KeyAgreement";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as TestClock from "effect/testing/TestClock";
import * as SshServer from "@thomasfosterau/effect-ext/SshServer";
import * as Messages from "../../src/internal/ssh/messages.ts";
import * as Wire from "../../src/internal/ssh/wire.ts";
import { type Client, connect, defaultOffer } from "./client.ts";

const makeServer = (limits: SshServer.Limits = {}) =>
  Effect.flatMap(Signature.privateKey(Signature.ed25519, new Uint8Array(32).fill(7)), (hostKey) =>
    SshServer.make({ hostKey, limits }),
  );

const start = <R = never>(
  handler: SshServer.Handler<R> = () => Effect.succeed(0),
  limits?: SshServer.Limits,
) => Effect.flatMap(makeServer(limits), (server) => connect(server, handler));

/** What the server's side of a connection failed with. */
const failure = (client: Client) => Effect.flip(Fiber.join(client.served));

const expectProtocolError = Effect.fnUntraced(function* (client: Client, message: string) {
  expect(yield* failure(client)).toMatchObject({ _tag: "ProtocolError", message });
});

const echo: SshServer.Handler = (session) =>
  Effect.as(Stream.runForEach(session.input, session.write), 0);

const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const point = (publicKey: Uint8Array) => Messages.encode(Messages.KexEcdhInit, { publicKey });
const queryFields = (blob: Uint8Array, algorithm = "ssh-ed25519") =>
  Wire.encode(Messages.PublicKeyFields, {
    signed: false,
    algorithm,
    key: blob,
    signature: new Uint8Array(0),
  });

const passwordFields = (password: string) =>
  Wire.encode(Messages.PasswordFields, { change: false, password });

const yes = () => Effect.succeed(true);

const suites = [
  ["aes128-gcm@openssh.com", "hmac-sha2-256"],
  ["aes256-gcm@openssh.com", "hmac-sha2-256"],
  ["aes128-ctr", "hmac-sha2-256"],
  ["aes256-ctr", "hmac-sha2-256"],
  ["aes128-ctr", "hmac-sha2-256-etm@openssh.com"],
  ["aes256-ctr", "hmac-sha2-256-etm@openssh.com"],
] as const;

const offering = (cipher: string, mac: string) => ({
  ...defaultOffer,
  cipherIn: [cipher],
  cipherOut: [cipher],
  macIn: [mac],
  macOut: [mac],
});

layer(Layer.merge(SshServer.layerWebCrypto, SshServer.layerAnonymous))("SshServer", (it) => {
  describe("make", () => {
    it.effect("gives the host key as OpenSSH writes it", () =>
      Effect.gen(function* () {
        const { publicKey } = yield* makeServer();
        // From `ssh-keygen -l` and `ssh-keyscan`, for this seed.
        expect(publicKey.fingerprint).toBe("SHA256:z/fSv0Z0RZS+Lccbc6ZoOWwt/fbj1VFJGSBKQbo4icE");
        expect(publicKey.text).toMatch(/^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI/);
      }),
    );

    it.effect("fails without a usable host key", () =>
      Effect.gen(function* () {
        const signature = yield* Signature.Signature;
        const { privateKey } = yield* signature.generateKeyPair(Signature.ecdsaP256);
        for (const key of [undefined, {}, privateKey]) {
          // @ts-expect-error: what the types refuse, a JavaScript caller can pass
          const error = yield* Effect.flip(SshServer.make({ hostKey: key }));
          expect(error._tag).toBe("InvalidHostKey");
        }
      }),
    );

    it.effect("fails when the key cannot sign", () =>
      Effect.gen(function* () {
        const signature = yield* Signature.Signature;
        const broken = { ...signature, verify: () => Effect.succeed(false) };
        const error = yield* Effect.flip(
          Effect.provideService(makeServer(), Signature.Signature, broken),
        );
        expect(error).toMatchObject({
          _tag: "InvalidHostKey",
          message: "the host key cannot sign",
        });
      }),
    );
  });

  describe("sessions", () => {
    for (const [cipher, mac] of suites) {
      it.effect(`carries a command both ways over ${cipher} with ${mac}`, () =>
        Effect.gen(function* () {
          const client = yield* start((session) => Effect.as(echo(session), 7));
          yield* client.login(offering(cipher, mac));
          const id = yield* client.openChannel();
          expect(yield* client.exec(id, "cat")).toBe(true);
          for (const size of [1, 15, 16, 17, 30_000]) yield* client.data(id, "x".repeat(size));
          yield* client.send(Messages.ChannelEof, { recipient: id });
          const { out, status } = yield* client.output;
          expect(out).toBe("x".repeat(30_049));
          expect(status).toBe(7);
        }),
      );
    }

    it.effect("gives the handler what the client asked for", () =>
      Effect.gen(function* () {
        const seen = yield* Deferred.make<SshServer.Session>();
        const client = yield* start((session) => Effect.as(Deferred.succeed(seen, session), 0));
        yield* client.login();
        const id = yield* client.openChannel();
        const size = { columns: 80, rows: 24, width: 640, height: 480 };
        const modes = new Uint8Array(0);
        expect(
          yield* client.ask(
            id,
            "pty-req",
            Wire.encode(Messages.PtyFields, { type: "xterm", ...size, modes }),
          ),
        ).toBe(true);
        // A resize before the shell starts is where it starts.
        expect(
          yield* client.ask(
            id,
            "window-change",
            Wire.encode(Messages.WindowFields, { ...size, columns: 90 }),
          ),
        ).toBe(true);
        const variable = Wire.encode(Messages.EnvFields, { name: "__proto__", value: "é" });
        expect(yield* client.ask(id, "env", variable)).toBe(true);
        expect(yield* client.ask(id, "shell")).toBe(true);
        const session = yield* Deferred.await(seen);
        expect(session.identity).toStrictEqual({ username: "alice", publicKey: Option.none() });
        expect(session.command).toStrictEqual(Option.none());
        expect(session.terminal).toStrictEqual(
          Option.some({ type: "xterm", size: { ...size, columns: 90 } }),
        );
        expect(HashMap.toEntries(session.environment)).toStrictEqual([["__proto__", "é"]]);
        // Too late: the shell has started.
        yield* client.output;
      }),
    );

    it.effect("streams resizes, and drops a size no terminal has", () =>
      Effect.gen(function* () {
        const client = yield* start((session) =>
          session.resizes.pipe(
            Stream.runForEach((size) => session.write(`${size.columns}x${size.rows};`)),
            Effect.as(0),
          ),
        );
        yield* client.login();
        const id = yield* client.openChannel();
        const size = { columns: 80, rows: 24, width: 0, height: 0 };
        const resize = (columns: number) =>
          client.ask(id, "window-change", Wire.encode(Messages.WindowFields, { ...size, columns }));
        expect(yield* resize(1)).toBe(false); // no terminal yet
        const pty = { type: "xterm", ...size, modes: new Uint8Array(0) };
        const huge = Wire.encode(Messages.PtyFields, { ...pty, rows: 65_536 });
        expect(yield* client.ask(id, "pty-req", huge)).toBe(false);
        const fields = Wire.encode(Messages.PtyFields, pty);
        expect(yield* client.ask(id, "pty-req", fields)).toBe(true);
        expect(yield* client.ask(id, "pty-req", fields)).toBe(false); // it has one
        expect(yield* client.ask(id, "shell")).toBe(true);
        yield* client.request(
          id,
          "window-change",
          Wire.encode(Messages.WindowFields, { ...size, columns: 100 }),
        );
        const answers = [yield* client.receive, yield* client.receive];
        const data = answers.find(([type]) => type === Messages.ChannelData.id);
        expect(
          textOf(Option.getOrThrow(Messages.decode(Messages.ChannelData, data ?? answers[0])).data),
        ).toBe("100x24;");
        expect(yield* resize(70_000)).toBe(false);
      }),
    );

    it.effect("refuses what a session cannot do", () =>
      Effect.gen(function* () {
        const client = yield* start(echo);
        yield* client.login();
        const id = yield* client.openChannel();
        expect(yield* client.ask(id, "subsystem", Wire.encode(Wire.text, "sftp"))).toBe(false);
        expect(yield* client.ask(id, "auth-agent-req@openssh.com")).toBe(false);
        // A command that is not text, rather than one changed on the way.
        const latin1 = Wire.encode(Wire.string, Uint8Array.of(0xe9));
        expect(yield* client.ask(id, "exec", latin1)).toBe(false);
        expect(yield* client.exec(id, "one")).toBe(true);
        expect(yield* client.exec(id, "two")).toBe(false);
        const variable = Wire.encode(Messages.EnvFields, { name: "A", value: "1" });
        expect(yield* client.ask(id, "env", variable)).toBe(false);
      }),
    );

    it.effect("takes a bounded environment", () =>
      Effect.gen(function* () {
        const client = yield* start();
        yield* client.login();
        const set = (id: number, name: string, value: string) =>
          client.ask(id, "env", Wire.encode(Messages.EnvFields, { name, value }));
        const many = yield* client.openChannel();
        for (let index = 0; index < 64; index++)
          expect(yield* set(many, `V${index}`, "")).toBe(true);
        expect(yield* set(many, "V64", "")).toBe(false);
        const long = yield* client.openChannel();
        expect(yield* set(long, "A", "x".repeat(30_000))).toBe(true);
        expect(yield* set(long, "B", "x".repeat(3000))).toBe(false);
      }),
    );

    it.effect("separates standard error, and logs a defect as status 1", () =>
      Effect.gen(function* () {
        const client = yield* start((session) =>
          Effect.andThen(
            Effect.andThen(session.write("out"), session.writeError("err")),
            Effect.die(new Error("boom")),
          ),
        );
        yield* client.login();
        expect(yield* client.exec(yield* client.openChannel(), "x")).toBe(true);
        expect(yield* client.output).toStrictEqual({ out: "out", error: "err", status: 1 });
      }),
    );

    it.effect("runs several sessions at once, up to the limit", () =>
      Effect.gen(function* () {
        const client = yield* start(echo, { sessions: 2 });
        yield* client.login();
        const first = yield* client.openChannel();
        yield* client.openChannel();
        const open = {
          type: "session",
          sender: 9,
          window: 1,
          maxPacket: 1,
          fields: new Uint8Array(0),
        };
        yield* client.send(Messages.ChannelOpen, open);
        expect(yield* client.expect(Messages.ChannelOpenFailure)).toMatchObject({
          recipient: 9,
          reason: 4,
        });
        yield* client.send(Messages.ChannelClose, { recipient: first });
        yield* client.expect(Messages.ChannelClose);
        yield* client.openChannel();
        yield* client.send(Messages.ChannelOpen, { ...open, type: "direct-tcpip" });
        expect(yield* client.expect(Messages.ChannelOpenFailure)).toMatchObject({ reason: 3 });
      }),
    );
  });

  describe("a session's scope", () => {
    const tracked = Effect.fnUntraced(function* (body: SshServer.Handler) {
      const closed = yield* Deferred.make<void>();
      const client = yield* start((session) =>
        Effect.andThen(
          // Writing while the client is gone must not hold the scope open.
          Effect.addFinalizer(() =>
            Effect.andThen(session.write("bye"), Deferred.succeed(closed, undefined)),
          ),
          body(session),
        ),
      );
      yield* client.login();
      const id = yield* client.openChannel({ window: 3 });
      expect(yield* client.exec(id, "x")).toBe(true);

      return { client, closed: Deferred.await(closed), id };
    });

    it.effect("closes before the exit status is sent", () =>
      Effect.gen(function* () {
        const { client, closed } = yield* tracked(() => Effect.succeed(0));
        expect(yield* client.output).toStrictEqual({ out: "bye", error: "", status: 0 });
        yield* closed;
      }),
    );

    it.effect("closes when the client closes the channel", () =>
      Effect.gen(function* () {
        const { client, closed, id } = yield* tracked(() => Effect.never);
        yield* client.send(Messages.ChannelClose, { recipient: id });
        yield* closed;
        expect((yield* client.output).status).toBeUndefined();
        // The connection outlives the session.
        yield* client.openChannel();
      }),
    );

    for (const body of ["never", "write"] as const) {
      it.effect(`closes when the client hangs up on a handler stuck on ${body}`, () =>
        Effect.gen(function* () {
          const { client, closed } = yield* tracked((session) =>
            body === "never" ? Effect.never : Effect.as(session.write("x".repeat(100)), 0),
          );
          yield* client.hangUp;
          yield* closed;
          expect((yield* failure(client))._tag).toBe("ClientDisconnected");
        }),
      );
    }

    it.effect("closes when the server stops, and the client is told", () =>
      Effect.gen(function* () {
        const { client, closed } = yield* tracked(() => Effect.never);
        yield* Fiber.interrupt(client.served);
        yield* closed;
        expect((yield* client.expect(Messages.Disconnect)).reason).toBe(11);
      }),
    );
  });

  describe("disconnecting", () => {
    it.effect("succeeds when no session is running", () =>
      Effect.gen(function* () {
        const client = yield* start();
        yield* client.login();
        yield* client.exec(yield* client.openChannel(), "x");
        yield* client.output;
        yield* client.send(Messages.Disconnect, {
          reason: 11,
          description: new Uint8Array(0),
          language: new Uint8Array(0),
        });
        yield* Fiber.join(client.served);
      }),
    );

    it.effect("fails before the client has signed in", () =>
      Effect.gen(function* () {
        const client = yield* start();
        yield* client.handshake();
        yield* client.hangUp;
        expect((yield* failure(client))._tag).toBe("ClientDisconnected");
      }),
    );
  });

  describe("flow control", () => {
    it.effect("sends no more than the client's window", () =>
      Effect.gen(function* () {
        const client = yield* start((session) => Effect.as(session.write("abcdefgh"), 0));
        yield* client.login();
        const id = yield* client.openChannel({ window: 3, maxPacket: 2 });
        yield* client.exec(id, "x");
        const next = Effect.map(client.expect(Messages.ChannelData), ({ data }) => textOf(data));
        expect(yield* next).toBe("ab");
        expect(yield* next).toBe("c");
        // Nothing else comes until the client makes room.
        expect(yield* client.ask(id, "nothing")).toBe(false);
        yield* client.send(Messages.ChannelWindowAdjust, { recipient: id, bytes: 100 });
        expect((yield* client.output).out).toBe("defgh");
      }),
    );

    it.effect("keeps the writes of several fibers whole", () =>
      Effect.gen(function* () {
        const client = yield* start((session) =>
          Effect.as(
            Effect.forEach(["a", "b", "c"], (letter) => session.write(letter.repeat(50)), {
              concurrency: "unbounded",
            }),
            0,
          ),
        );
        yield* client.login();
        yield* client.exec(yield* client.openChannel({ maxPacket: 7 }), "x");
        expect((yield* client.output).out).toMatch(/^(?:a{50}|b{50}|c{50}){3}$/);
      }),
    );

    it.effect("makes room again only once input is read", () =>
      Effect.gen(function* () {
        const go = yield* Deferred.make<void>();
        const client = yield* start((session) => Effect.andThen(Deferred.await(go), echo(session)));
        yield* client.login();
        const id = yield* client.openChannel();
        yield* client.exec(id, "x");
        const block = new Uint8Array(2 ** 15);
        for (let index = 0; index < 8; index++) yield* client.data(id, block);
        expect(yield* client.ask(id, "nothing")).toBe(false);
        yield* Deferred.succeed(go, undefined);
        expect(yield* client.expect(Messages.ChannelWindowAdjust)).toStrictEqual({
          recipient: 7,
          bytes: 2 ** 18,
        });
      }),
    );

    it.effect("refuses input beyond the window", () =>
      Effect.gen(function* () {
        const client = yield* start(() => Effect.never);
        yield* client.login();
        const id = yield* client.openChannel();
        yield* client.exec(id, "x");
        const block = new Uint8Array(2 ** 15);
        for (let index = 0; index < 8; index++) yield* client.data(id, block);
        yield* client.data(id, "x");
        yield* expectProtocolError(client, "channel data beyond its window or its end");
      }),
    );

    it.effect("discards extended data, and makes room for more", () =>
      Effect.gen(function* () {
        const client = yield* start(() => Effect.never);
        yield* client.login();
        const id = yield* client.openChannel();
        const data = new Uint8Array(2 ** 15);
        for (let index = 0; index < 4; index++) {
          yield* client.send(Messages.ChannelExtendedData, { recipient: id, type: 1, data });
        }
        expect((yield* client.expect(Messages.ChannelWindowAdjust)).bytes).toBe(2 ** 17);
      }),
    );

    it.effect("refuses a window larger than the protocol allows", () =>
      Effect.gen(function* () {
        const client = yield* start();
        yield* client.login();
        const id = yield* client.openChannel({ window: 2 ** 32 - 1 });
        yield* client.send(Messages.ChannelWindowAdjust, { recipient: id, bytes: 1 });
        yield* expectProtocolError(client, "a channel window too large");
      }),
    );

    it.effect("refuses a channel that takes no data", () =>
      Effect.gen(function* () {
        const client = yield* start();
        yield* client.login();
        yield* client.send(Messages.ChannelOpen, {
          type: "session",
          sender: 0,
          window: 1,
          maxPacket: 0,
          fields: new Uint8Array(0),
        });
        yield* expectProtocolError(client, "a channel that takes no data");
      }),
    );
  });

  describe("changing keys", () => {
    for (const keyExchange of [defaultOffer.keyExchange, ["curve25519-sha256@libssh.org"]]) {
      const offer = { ...defaultOffer, keyExchange };

      it.effect(`answers the client's request (${keyExchange.join(", ")})`, () =>
        Effect.gen(function* () {
          const client = yield* start(echo);
          yield* client.login(offer);
          const id = yield* client.openChannel();
          yield* client.exec(id, "cat");
          for (let index = 0; index < 2; index++) {
            yield* client.sendPayload(Messages.encode(Messages.KexInit, offer));
            client.serverInit = yield* client.receive;
            yield* client.finishExchange(Messages.encode(Messages.KexInit, offer), offer);
            yield* client.data(id, "x");
            expect(textOf((yield* client.expect(Messages.ChannelData)).data)).toBe("x");
          }
        }),
      );
    }

    it.effect("asks for it once enough has been sent, and holds everything else back", () =>
      Effect.gen(function* () {
        const client = yield* start(echo, { rekeyAfter: 20_000 });
        yield* client.login();
        const id = yield* client.openChannel();
        yield* client.exec(id, "cat");
        yield* client.data(id, "x".repeat(19_000));
        // The echo crosses the limit.
        yield* client.expect(Messages.ChannelData);
        client.serverInit = yield* client.receive;
        expect(client.serverInit[0]).toBe(Messages.KexInit.id);
        // The client may not have seen the request yet: what it sends still counts.
        yield* client.data(id, "late");
        yield* client.request(id, "nothing");
        yield* client.exchange();
        const answers = [yield* client.receive, yield* client.receive].map(([type]) => type);
        expect(HashSet.fromIterable(answers)).toStrictEqual(
          HashSet.fromIterable([Messages.ChannelFailure.id, Messages.ChannelData.id]),
        );
      }),
    );

    it.effect("asks once when the client asks at the same moment", () =>
      Effect.gen(function* () {
        const random = yield* SecureRandom.SecureRandom;
        const ready = Latch.makeUnsafe(true);
        // Only a `KEXINIT`'s cookie is 16 bytes: hold the server while it makes one.
        const slow: typeof random = {
          ...random,
          randomBytes: (size) =>
            size === 16
              ? Effect.andThen(ready.await, random.randomBytes(size))
              : random.randomBytes(size),
        };
        const server = yield* Effect.provideService(
          makeServer({ rekeyAfter: 20_000 }),
          SecureRandom.SecureRandom,
          slow,
        );
        const go = yield* Deferred.make<void>();
        const client = yield* connect(server, (session) =>
          Effect.andThen(
            Deferred.await(go),
            Effect.andThen(session.write("x".repeat(20_000)), echo(session)),
          ),
        );
        yield* client.login();
        const id = yield* client.openChannel();
        yield* client.exec(id, "cat");
        ready.closeUnsafe();
        yield* Deferred.succeed(go, undefined);
        yield* client.expect(Messages.ChannelData);
        const clientInit = Messages.encode(Messages.KexInit, defaultOffer);
        yield* client.sendPayload(clientInit);
        // Decrypting it takes real time.
        yield* TestClock.withLive(Effect.sleep("50 millis"));
        ready.openUnsafe();
        client.serverInit = yield* client.receive;
        yield* client.finishExchange(clientInit);
        yield* client.data(id, "after");
        expect(textOf((yield* client.expect(Messages.ChannelData)).data)).toBe("after");
      }),
    );

    it.effect("answers a key exchange in one write", () =>
      Effect.gen(function* () {
        const client = yield* start();
        yield* client.greet;
        yield* client.send(Messages.KexInit, defaultOffer);
        const agreement = yield* KeyAgreement.KeyAgreement;
        const pair = yield* agreement.generateKeyPair(KeyAgreement.x25519);
        yield* client.sendPayload(point(yield* KeyAgreement.toBytes(pair.publicKey)));
        // In two, Nagle's algorithm holds the second back for the client's delayed ACK.
        const written = yield* Queue.take(client.incoming);
        const reply = new DataView(written.buffer, written.byteOffset).getUint32(0) + 4;
        expect(written.length).toBeGreaterThan(reply);
      }),
    );

    it.effect("fails a client that keeps asking without answering", () =>
      Effect.gen(function* () {
        const client = yield* start(echo, { rekeyAfter: 2000 });
        yield* client.login();
        const id = yield* client.openChannel();
        for (let index = 0; index < 1200; index++) yield* client.request(id, "nothing");
        expect(yield* failure(client)).toMatchObject({
          _tag: "LimitReached",
          limit: "pendingReplies",
        });
      }),
    );

    it.effect("fails a client that does not finish in time", () =>
      Effect.gen(function* () {
        const client = yield* start(echo, { rekeyAfter: 2000, handshakeTime: "1 minute" });
        yield* client.login();
        const id = yield* client.openChannel();
        yield* client.exec(id, "cat");
        yield* client.data(id, "x".repeat(3000));
        yield* client.data(id, "x");
        while ((yield* client.receive)[0] !== Messages.KexInit.id);
        yield* TestClock.adjust("59 seconds");
        yield* client.data(id, "x");
        yield* TestClock.adjust("1 seconds");
        expect(yield* failure(client)).toMatchObject({
          _tag: "LimitReached",
          limit: "handshakeTime",
        });
      }),
    );
  });

  describe("limits", () => {
    const limited = Effect.fnUntraced(function* (client: Client, limit: string) {
      expect(yield* failure(client)).toMatchObject({ _tag: "LimitReached", limit });
    });

    it.effect("ends a handshake that takes too long", () =>
      Effect.gen(function* () {
        const client = yield* start();
        yield* client.handshake();
        yield* TestClock.adjust("2 minutes");
        yield* limited(client, "handshakeTime");
      }),
    );

    it.effect("ends an idle connection, and not a busy one", () =>
      Effect.gen(function* () {
        const client = yield* start(echo, { idleTime: "10 minutes" });
        yield* client.login();
        const id = yield* client.openChannel();
        yield* client.exec(id, "cat");
        for (let index = 0; index < 3; index++) {
          yield* TestClock.adjust("9 minutes");
          yield* client.data(id, "x");
          yield* client.expect(Messages.ChannelData);
        }
        // Keeping the connection alive is not using it.
        yield* TestClock.adjust("5 minutes");
        const ping = { name: new Uint8Array(0), wantReply: true, fields: new Uint8Array(0) };
        yield* client.send(Messages.GlobalRequest, ping);
        yield* client.expect(Messages.RequestFailure);
        yield* TestClock.adjust("5 minutes");
        yield* limited(client, "idleTime");
        expect((yield* client.expect(Messages.Disconnect)).reason).toBe(11);
      }),
    );

    it.effect("ends a connection that has lasted long enough", () =>
      Effect.gen(function* () {
        const client = yield* start(echo, { idleTime: "2 hours", connectionTime: "1 hour" });
        yield* client.login();
        yield* TestClock.adjust("1 hour");
        yield* limited(client, "connectionTime");
      }),
    );

    it.effect("can be lifted", () =>
      Effect.gen(function* () {
        const forever = Duration.infinity;
        const client = yield* start(echo, {
          handshakeTime: forever,
          idleTime: forever,
          connectionTime: forever,
          rekeyAfter: 1,
        });
        yield* client.handshake();
        yield* TestClock.adjust("400 days");
        yield* client.requestAuthentication;
        // The server asks for new keys, which has no time limit either.
        client.serverInit = yield* client.receive;
        yield* TestClock.adjust("400 days");
        yield* client.exchange();
      }),
    );

    it.effect("reads no packet longer than it must", () =>
      Effect.gen(function* () {
        const client = yield* start(echo, { packetSize: 1 });
        yield* client.login();
        yield* client.sendPayload(Uint8Array.of(Messages.IGNORE, ...new Uint8Array(32_000)));
        yield* client.openChannel();
        yield* client.sendPayload(Uint8Array.of(Messages.IGNORE, ...new Uint8Array(36_000)));
        yield* limited(client, "packetSize");
      }),
    );
  });

  describe("algorithms", () => {
    for (const [index, [kind, change]] of (
      [
        ["key exchange", { keyExchange: ["diffie-hellman-group14-sha256"] }],
        ["host key", { hostKey: ["ssh-rsa"] }],
        ["cipher", { cipherIn: ["3des-cbc"] }],
        ["cipher", { cipherOut: ["chacha20-poly1305@openssh.com"] }],
        ["MAC", { cipherIn: ["aes128-ctr"], macIn: ["hmac-sha1"] }],
        ["compression", { compressionIn: ["zlib"] }],
        ["compression", { compressionOut: ["zlib"] }],
      ] as const
    ).entries()) {
      it.effect(`fails with no common ${kind} in case ${index + 1}`, () =>
        Effect.gen(function* () {
          const client = yield* start();
          yield* client.greet;
          yield* client.send(Messages.KexInit, { ...defaultOffer, ...change });
          expect(yield* failure(client)).toMatchObject({ _tag: "NoCommonAlgorithm", kind });
          expect((yield* client.expect(Messages.Disconnect)).reason).toBe(3);
        }),
      );
    }

    it.effect("skips a key exchange message sent for a wrong guess", () =>
      Effect.gen(function* () {
        const client = yield* start(echo);
        yield* client.greet;
        const offer = {
          ...defaultOffer,
          keyExchange: ["ecdh-sha2-nistp256", ...defaultOffer.keyExchange],
          guessFollows: true,
        };
        const init = Messages.encode(Messages.KexInit, offer);
        yield* client.sendPayload(init);
        yield* client.send(Messages.KexEcdhInit, { publicKey: new Uint8Array(65) });
        yield* client.finishExchange(init, offer);
        yield* client.requestAuthentication;
      }),
    );
  });

  describe("a client that breaks the protocol", () => {
    for (const [name, line, message] of [
      ["is not SSH", "GET / HTTP/1.1\r\n", "the client did not identify itself as SSH 2.0"],
      ["is SSH 1", "SSH-1.5-old\n", "the client did not identify itself as SSH 2.0"],
      [
        "never ends its first line",
        "x".repeat(300),
        "the client's identification string is too long",
      ],
    ] as const) {
      it.effect(`is refused when it ${name}`, () =>
        Effect.gen(function* () {
          const client = yield* start();
          yield* client.raw(Wire.encodeText(line));
          yield* expectProtocolError(client, message);
        }),
      );
    }

    for (const [name, packet, message] of [
      ["length", [0, 0, 0, 13, 4, 0], "invalid packet length"],
      ["zero length", [0, 0, 0, 0, 0, 0, 0, 0], "invalid packet length"],
      ["padding", [0, 0, 0, 12, 1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "invalid packet padding"],
      [
        "nothing but padding",
        [0, 0, 0, 12, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        "invalid packet padding",
      ],
    ] as const) {
      it.effect(`is refused for a packet with a bad ${name}`, () =>
        Effect.gen(function* () {
          const client = yield* start();
          yield* client.greet;
          yield* client.raw(Uint8Array.from(packet));
          yield* expectProtocolError(client, message);
        }),
      );
    }

    for (const [cipher, mac] of suites) {
      it.effect(`is refused for an altered packet over ${cipher} with ${mac}`, () =>
        Effect.gen(function* () {
          const client = yield* start();
          yield* client.handshake(offering(cipher, mac));
          const packet = yield* client.seal(
            Messages.encode(Messages.ServiceRequest, { service: "ssh-userauth" }),
          );
          packet[20] = (packet[20] ?? 0) ^ 1;
          yield* client.raw(packet);
          expect((yield* failure(client))._tag).toBe("InvalidTag");
          expect((yield* client.expect(Messages.Disconnect)).reason).toBe(5);
        }),
      );
    }

    it.effect("is refused for slipping a message into a strict key exchange", () =>
      Effect.gen(function* () {
        const ignore = Uint8Array.of(Messages.IGNORE, 0, 0, 0, 0);
        const before = yield* start();
        yield* before.greet;
        yield* before.sendPayload(ignore);
        yield* before.send(Messages.KexInit, defaultOffer);
        yield* expectProtocolError(before, "a message before the first key exchange");
        const during = yield* start();
        yield* during.greet;
        yield* during.send(Messages.KexInit, defaultOffer);
        yield* during.sendPayload(ignore);
        yield* expectProtocolError(during, "a message during the first key exchange");
        // Without strict key exchange the RFC allows it.
        const lax = yield* start();
        yield* lax.greet;
        yield* lax.sendPayload(ignore);
        yield* lax.exchange({ ...defaultOffer, keyExchange: ["curve25519-sha256"] });
        yield* lax.requestAuthentication;
      }),
    );

    const init = Messages.encode(Messages.KexInit, defaultOffer);
    for (const [name, payloads, message] of [
      ["keys before they are agreed", [Uint8Array.of(21)], "new keys out of turn"],
      [
        "a key exchange message first",
        [point(new Uint8Array(32))],
        "a key exchange message out of turn",
      ],
      ["two offers", [init, init], "a second key exchange before the first finished"],
      ["a request before keys", [init, Uint8Array.of(5)], "message 5 during a key exchange"],
      ["a short public key", [init, point(new Uint8Array(31))], "invalid key exchange public key"],
      [
        "a public key of low order",
        [init, point(new Uint8Array(32))],
        "invalid key exchange public key",
      ],
      ["a cut off offer", [init.subarray(0, 100)], "malformed message 20"],
    ] as const) {
      it.effect(`is refused for ${name}`, () =>
        Effect.gen(function* () {
          const client = yield* start();
          yield* client.greet;
          for (const payload of payloads) yield* client.sendPayload(payload);
          yield* expectProtocolError(client, message);
        }),
      );
    }

    it.effect("is refused for using a channel it has not opened, or has closed", () =>
      Effect.gen(function* () {
        const never = yield* start();
        yield* never.login();
        yield* never.data(3, "x");
        yield* expectProtocolError(never, "a message for a channel that is not open");
        const gone = yield* start(() => Effect.never);
        yield* gone.login();
        const id = yield* gone.openChannel();
        yield* gone.send(Messages.ChannelClose, { recipient: id });
        yield* gone.send(Messages.ChannelClose, { recipient: id });
        yield* expectProtocolError(gone, "a message for a channel that is not open");
      }),
    );

    it.effect("is told when a message means nothing to the server", () =>
      Effect.gen(function* () {
        const client = yield* start();
        yield* client.handshake();
        yield* client.sendPayload(Uint8Array.of(40));
        expect(yield* client.expect(Messages.Unimplemented)).toStrictEqual({ sequence: 0 });
        yield* client.requestAuthentication;
        yield* client.authenticate("none");
        yield* client.expect(Messages.UserAuthSuccess);
        // Ignored, so the answer to the next message is the next answer.
        yield* client.authenticate("none");
        yield* client.sendPayload(Uint8Array.of(200));
        expect(yield* client.expect(Messages.Unimplemented)).toStrictEqual({ sequence: 4 });
      }),
    );
  });
});

describe("authentication", () => {
  const makeKey = Effect.fnUntraced(function* () {
    const service = yield* Signature.Signature;
    const pair = yield* service.generateKeyPair(Signature.ed25519);
    const bytes = yield* Signature.toBytes(pair.publicKey);

    return {
      privateKey: pair.privateKey,
      blob: Wire.encode(Messages.KeyBlob, { algorithm: "ssh-ed25519", bytes }),
    };
  });

  /** A `publickey` request signed for `username` and `sessionId`. */
  const signedFields = Effect.fnUntraced(function* (
    pair: Effect.Success<ReturnType<typeof makeKey>>,
    sessionId: Uint8Array,
    username = "alice",
    algorithm = "ssh-ed25519",
  ) {
    const service = yield* Signature.Signature;
    const unsigned = Wire.concat([
      Wire.encode(Wire.boolean, true),
      Wire.encode(Wire.text, "ssh-ed25519"),
      Wire.encode(Wire.string, pair.blob),
    ]);
    const data = Wire.concat([
      Wire.encode(Wire.string, sessionId),
      Uint8Array.of(Messages.UserAuthRequest.id),
      Wire.encode(Wire.text, username),
      Wire.encode(Wire.text, "ssh-connection"),
      Wire.encode(Wire.text, "publickey"),
      unsigned,
    ]);
    const bytes = yield* service.sign(pair.privateKey, data);

    return Wire.concat([
      unsigned,
      Wire.encode(Wire.string, Wire.encode(Messages.KeyBlob, { algorithm, bytes })),
    ]);
  });

  const begin = Effect.fnUntraced(function* (
    checks: SshServer.Authenticator["Service"],
    limits?: SshServer.Limits,
  ) {
    const identity = yield* Deferred.make<SshServer.Identity>();
    const client = yield* start(
      (session) => Effect.as(Deferred.succeed(identity, session.identity), 0),
      limits,
    ).pipe(Effect.provideService(SshServer.Authenticator, checks));
    yield* client.handshake();
    yield* client.requestAuthentication;

    const identified = Effect.gen(function* () {
      yield* client.expect(Messages.UserAuthSuccess);
      yield* client.exec(yield* client.openChannel(), "x");
      return yield* Deferred.await(identity);
    });
    return { client, identified };
  });

  layer(SshServer.layerWebCrypto)((it) => {
    it.effect("offers only the methods there are checks for", () =>
      Effect.gen(function* () {
        for (const [checks, methods] of [
          [{}, []],
          [{ password: yes }, ["password"]],
          [{ publicKey: yes, password: yes }, ["publickey", "password"]],
        ] as const) {
          const { client } = yield* begin(checks);
          yield* client.authenticate("none");
          expect(yield* client.expect(Messages.UserAuthFailure)).toStrictEqual({
            methods,
            partial: false,
          });
          yield* client.authenticate("hostbased");
          yield* client.expect(Messages.UserAuthFailure);
        }
      }),
    );

    it.effect("checks passwords", () =>
      Effect.gen(function* () {
        const { client, identified } = yield* begin({
          password: (username, password) =>
            Effect.succeed(username === "alice" && Redacted.value(password) === "sesame"),
        });
        const change = Wire.concat([
          Wire.encode(Messages.PasswordFields, { change: true, password: "sesame" }),
          Wire.encode(Wire.text, "new"),
        ]);
        for (const fields of [passwordFields("guess"), change, new Uint8Array(3)]) {
          yield* client.authenticate("password", fields);
          yield* client.expect(Messages.UserAuthFailure);
        }
        yield* client.authenticate("password", passwordFields("sesame"));
        expect(yield* identified).toStrictEqual({ username: "alice", publicKey: Option.none() });
      }),
    );

    it.effect("checks keys, and that the client holds them", () =>
      Effect.gen(function* () {
        const pair = yield* makeKey();
        const other = yield* makeKey();
        const asked: Array<string> = [];
        const { client, identified } = yield* begin(
          {
            publicKey: (username, key) =>
              Effect.sync(() => {
                asked.push(key.text);
                return (
                  username === "alice" && key.text.endsWith(btoa(String.fromCharCode(...pair.blob)))
                );
              }),
          },
          { authenticationAttempts: 20 },
        );
        const refused = [
          queryFields(other.blob),
          queryFields(pair.blob, "ssh-rsa"),
          queryFields(pair.blob.subarray(1)),
          yield* signedFields(other, client.sessionId),
        ];
        for (const fields of refused) {
          yield* client.authenticate("publickey", fields);
          yield* client.expect(Messages.UserAuthFailure);
        }
        yield* client.authenticate("publickey", queryFields(pair.blob));
        expect((yield* client.expect(Messages.UserAuthPkOk)).key).toStrictEqual(
          new Uint8Array(pair.blob),
        );
        expect(asked).toHaveLength(3);
        // None of these proves the client holds the key, so the check never sees them.
        const unproved = [
          yield* signedFields(pair, new Uint8Array(32)),
          yield* signedFields(pair, client.sessionId, "root"),
          yield* signedFields(pair, client.sessionId, "alice", "ssh-rsa"),
          Wire.encode(Messages.PublicKeyFields, {
            signed: true,
            algorithm: "ssh-ed25519",
            key: pair.blob,
            signature: new Uint8Array(0),
          }),
        ];
        for (const fields of unproved) {
          yield* client.authenticate("publickey", fields);
          yield* client.expect(Messages.UserAuthFailure);
        }
        expect(asked).toHaveLength(3);
        yield* client.authenticate("publickey", yield* signedFields(pair, client.sessionId));
        const { publicKey, username } = yield* identified;
        expect(username).toBe("alice");
        expect(Option.getOrThrow(publicKey).fingerprint).toMatch(/^SHA256:[\w+/]{43}$/);
      }),
    );

    it.effect("gives up on a client after enough failures", () =>
      Effect.gen(function* () {
        const { client } = yield* begin(
          { password: () => Effect.succeed(false) },
          { authenticationAttempts: 2 },
        );
        // Asking which methods there are is free, once.
        yield* client.authenticate("none");
        yield* client.expect(Messages.UserAuthFailure);
        yield* client.authenticate("password", passwordFields("a"));
        yield* client.expect(Messages.UserAuthFailure);
        yield* client.authenticate("none");
        expect(yield* failure(client)).toMatchObject({
          _tag: "LimitReached",
          limit: "authenticationAttempts",
        });
        expect((yield* client.expect(Messages.Disconnect)).reason).toBe(14);
      }),
    );

    it.effect("serves nothing to a client that has not signed in", () =>
      Effect.gen(function* () {
        const { client } = yield* begin({ none: () => Effect.succeed(true) });
        yield* client.send(Messages.ChannelOpen, {
          type: "session",
          sender: 0,
          window: 1,
          maxPacket: 1,
          fields: new Uint8Array(0),
        });
        yield* expectProtocolError(client, "message 90 before signing in");
      }),
    );

    for (const [name, payload, message] of [
      [
        "another service",
        Messages.encode(Messages.ServiceRequest, { service: "ssh-connection" }),
        "unknown service requested",
      ],
      [
        "authentication it did not ask for",
        Messages.encode(Messages.UserAuthRequest, {
          username: "alice",
          service: "ssh-connection",
          method: "none",
          fields: new Uint8Array(0),
        }),
        "message 50 before signing in",
      ],
    ] as const) {
      it.effect(`refuses ${name}`, () =>
        Effect.gen(function* () {
          const client = yield* start().pipe(
            Effect.provideService(SshServer.Authenticator, { none: () => Effect.succeed(true) }),
          );
          yield* client.handshake();
          yield* client.sendPayload(payload);
          yield* expectProtocolError(client, message);
        }),
      );
    }

    it.effect("refuses a malformed request, or one for another service", () =>
      Effect.gen(function* () {
        const checks = { publicKey: () => Effect.succeed(true), none: () => Effect.succeed(true) };
        const { client } = yield* begin(checks);
        yield* client.send(Messages.UserAuthRequest, {
          username: "alice",
          service: "other",
          method: "none",
          fields: new Uint8Array(0),
        });
        yield* client.expect(Messages.UserAuthFailure);
        yield* client.authenticate("publickey", Uint8Array.of(1));
        yield* expectProtocolError(client, "malformed public key request");
      }),
    );
  });
});
