/** What `WebTransport` makes of the platform's errors, and of each spelling of its datagrams. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { WebTransport } from "@thomasfosterau/effect-platform-worker-shared";

const never = new Promise<never>(() => {});

/** A session that is ready, and never does anything more. */
class Transport implements WebTransport.WebTransportLike {
  readonly ready = Promise.resolve();
  readonly closed = never;
  readonly datagrams: WebTransport.DatagramsLike = { readable: new ReadableStream() };
  readonly incomingBidirectionalStreams = new ReadableStream();
  readonly incomingUnidirectionalStreams = new ReadableStream();
  createBidirectionalStream = async (): Promise<WebTransport.DuplexLike> => new TransformStream();
  createUnidirectionalStream = async () => new WritableStream();
  close = () => {};
}

/** That session, with `overrides`. */
const transport = (overrides: Partial<WebTransport.WebTransportLike> = {}) =>
  Object.assign(new Transport(), overrides);

const streamError = (source: string, streamErrorCode?: number) =>
  Object.assign(new DOMException("failed", "WebTransportError"), { source, streamErrorCode });

/** What opening a stream fails with when the platform rejects with `cause`. */
const opening = (cause: Error) =>
  Effect.gen(function* () {
    const session = yield* WebTransport.session(
      transport({ createBidirectionalStream: () => Promise.reject(cause) }),
    );
    const { reason, code } = yield* Effect.flip(session.openBidirectional);

    return [reason, code];
  }).pipe(Effect.scoped);

/** What a constructor that throws `cause` makes `connect` fail with. */
const constructing = (cause: Error) => {
  class Refusing extends Transport {
    constructor() {
      super();
      throw cause;
    }
  }
  const client = WebTransport.make(Refusing);
  return Effect.map(
    Effect.flip(Effect.scoped(client.connect("https://example.com"))),
    ({ reason }) => reason,
  );
};

describe("WebTransport", () => {
  it.effect("tells a stream the server gave up on from a session that is over", () =>
    Effect.gen(function* () {
      expect(yield* opening(streamError("stream", 5))).toEqual(["StreamReset", Option.some(5)]);
      expect(yield* opening(streamError("session"))).toEqual(["Closed", Option.none()]);
      expect(yield* opening(new DOMException("over", "InvalidStateError"))).toEqual([
        "Closed",
        Option.none(),
      ]);
      expect(yield* opening(new TypeError("odd"))).toEqual(["Failed", Option.none()]);
    }),
  );

  it.effect("tells a bad URL from other bad options", () =>
    Effect.gen(function* () {
      expect(yield* constructing(new DOMException("bad", "SyntaxError"))).toBe("InvalidUrl");
      expect(yield* constructing(new TypeError("bad"))).toBe("Failed");
    }),
  );

  it.effect("sends datagrams through createWritable where there is one", () =>
    Effect.gen(function* () {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const session = yield* WebTransport.session(
        transport({ datagrams: { readable, createWritable: () => writable } }),
      );
      const [, received] = yield* Effect.all(
        [session.datagrams.send(new Uint8Array([1])), Stream.runHead(session.datagrams.incoming)],
        { concurrency: 2 },
      );
      expect(received).toEqual(Option.some(new Uint8Array([1])));
    }).pipe(Effect.scoped),
  );

  it.effect("fails to send a datagram where there is no way to", () =>
    Effect.gen(function* () {
      const session = yield* WebTransport.session(transport());
      const error = yield* Effect.flip(session.datagrams.send(new Uint8Array(1)));
      expect(error.reason).toBe("Unsupported");
    }).pipe(Effect.scoped),
  );

  it.effect("speaks over what it opens, and closes the session with its scope", () =>
    Effect.gen(function* () {
      const echo = new TransformStream<Uint8Array, Uint8Array>();
      const oneWay = new TransformStream<Uint8Array, Uint8Array>();
      let closes = 0;
      const received = yield* Effect.scoped(
        Effect.gen(function* () {
          const session = yield* WebTransport.session(
            transport({
              createBidirectionalStream: async () => echo,
              createUnidirectionalStream: async () => oneWay.writable,
              incomingUnidirectionalStreams: Stream.toReadableStream(Stream.make(oneWay.readable)),
              incomingBidirectionalStreams: Stream.toReadableStream(
                Stream.make(new TransformStream()),
              ),
              close: () => {
                closes += 1;
              },
            }),
          );
          const { readable, writable } = yield* session.openBidirectional;
          const bytes = Stream.make(new Uint8Array([1]), new Uint8Array([2]));
          const [, echoed] = yield* Effect.all(
            [Stream.run(bytes, writable), Stream.runCollect(readable)],
            { concurrency: 2 },
          );
          const outgoing = yield* session.openUnidirectional;
          const [, news] = yield* Effect.all(
            [
              Stream.run(bytes, outgoing),
              Stream.runCollect(Stream.flatten(session.incomingUnidirectional)),
            ],
            { concurrency: 2 },
          );
          const opened = yield* Stream.runCount(session.incomingBidirectional);

          expect(closes).toBe(0);
          return [echoed.length, news.length, opened];
        }),
      );
      expect(received).toEqual([2, 2, 1]);
      expect(closes).toBe(1);
    }),
  );

  it.effect("ends the server's side with the session, unless it was lost", () => {
    // The platform fails these streams however the session ends.
    const over = new ReadableStream<ReadableStream<Uint8Array>>({
      start: (controller) => controller.error(streamError("session")),
    });
    return Effect.gen(function* () {
      const ended = yield* WebTransport.session(
        transport({
          closed: Promise.resolve({ closeCode: 7, reason: "bye" }),
          incomingUnidirectionalStreams: over,
        }),
      );
      expect(yield* Stream.runCollect(ended.incomingUnidirectional)).toEqual([]);
      expect(yield* ended.closed).toEqual({ code: 7, reason: "bye" });
      const plain = yield* WebTransport.session(transport({ closed: Promise.resolve({}) }));
      expect(yield* plain.closed).toEqual({ code: 0, reason: "" });
      const lost = yield* WebTransport.session(
        transport({ closed: Promise.reject(streamError("session")) }),
      );
      expect((yield* Effect.flip(lost.closed)).message).toBe("web transport: Closed");
    }).pipe(Effect.scoped);
  });

  it.effect("fails Network when the session is refused", () =>
    Effect.gen(function* () {
      const refused = streamError("session");
      const error = yield* Effect.flip(
        WebTransport.session(
          transport({ ready: Promise.reject(refused), closed: Promise.reject(refused) }),
        ),
      );
      expect(error.reason).toBe("Network");
    }).pipe(Effect.scoped),
  );

  it.effect("connects with the ambient WebTransport, which Node does not have", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(WebTransport.connect("https://example.com"));
      expect(error.reason).toBe("Unsupported");
    }).pipe(Effect.scoped),
  );
});
