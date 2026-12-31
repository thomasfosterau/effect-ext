/**
 * An in-memory server for tests of code that uses `WebTransport` (from
 * `@thomasfosterau/effect-platform-worker-shared`): {@link layer} provides
 * the real adapter over in-memory streams, plus {@link Control}, where the
 * test takes the server's end of each session.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import {
  type CloseInfoLike,
  type DuplexLike,
  make as makeWebTransport,
  type Session,
  session,
  type TransportError,
  WebTransportClient,
  type WebTransportLike,
  type WebTransportService,
} from "@thomasfosterau/effect-platform-worker-shared/WebTransport";

/**
 * The in-memory server's setup: `supported: false` builds the unsupported
 * client.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
}

/**
 * The server's end of a session: the same {@link Session}, from the other
 * side, and the `url` the client connected to. `close` ends it for both,
 * giving the client a code and a reason.
 *
 * @since 0.15.0
 * @category models
 */
export interface ServerSession extends Session {
  readonly url: string;
  readonly close: (code: number, reason: string) => Effect.Effect<void>;
}

/**
 * Drives the in-memory server.
 *
 * - `accept` — the server's end of the next session, waiting for one. It
 *   closes with the scope.
 * - `refuseNext` — refuses the next session.
 * - `drop` — every session is lost, as when the network goes.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly accept: Effect.Effect<ServerSession, TransportError, Scope.Scope>;
    readonly refuseNext: Effect.Effect<void>;
    readonly drop: Effect.Effect<void>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/WebTransportControl") {}

/**
 * What {@link make} builds: the client over the in-memory server, and the
 * {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly client: WebTransportService;
  readonly control: Control["Service"];
}

/** What a stream of a session that is over rejects with. */
const sessionError = (message: string) =>
  Object.assign(new DOMException(message, "WebTransportError"), {
    source: "session",
    streamErrorCode: null,
  });

/** What either end can close, and what then fails. */
class Link {
  readonly closed: Promise<CloseInfoLike>;
  readonly #settle: Array<{
    readonly end: (info: CloseInfoLike) => void;
    readonly lose: (cause: Error) => void;
  }> = [];
  #controllers: ReadonlyArray<{ error(cause: Error): void }> = [];
  constructor() {
    this.closed = new Promise((end, lose) => {
      this.#settle.push({ end, lose });
    });
  }
  /** Opens a pipe that fails with the session. */
  open<A>(): TransformStream<A, A> {
    const strategy = { highWaterMark: 16 };
    return new TransformStream<A, A>(
      {
        start: (controller) => {
          this.#controllers = Array.append(this.#controllers, controller);
        },
      },
      strategy,
      strategy,
    );
  }
  end(info: CloseInfoLike): void {
    Array.forEach(this.#settle, ({ end }) => end(info));
    this.#fail(sessionError("the session is closed"));
  }
  lose(message: string): void {
    const cause = sessionError(message);
    Array.forEach(this.#settle, ({ lose }) => lose(cause));
    this.#fail(cause);
  }
  #fail(cause: Error): void {
    const controllers = this.#controllers;
    this.#controllers = [];
    Array.forEach(controllers, (controller) => controller.error(cause));
  }
}

/** One end's incoming streams and datagrams, which the other end writes to. */
class Inbox {
  readonly bidirectional: TransformStream<DuplexLike, DuplexLike>;
  readonly unidirectional: TransformStream<ReadableStream<Uint8Array>, ReadableStream<Uint8Array>>;
  readonly datagrams: TransformStream<Uint8Array, Uint8Array>;
  constructor(link: Link) {
    this.bidirectional = link.open();
    this.unidirectional = link.open();
    this.datagrams = link.open();
  }
}

/** Puts one value into a pipe that has other writers. */
const put = async <A>(pipe: TransformStream<A, A>, value: A): Promise<void> => {
  const writer = pipe.writable.getWriter();
  const written = writer.write(value);
  writer.releaseLock();
  await written;
};

class FakeTransport implements WebTransportLike {
  readonly ready: Promise<unknown>;
  readonly closed: Promise<CloseInfoLike>;
  readonly datagrams: DuplexLike;
  readonly incomingBidirectionalStreams: ReadableStream<DuplexLike>;
  readonly incomingUnidirectionalStreams: ReadableStream<ReadableStream<Uint8Array>>;
  readonly #link: Link;
  readonly #theirs: Inbox;
  constructor(link: Link, ours: Inbox, theirs: Inbox, ready: Promise<unknown>) {
    this.#link = link;
    this.#theirs = theirs;
    this.ready = ready;
    this.closed = link.closed;
    this.incomingBidirectionalStreams = ours.bidirectional.readable;
    this.incomingUnidirectionalStreams = ours.unidirectional.readable;
    this.datagrams = { readable: ours.datagrams.readable, writable: theirs.datagrams.writable };
  }
  async createBidirectionalStream(): Promise<DuplexLike> {
    const [there, back] = [this.#link.open<Uint8Array>(), this.#link.open<Uint8Array>()];
    await put(this.#theirs.bidirectional, { readable: there.readable, writable: back.writable });
    return { readable: back.readable, writable: there.writable };
  }
  async createUnidirectionalStream(): Promise<WritableStream<Uint8Array>> {
    const there = this.#link.open<Uint8Array>();
    await put(this.#theirs.unidirectional, there.readable);
    return there.writable;
  }
  close(): void {
    this.#link.end({});
  }
}

interface Accepted {
  readonly url: string;
  readonly link: Link;
  readonly transport: FakeTransport;
}

/**
 * Builds an in-memory server: the client over it, and its {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestWebTransport } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const { client, control } = yield* TestWebTransport.make()
 *   yield* control.refuseNext
 *   return yield* Effect.flip(client.connect("https://example.com/"))
 * })
 * Effect.runPromise(Effect.scoped(program)).then((error) => console.log(error.reason)) // "Network"
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Effect.Effect<Fixture> =>
  Effect.map(Queue.unbounded<Accepted>(), (sessions) => {
    const links: Array<Link> = [];
    const refusal = { next: false };
    class Transport extends FakeTransport {
      constructor(url: string | URL) {
        const link = new Link();
        const [client, server] = [new Inbox(link), new Inbox(link)];
        const refused = refusal.next;
        refusal.next = false;
        super(
          link,
          client,
          server,
          refused ? Promise.reject(sessionError("refused")) : Promise.resolve(),
        );
        if (refused) {
          link.lose("refused");
          return;
        }
        links.push(link);
        Queue.offerUnsafe(sessions, {
          url: new URL(url).href,
          link,
          transport: new FakeTransport(link, server, client, Promise.resolve()),
        });
      }
    }
    return {
      client: makeWebTransport(options?.supported === false ? undefined : Transport),
      control: Control.of({
        accept: Effect.flatMap(Queue.take(sessions), ({ url, link, transport }) =>
          Effect.map(session(transport), (self) => ({
            ...self,
            url,
            close: (closeCode, reason) => Effect.sync(() => link.end({ closeCode, reason })),
          })),
        ),
        refuseNext: Effect.sync(() => {
          refusal.next = true;
        }),
        drop: Effect.sync(() => Array.forEach(links, (link) => link.lose("the network went"))),
      }),
    };
  });

/**
 * Provides `WebTransportClient` over a fresh in-memory server, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { TestWebTransport } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 * import { WebTransport } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const program = Effect.gen(function* () {
 *   const client = yield* WebTransport.connect("https://example.com/live")
 *   const server = yield* Effect.flatMap(TestWebTransport.Control, ({ accept }) => accept)
 *   yield* server.datagrams.send(new Uint8Array([1, 2]))
 *   return yield* Stream.runHead(client.datagrams.incoming)
 * })
 * Effect.runPromise(
 *   Effect.scoped(Effect.provide(program, TestWebTransport.layer())),
 * ).then(console.log) // Some(Uint8Array [ 1, 2 ])
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Control> =>
  Layer.effectContext(
    Effect.map(make(options), ({ client, control }) =>
      Context.make(WebTransportClient, client).pipe(Context.add(Control, control)),
    ),
  );
