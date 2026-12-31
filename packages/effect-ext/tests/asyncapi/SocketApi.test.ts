/**
 * `SocketApi`: contracts and the typed connections over a fake `Socket` that
 * replays scripted frames and records what is written: each side's codec,
 * both framings, a clean close ending the stream and anything else failing.
 *
 * @module tests/asyncapi/SocketApi
 */

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import { SocketApi } from "@thomasfosterau/effect-ext";

/** A socket that yields `frames` in one pull, then closes with `closeCode`. */
const fakeSocket = (frames: ReadonlyArray<string>, closeCode = 1000) => {
  const written: Array<string | Uint8Array> = [];
  const closed = new Socket.SocketError({
    reason: new Socket.SocketCloseError({ code: closeCode }),
  });
  const socket = Socket.make({
    reader: Effect.sync(() => {
      const pending = [...frames];
      return {
        pull: Effect.suspend(() =>
          Array.match(pending.splice(0), {
            onEmpty: () => Effect.fail(closed),
            onNonEmpty: (batch) => Effect.succeed(batch),
          }),
        ),
        upgrade: () => Effect.void,
      };
    }),
    writer: Effect.succeed({
      write: (chunk) =>
        Effect.sync(() => {
          if (!Socket.isCloseEvent(chunk)) written.push(chunk);
        }),
      writeAll: (chunks) =>
        Effect.sync(() => {
          written.push(...chunks);
        }),
    }),
  });
  return { socket, written };
};

class Say extends Schema.TaggedClass<Say, { readonly brand: unique symbol }>()("Say", {
  text: Schema.String,
}) {}
class Said extends Schema.TaggedClass<Said, { readonly brand: unique symbol }>()("Said", {
  text: Schema.String,
  at: Schema.DateTimeUtcFromString,
}) {}

const newYear = Schema.decodeSync(Schema.DateTimeUtcFromString)("2026-01-01T00:00:00Z");

const Chat = SocketApi.make("chat", { client: Say, server: Said, description: "A chat room" });

describe("make", () => {
  it("defaults the address to the name and keeps the docs apart", () => {
    expect(Chat.name).toBe("chat");
    expect(Chat.address).toBe("/chat");
    expect(Chat.docs).toEqual({ description: "A chat room" });
    expect(SocketApi.isSocketApi(Chat)).toBe(true);
    expect(SocketApi.isSocketApi({ name: "chat" })).toBe(false);
  });

  it("annotates without changing the original", () => {
    const annotated = Chat.pipe(SocketApi.annotate({ title: "Chat" }));
    expect(annotated.docs).toEqual({ description: "A chat room", title: "Chat" });
    expect(annotated.address).toBe("/chat");
    expect(Chat.docs).toEqual({ description: "A chat room" });
    expect(SocketApi.isSocketApi(annotated)).toBe(true);
  });
});

describe("client", () => {
  it.effect("sends the client's messages as JSON frames", () =>
    Effect.gen(function* () {
      const { socket, written } = fakeSocket([]);
      const connection = yield* SocketApi.client(Chat, socket);
      yield* connection.send(new Say({ text: "hi" }));
      expect(written).toEqual(['{"_tag":"Say","text":"hi"}']);
    }).pipe(Effect.scoped),
  );

  it.effect("decodes the server's messages and ends on a clean close", () =>
    Effect.gen(function* () {
      const { socket } = fakeSocket([
        '{"_tag":"Said","text":"hi","at":"2026-01-01T00:00:00.000Z"}',
      ]);
      const connection = yield* SocketApi.client(Chat, socket);
      const messages = yield* Stream.runCollect(connection.messages);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toBeInstanceOf(Said);
      expect(messages[0]?.text).toBe("hi");
    }).pipe(Effect.scoped),
  );

  it.effect("fails on any other close and on a message the schema refuses", () =>
    Effect.gen(function* () {
      const abnormal = yield* SocketApi.client(Chat, fakeSocket([], 1011).socket);
      const closed = yield* Effect.exit(Stream.runCollect(abnormal.messages));
      expect(Exit.isFailure(closed)).toBe(true);

      const refused = yield* SocketApi.client(
        Chat,
        fakeSocket(['{"_tag":"Say","text":"hi"}']).socket,
      );
      const invalid = yield* Effect.exit(Stream.runCollect(refused.messages));
      expect(Exit.isFailure(invalid)).toBe(true);
    }).pipe(Effect.scoped),
  );
});

describe("server", () => {
  it.effect("reads the client's messages and sends the server's", () =>
    Effect.gen(function* () {
      const { socket, written } = fakeSocket(['{"_tag":"Say","text":"hello"}']);
      const connection = yield* SocketApi.server(Chat, socket);
      const received = yield* Stream.runCollect(connection.messages);
      expect(received).toEqual([new Say({ text: "hello" })]);
      yield* connection.send(
        new Said({
          text: "hello",
          at: newYear,
        }),
      );
      expect(written).toEqual(['{"_tag":"Said","text":"hello","at":"2026-01-01T00:00:00.000Z"}']);
    }).pipe(Effect.scoped),
  );

  it.effect("frames ndjson by line, across frame boundaries and skipping blank lines", () =>
    Effect.gen(function* () {
      const { socket, written } = fakeSocket([
        '{"_tag":"Say","text":"a"}\n{"_tag":"Say",',
        '"text":"b"}\n\n',
      ]);
      const connection = yield* SocketApi.server(Chat, socket, { framing: "ndjson" });
      const received = yield* Stream.runCollect(connection.messages);
      expect(Array.map(received, (say) => say.text)).toEqual(["a", "b"]);
      yield* connection.send(
        new Said({
          text: "c",
          at: newYear,
        }),
      );
      expect(written).toEqual(['{"_tag":"Said","text":"c","at":"2026-01-01T00:00:00.000Z"}\n']);
    }).pipe(Effect.scoped),
  );
});
