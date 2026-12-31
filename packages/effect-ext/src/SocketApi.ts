/**
 * Typed message contracts for socket endpoints, as `HttpApi` is for HTTP: a
 * {@link SocketApi} names an endpoint (a WebSocket path, a TCP service) and
 * the schema of each direction's messages. The same value gives each side a
 * typed {@link Connection} over an Effect `Socket` ({@link client},
 * {@link server}) and is described as an AsyncAPI document by
 * `AsyncApi.fromSocketApi`.
 *
 * Each message is the JSON text of its schema's canonical JSON encoding
 * (`Schema.toCodecJson`), one per frame or one per line.
 *
 * @since 0.5.0
 */
import * as Channel from "effect/Channel";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import { type Pipeable, pipeArguments } from "effect/Pipeable";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as String from "effect/String";

const TypeId = "~@thomasfosterau/effect-ext/SocketApi";

/**
 * A tag, as AsyncAPI's Tag Object spells it.
 *
 * @since 0.5.0
 * @category models
 */
export interface Tag {
  readonly name: string;
  readonly description?: string;
  readonly externalDocs?: ExternalDocs;
}

/**
 * A link to documentation, as AsyncAPI's External Documentation Object spells it.
 *
 * @since 0.5.0
 * @category models
 */
export interface ExternalDocs {
  readonly url: string;
  readonly description?: string;
}

/**
 * What a {@link SocketApi} contributes to its AsyncAPI channel's documentation.
 *
 * @since 0.5.0
 * @category models
 */
export interface Docs {
  readonly title?: string;
  readonly summary?: string;
  readonly description?: string;
  readonly tags?: ReadonlyArray<Tag>;
  readonly externalDocs?: ExternalDocs;
}

/**
 * A socket endpoint's contract: its name, its address (a WebSocket path, by
 * convention), the messages a client sends (`client`) and the messages a
 * server sends (`server`).
 *
 * @since 0.5.0
 * @category models
 */
export interface SocketApi<
  out Name extends string,
  out Client extends Schema.Top,
  out Server extends Schema.Top,
> extends Pipeable {
  readonly [TypeId]: typeof TypeId;
  readonly name: Name;
  readonly address: string;
  readonly client: Client;
  readonly server: Server;
  readonly docs: Docs;
}

/**
 * Any {@link SocketApi}.
 *
 * @since 0.5.0
 * @category models
 */
export interface Any extends SocketApi<string, Schema.Top, Schema.Top> {}

/**
 * The options {@link make} takes.
 *
 * @since 0.5.0
 * @category models
 */
export interface Options<Client extends Schema.Top, Server extends Schema.Top> extends Docs {
  /** The messages a client sends: one schema, usually a union of tagged structs. */
  readonly client: Client;
  /** The messages a server sends. */
  readonly server: Server;
  /** The endpoint's address; `/<name>` when omitted. */
  readonly address?: string;
}

const Proto = {
  [TypeId]: TypeId,
  pipe() {
    return pipeArguments(this, arguments);
  },
};

/**
 * Returns `true` for a {@link SocketApi}.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import { SocketApi } from "@thomasfosterau/effect-ext";
 *
 * const api = SocketApi.make("echo", { client: Schema.String, server: Schema.String });
 * SocketApi.isSocketApi(api); // → true
 * ```
 *
 * @since 0.5.0
 * @category guards
 */
export const isSocketApi = (input: unknown): input is Any => Predicate.hasProperty(input, TypeId);

/**
 * Builds a {@link SocketApi} from its name, its message schemas and its
 * documentation.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import { SocketApi } from "@thomasfosterau/effect-ext";
 *
 * class Say extends Schema.TaggedClass<Say>()("Say", { text: Schema.String }) {}
 * class Said extends Schema.TaggedClass<Said>()("Said", { from: Schema.String, text: Schema.String }) {}
 *
 * const Chat = SocketApi.make("chat", {
 *   client: Say,
 *   server: Said,
 *   description: "A chat room",
 * });
 * Chat.address; // → "/chat"
 * ```
 *
 * @since 0.5.0
 * @category constructors
 */
export const make = <
  const Name extends string,
  Client extends Schema.Top,
  Server extends Schema.Top,
>(
  name: Name,
  options: Options<Client, Server>,
): SocketApi<Name, Client, Server> => {
  const { address = `/${name}`, client, server, ...docs } = options;
  return Object.assign(Object.create(Proto), { name, address, client, server, docs });
};

/**
 * Replaces part of a {@link SocketApi}'s documentation.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import { SocketApi } from "@thomasfosterau/effect-ext";
 *
 * const api = SocketApi.make("echo", { client: Schema.String, server: Schema.String }).pipe(
 *   SocketApi.annotate({ summary: "Echoes every message" }),
 * );
 * api.docs.summary; // → "Echoes every message"
 * ```
 *
 * @since 0.5.0
 * @category combinators
 */
export const annotate: {
  (docs: Docs): <A extends Any>(self: A) => A;
  <A extends Any>(self: A, docs: Docs): A;
} = dual(2, <A extends Any>(self: A, docs: Docs): A =>
  Object.assign(Object.create(Proto), self, { docs: { ...self.docs, ...docs } }),
);

/**
 * How messages are delimited on the socket: one per frame (`"message"`, the
 * WebSocket default) or one per line (`"ndjson"`, for byte streams such as
 * TCP).
 *
 * @since 0.5.0
 * @category models
 */
export type Framing = "message" | "ndjson";

/**
 * The options {@link client} and {@link server} take.
 *
 * @since 0.5.0
 * @category models
 */
export interface ConnectionOptions {
  /** `"message"` when omitted. */
  readonly framing?: Framing;
}

/**
 * One side of a socket connection: `send` encodes and writes a message, and
 * `messages` reads and decodes the other side's. A clean close (code 1000)
 * ends `messages`; any other close fails it with the `SocketError`.
 * `messages` reads the socket, so run it once.
 *
 * @since 0.5.0
 * @category models
 */
export interface Connection<Out, In, R = never> {
  readonly send: (message: Out) => Effect.Effect<void, Socket.SocketError | Schema.SchemaError, R>;
  readonly messages: Stream.Stream<In, Socket.SocketError | Schema.SchemaError, R>;
}

const isCleanClose = (error: Socket.SocketError): boolean =>
  error.reason._tag === "SocketCloseError" && error.reason.code === 1000;

const connect = <Out extends Schema.Top, In extends Schema.Top>(
  socket: Socket.Socket,
  out: Out,
  input: In,
  options?: ConnectionOptions,
): Effect.Effect<
  Connection<Out["Type"], In["Type"], Out["EncodingServices"] | In["DecodingServices"]>,
  never,
  Scope.Scope
> =>
  Effect.map(socket.writer, (writer) => {
    const ndjson = options?.framing === "ndjson";
    const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(out)));
    const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.toCodecJson(input)));
    const frames = Stream.fromChannel(
      Channel.fromTransform((_, scope) => Scope.provide(Socket.readerString(socket), scope)),
    ).pipe(Stream.catchIf(isCleanClose, () => Stream.empty));
    const texts = ndjson
      ? frames.pipe(Stream.splitLines, Stream.filter(String.isNonEmpty))
      : frames;
    return {
      send: (message) =>
        Effect.flatMap(encode(message), (text) => writer.write(ndjson ? `${text}\n` : text)),
      messages: Stream.mapEffect(texts, (text) => decode(text)),
    };
  });

/**
 * The client side of a {@link SocketApi} over a connected socket: it sends
 * the API's `client` messages and reads its `server` messages. The writer is
 * held for the scope.
 *
 * @example
 * ```ts
 * import { Effect, Schema, Stream } from "effect";
 * import * as Socket from "effect/socket/Socket";
 * import { SocketApi } from "@thomasfosterau/effect-ext";
 *
 * const Echo = SocketApi.make("echo", { client: Schema.String, server: Schema.String });
 *
 * const program = Effect.gen(function* () {
 *   const socket = yield* Socket.Socket;
 *   const connection = yield* SocketApi.client(Echo, socket);
 *   yield* connection.send("hello");
 *   return yield* connection.messages.pipe(Stream.take(1), Stream.runCollect);
 * });
 * ```
 *
 * @since 0.5.0
 * @category constructors
 */
export const client = <Client extends Schema.Top, Server extends Schema.Top>(
  api: SocketApi<string, Client, Server>,
  socket: Socket.Socket,
  options?: ConnectionOptions,
): Effect.Effect<
  Connection<
    Client["Type"],
    Server["Type"],
    Client["EncodingServices"] | Server["DecodingServices"]
  >,
  never,
  Scope.Scope
> => connect(socket, api.client, api.server, options);

/**
 * The server side of a {@link SocketApi} over an accepted socket: it sends
 * the API's `server` messages and reads its `client` messages.
 *
 * @example
 * ```ts
 * import { Effect, Schema, Stream } from "effect";
 * import * as Socket from "effect/socket/Socket";
 * import { SocketApi } from "@thomasfosterau/effect-ext";
 *
 * const Echo = SocketApi.make("echo", { client: Schema.String, server: Schema.String });
 *
 * const handle = (socket: Socket.Socket) =>
 *   Effect.scoped(
 *     Effect.gen(function* () {
 *       const connection = yield* SocketApi.server(Echo, socket);
 *       yield* Stream.runForEach(connection.messages, connection.send);
 *     }),
 *   );
 * ```
 *
 * @since 0.5.0
 * @category constructors
 */
export const server = <Client extends Schema.Top, Server extends Schema.Top>(
  api: SocketApi<string, Client, Server>,
  socket: Socket.Socket,
  options?: ConnectionOptions,
): Effect.Effect<
  Connection<
    Server["Type"],
    Client["Type"],
    Server["EncodingServices"] | Client["DecodingServices"]
  >,
  never,
  Scope.Scope
> => connect(socket, api.server, api.client, options);
