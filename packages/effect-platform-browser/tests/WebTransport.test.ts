/** `WebTransport` against `TestWebTransport`: each promise of a session, from both ends. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { TestWebTransport } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { WebTransport } from "@thomasfosterau/effect-platform-worker-shared";

const LIVE = "https://example.com/live";

/** A session's two ends. */
const both = Effect.all(
  {
    client: WebTransport.connect(LIVE),
    server: Effect.flatMap(TestWebTransport.Control, ({ accept }) => accept),
  },
  { concurrency: 1 },
);

const text = (value: string) => Stream.encodeText(Stream.make(value));

const read = (stream: Stream.Stream<Uint8Array, WebTransport.TransportError>) =>
  Stream.mkString(Stream.decodeText(stream));

const next = <A, E>(stream: Stream.Stream<A, E>) =>
  Effect.flatMap(Stream.runHead(stream), (head) => Effect.fromOption(head));

describe("WebTransport", () => {
  it.effect("answers on the stream the client opened", () =>
    Effect.gen(function* () {
      const { client, server } = yield* both;
      expect(server.url).toBe(LIVE);
      const asked = yield* client.openBidirectional;
      yield* Stream.run(text("why?"), asked.writable);
      const received = yield* next(server.incomingBidirectional);
      expect(yield* read(received.readable)).toBe("why?");
      yield* Stream.run(text("because"), received.writable);
      expect(yield* read(asked.readable)).toBe("because");
    }).pipe(Effect.scoped, Effect.provide(TestWebTransport.layer())),
  );

  it.effect("carries one-way streams and datagrams in either direction", () =>
    Effect.gen(function* () {
      const { client, server } = yield* both;
      yield* Stream.run(text("news"), yield* server.openUnidirectional);
      expect(yield* read(yield* next(client.incomingUnidirectional))).toBe("news");
      yield* client.datagrams.send(new Uint8Array([1]));
      yield* client.datagrams.send(new Uint8Array([2]));
      // Reading one leaves the rest for the next reader.
      expect(yield* next(server.datagrams.incoming)).toEqual(new Uint8Array([1]));
      expect(yield* next(server.datagrams.incoming)).toEqual(new Uint8Array([2]));
    }).pipe(Effect.scoped, Effect.provide(TestWebTransport.layer())),
  );

  it.effect("resets a stream left unfinished when its scope closes", () =>
    Effect.gen(function* () {
      const { client, server } = yield* both;
      yield* Effect.scoped(client.openUnidirectional);
      const received = yield* next(server.incomingUnidirectional);
      expect((yield* Effect.flip(read(received))).reason).toBe("Failed");
      expect(yield* Effect.exit(client.datagrams.send(new Uint8Array([1])))).toMatchObject({
        _tag: "Success",
      });
    }).pipe(Effect.scoped, Effect.provide(TestWebTransport.layer())),
  );

  it.effect("ends what comes from the server when the session ends, saying why", () =>
    Effect.gen(function* () {
      const { client, server } = yield* both;
      const streams = yield* Effect.forkChild(Stream.runCollect(client.incomingUnidirectional), {
        startImmediately: true,
      });
      yield* server.close(7, "bye");
      expect(yield* Fiber.join(streams)).toEqual([]);
      expect(yield* client.closed).toEqual({ code: 7, reason: "bye" });
      expect((yield* Effect.flip(client.datagrams.send(new Uint8Array(1)))).reason).toBe("Closed");
    }).pipe(Effect.scoped, Effect.provide(TestWebTransport.layer())),
  );

  it.effect("fails what comes from the server when the session is lost", () =>
    Effect.gen(function* () {
      const { client } = yield* both;
      const control = yield* TestWebTransport.Control;
      yield* control.drop;
      const incoming = yield* Effect.flip(Stream.runDrain(client.datagrams.incoming));
      const closed = yield* Effect.flip(client.closed);
      expect([incoming.reason, closed.reason]).toEqual(["Closed", "Closed"]);
    }).pipe(Effect.scoped, Effect.provide(TestWebTransport.layer())),
  );

  it.effect("closes the session with its scope", () =>
    Effect.gen(function* () {
      const control = yield* TestWebTransport.Control;
      yield* Effect.scoped(WebTransport.connect(LIVE));
      const server = yield* control.accept;
      expect(yield* server.closed).toEqual({ code: 0, reason: "" });
    }).pipe(Effect.scoped, Effect.provide(TestWebTransport.layer())),
  );

  it.effect("fails Network when refused, and Unsupported without the API", () =>
    Effect.gen(function* () {
      const control = yield* TestWebTransport.Control;
      yield* control.refuseNext;
      expect((yield* Effect.flip(WebTransport.connect(LIVE))).reason).toBe("Network");
      const { client } = yield* TestWebTransport.make({ supported: false });
      const error = yield* Effect.flip(client.connect(LIVE));
      expect([client.supported, error.message]).toEqual([false, "web transport: Unsupported"]);
    }).pipe(Effect.scoped, Effect.provide(TestWebTransport.layer())),
  );
});
