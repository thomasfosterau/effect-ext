/**
 * A scripted `WebSocketConstructor` for the realtime suite: a mutable double of
 * the platform's `WebSocket`, driven from the test as its server.
 *
 * @module tests/helpers/websocket
 */

import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import { InputAudioChunk } from "../../src/internal/wire";

export type ServerMessage = { readonly message_type: string } & Readonly<
  Record<string, Schema.Json>
>;

const encodeMessage = Schema.encodeSync(Schema.fromJsonString(Schema.Json));
const decodeChunk = Schema.decodeUnknownSync(Schema.fromJsonString(InputAudioChunk));

/** What the server does with each chunk the client sends. */
export type OnChunk = (chunk: InputAudioChunk, socket: FakeSocket) => void;

/** A WebSocket whose server side the test drives. */
export class FakeSocket implements Socket.WebSocketLike {
  readyState = 1;
  bufferedAmount = 0;
  readonly sent: Array<InputAudioChunk> = [];
  readonly closedWith: Array<Option.Option<number>> = [];
  private readonly listeners: Array<
    readonly [type: string, listener: (event: Socket.WebSocketEvent) => void]
  > = [];

  readonly url: string;
  readonly options: Option.Option<Socket.WebSocketConstructorOptions>;
  private readonly onChunk: OnChunk;

  constructor(
    url: string,
    options: Option.Option<Socket.WebSocketConstructorOptions>,
    onChunk: OnChunk,
  ) {
    this.url = url;
    this.options = options;
    this.onChunk = onChunk;
  }

  addEventListener(type: string, listener: (event: Socket.WebSocketEvent) => void): void {
    this.listeners.push([type, listener]);
  }

  removeEventListener(type: string, listener: (event: Socket.WebSocketEvent) => void): void {
    const index = this.listeners.findIndex(
      ([text, callback]) => text === type && callback === listener,
    );
    if (index >= 0) {
      this.listeners.splice(index, 1);
    }
  }

  private emit(type: string, event: Socket.WebSocketEvent): void {
    this.listeners.filter(([text]) => text === type).forEach(([, listener]) => listener(event));
  }

  send(data: string | Uint8Array<ArrayBuffer>): void {
    const chunk = decodeChunk(data);
    this.sent.push(chunk);
    this.onChunk(chunk, this);
  }

  close(code?: number): void {
    this.readyState = 3;
    this.closedWith.push(Option.fromUndefinedOr(code));
  }

  reply(...messages: ReadonlyArray<ServerMessage>): void {
    messages.forEach((message) => this.emit("message", { data: encodeMessage(message) }));
  }

  serverClose(code = 1000, reason = ""): void {
    this.readyState = 3;
    this.emit("close", { code, reason });
  }

  serverError(message: string): void {
    // As the `ErrorEvent` Node emits, which says more than `WebSocketEvent`.
    this.emit("error", Object.assign(new Event("error"), { message }));
  }
}

/** A `WebSocketConstructor` whose sockets follow `onChunk`, and the sockets it made. */
export const makeServer = (onChunk: OnChunk) => {
  const sockets: Array<FakeSocket> = [];
  const layer = Layer.succeed(Socket.WebSocketConstructor)((url, options) => {
    const socket = new FakeSocket(url, Option.fromUndefinedOr(options), onChunk);
    sockets.push(socket);
    return socket;
  });
  return { sockets, layer };
};
