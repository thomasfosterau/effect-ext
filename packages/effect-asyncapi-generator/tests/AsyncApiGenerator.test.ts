/**
 * `AsyncApiGenerator`: the source generated for each format, pinned as file
 * snapshots that the round-trip tests then import, so the snapshots are
 * known to compile and to describe the documents they came from; plus the
 * reader's references, schema formats, warnings and refusals.
 *
 * @module tests/AsyncApiGenerator
 */

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { AsyncApi, SocketApi } from "@thomasfosterau/effect-ext";
import { AsyncApiGenerator } from "@thomasfosterau/effect-asyncapi-generator";

const info = { title: "Test", version: "1.0.0" };

/** An inline object from a map that also admits references; `undefined` for a reference. */
const inline = <A extends object>(
  value: A | AsyncApi.AsyncAPIReference | undefined,
): A | undefined => (value === undefined || AsyncApi.isReference(value) ? undefined : value);

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
/** A document as the CLI receives it: parsed JSON. */
const asJson = (spec: AsyncApi.AsyncAPISpec): unknown => decodeJson(encodeJson(spec));

const generate = AsyncApiGenerator.generate;

/** A document whose reading throws something other than a `DocumentError`, as a generator bug would. */
const hostile = {
  get asyncapi(): string {
    throw new TypeError("boom");
  },
};

const failure = (spec: unknown, options?: AsyncApiGenerator.GenerateOptions) =>
  Effect.map(Effect.exit(AsyncApiGenerator.generate(spec, options)), (exit) =>
    Exit.match(exit, { onSuccess: () => "succeeded", onFailure: (cause) => String(cause) }),
  );

const snapshot = (source: string, file: string) =>
  Effect.tryPromise({
    try: () => expect(source).toMatchFileSnapshot(file),
    catch: (cause) => String(cause),
  });

const fixture = <A>(load: () => Promise<A>) =>
  Effect.tryPromise({ try: load, catch: (cause) => String(cause) });

/** Each operation's key, stream flag and whether it has an error schema. */
const rpcSummary = (spec: AsyncApi.AsyncAPISpec) =>
  Record.collect(spec.operations ?? {}, (key, operation) => [
    key,
    inline(operation)?.["x-effect-rpc"]?.stream,
    inline(operation)?.["x-effect-rpc"]?.error === undefined,
  ]);

class User extends Schema.Class<User, { readonly brand: unique symbol }>("User")({
  id: Schema.String,
  name: Schema.String,
}) {}

const Users = RpcGroup.make(
  Rpc.make("GetUser", {
    payload: { id: Schema.String },
    success: User,
    error: Schema.Struct({ code: Schema.Literal(404) }),
  }),
  Rpc.make("WatchUsers", { success: User, stream: true, error: Schema.String }),
  Rpc.make("Ping"),
);
const usersDoc = asJson(AsyncApi.fromRpcGroup(Users, { info }));

class Say extends Schema.TaggedClass<Say, { readonly brand: unique symbol }>()("Say", {
  text: Schema.String,
}) {}
class Leave extends Schema.TaggedClass<Leave, { readonly brand: unique symbol }>()("Leave", {}) {}
class Said extends Schema.TaggedClass<Said, { readonly brand: unique symbol }>()("Said", {
  from: Schema.String,
  text: Schema.String,
}) {}
const Chat = SocketApi.make("chat", {
  client: Schema.Union([Say, Leave]),
  server: Said,
  description: "A chat room",
});
const chatDoc = asJson(AsyncApi.fromSocketApi([Chat], { info }));

describe("generate", () => {
  it.effect("generates an RpcGroup from x-effect-rpc operations", () =>
    Effect.gen(function* () {
      const { source, warnings } = yield* generate(usersDoc, { format: "rpc", name: "Users" });
      expect(warnings).toEqual([]);
      yield* snapshot(source, "./fixtures/users.rpc.ts");
    }),
  );

  it.effect("round-trips an RpcGroup through its document", () =>
    Effect.gen(function* () {
      const generated = yield* fixture(() => import("./fixtures/users.rpc.ts"));
      const regenerated = AsyncApi.fromRpcGroup(generated.Users, { info });
      expect(rpcSummary(regenerated)).toEqual(rpcSummary(AsyncApi.fromRpcGroup(Users, { info })));
      const user = yield* Schema.decodeEffect(generated.User)({ id: "1", name: "Ada" });
      expect(user).toEqual({ id: "1", name: "Ada" });
    }),
  );

  it.effect("generates a SocketApi per channel", () =>
    Effect.gen(function* () {
      const { source, warnings } = yield* generate(chatDoc);
      expect(warnings).toEqual([]);
      yield* snapshot(source, "./fixtures/chat.socketapi.ts");
    }),
  );

  it.effect("round-trips a SocketApi through its document", () =>
    Effect.gen(function* () {
      const generated = yield* fixture(() => import("./fixtures/chat.socketapi.ts"));
      expect(generated.Chat.name).toBe("chat");
      expect(generated.Chat.address).toBe("/chat");
      const regenerated = AsyncApi.fromSocketApi([generated.Chat], { info });
      expect(Record.keys(inline(regenerated.channels?.chat)?.messages ?? {})).toEqual([
        "Say",
        "Leave",
        "Said",
      ]);
      const leave = yield* Schema.decodeEffect(generated.Chat.client)({ _tag: "Leave" });
      expect(leave).toEqual({ _tag: "Leave" });
    }),
  );

  it.effect("follows percent-encoded references to keys with `%`, spaces and `#`", () =>
    Effect.gen(function* () {
      const document = {
        asyncapi: "3.0.0",
        info,
        channels: {
          "50% off/now #1": {
            address: "/deals",
            messages: { Say: { payload: { type: "string" } } },
          },
        },
        operations: {
          onDeal: {
            action: "send",
            channel: { $ref: "#/channels/50%25%20off~1now%20%231" },
            messages: [{ $ref: "#/channels/50%25%20off~1now%20%231/messages/Say" }],
          },
        },
      };
      const { warnings } = yield* generate(document);
      expect(warnings).toEqual([]);
    }),
  );

  it.effect("keeps a title with Unicode line separators inside the comment", () =>
    Effect.gen(function* () {
      const title = "Chat\u2028globalThis.injected = 1;\u2029//";
      const document = AsyncApi.fromSocketApi([Chat], { info: { ...info, title } });
      const { source } = yield* generate(asJson(document));
      const plain = yield* generate(chatDoc);
      const lines = source.split(/[\n\r\u2028\u2029]/u);
      expect(lines[0]).toContain("globalThis.injected");
      expect(lines.slice(1)).toEqual(plain.source.split("\n").slice(1));
    }),
  );

  it.effect("generates schemas alone", () =>
    Effect.gen(function* () {
      const { source } = yield* generate(usersDoc, { format: "schema" });
      expect(source).toContain("export const User = ");
      expect(source).not.toContain("RpcGroup");
      expect(source).not.toContain("SocketApi");
    }),
  );

  it.effect("refuses the rpc format for a document without x-effect-rpc", () =>
    Effect.map(failure(chatDoc, { format: "rpc" }), (message) =>
      expect(message).toContain("x-effect-rpc"),
    ),
  );

  it("lists the formats", () => {
    expect(AsyncApiGenerator.formats).toEqual(["schema", "socketapi", "rpc"]);
  });
});

describe("reading a hand-written document", () => {
  const document = {
    asyncapi: "3.0.0",
    info: { title: "Hand written", version: "1", description: "Written by hand" },
    channels: {
      "room/{id}": {
        address: "/rooms/{id}",
        summary: "One room",
        messages: {
          joined: { $ref: "#/components/messages/Joined" },
          left: {
            name: "left",
            summary: "Someone left",
            payload: { type: "object", properties: { who: { type: "string" } } },
          },
          avro: {
            payload: { schemaFormat: "application/vnd.apache.avro;version=1.9.0", schema: {} },
          },
          wrapped: {
            payload: {
              schemaFormat: "application/schema+json;version=draft-07",
              schema: { type: "integer" },
            },
          },
          anything: { payload: true },
          nothing: { payload: false },
        },
      },
      idle: { address: null },
    },
    operations: {
      onRoom: {
        action: "receive",
        channel: { $ref: "#/channels/room~1{id}" },
        messages: [
          { $ref: "#/channels/room~1{id}/messages/joined" },
          { $ref: "#/channels/room~1{id}/messages/left" },
          { $ref: "#/channels/room~1{id}/messages/anything" },
        ],
      },
      toRoom: {
        action: "send",
        channel: { $ref: "#/channels/room~1{id}" },
        messages: [
          { $ref: "#/channels/room~1{id}/messages/avro" },
          { $ref: "#/channels/room~1{id}/messages/wrapped" },
          { $ref: "#/channels/room~1{id}/messages/nothing" },
          { $ref: "#/channels/room~1{id}/messages/left" },
        ],
      },
    },
    components: {
      schemas: {
        Person: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      },
      messages: {
        Joined: { payload: { $ref: "#/components/schemas/Person" }, description: "Joined" },
      },
    },
  };

  it.effect(
    "follows references, keeps shared schemas named and warns on what it approximates",
    () =>
      Effect.gen(function* () {
        const { source, warnings } = yield* generate(document);
        expect(warnings).toEqual([
          expect.stringContaining("schemaFormat application/vnd.apache.avro"),
          expect.stringContaining("channel idle"),
        ]);
        yield* snapshot(source, "./fixtures/hand-written.socketapi.ts");
        const generated = yield* fixture(() => import("./fixtures/hand-written.socketapi.ts"));
        expect(generated.RoomId.address).toBe("/rooms/{id}");
        const person = yield* Schema.decodeEffect(generated.RoomId.client)({ name: "Ada" });
        expect(person).toEqual({ name: "Ada" });
      }),
  );

  const refusals: ReadonlyArray<readonly [string, unknown, string]> = [
    ["a non-object", 1, "not an object"],
    ["a missing version", { info }, "no `asyncapi` version"],
    ["AsyncAPI 2", { asyncapi: "2.6.0" }, "AsyncAPI 2.6.0 is not supported"],
    [
      "an external reference",
      { asyncapi: "3.0.0", channels: { a: { $ref: "other.yaml#/a" } } },
      "only references within the document",
    ],
    [
      "a dangling reference",
      { asyncapi: "3.0.0", channels: { a: { $ref: "#/nowhere" } } },
      "does not resolve",
    ],
    [
      "a reference that is not a URI fragment",
      { asyncapi: "3.0.0", channels: { a: { $ref: "#/channels/%E0" } } },
      "not a valid URI fragment",
    ],
    [
      "a circular reference",
      { asyncapi: "3.0.0", channels: { a: { $ref: "#/channels/b" }, b: { $ref: "#/channels/a" } } },
      "circular",
    ],
    [
      "a payload whose reference into components.schemas dangles",
      {
        asyncapi: "3.0.0",
        components: { messages: { m: { payload: { $ref: "#/components/schemas/missing" } } } },
      },
      "a payload or component schema cannot be read",
    ],
    [
      "a channel that is not an object",
      { asyncapi: "3.0.0", channels: { a: "x" } },
      "channel a: the channel is not an object",
    ],
    [
      "an operation on an unknown channel",
      { asyncapi: "3.0.0", operations: { o: { action: "send", channel: {} } } },
      "its channel is not one of the document's channels",
    ],
    [
      "a message that is not an object",
      { asyncapi: "3.0.0", components: { messages: { m: 1 } } },
      "message m: the message is not an object",
    ],
    [
      "a schema that is not an object",
      { asyncapi: "3.0.0", components: { schemas: { s: 1 } } },
      "components.schemas.s: the schema is not an object",
    ],
  ];
  it.effect("keeps a throw that is not a document problem a defect", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(AsyncApiGenerator.generate(hostile));
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
      expect(Exit.isFailure(exit) && Cause.hasFails(exit.cause)).toBe(false);
    }),
  );

  Array.forEach(refusals, ([label, spec, message]) =>
    it.effect(`refuses ${label}`, () =>
      Effect.map(failure(spec), (failed) => {
        expect(failed).toContain(message);
      }),
    ),
  );
});
