/**
 * `AsyncApi`: the documents `fromRpcGroup` and `fromSocketApi` build, read
 * back as JSON: every reference resolves, the RPC wire protocol's messages
 * and replies are described, shared schemas are emitted once, and the
 * annotations reach their operation.
 *
 * @module tests/asyncapi/AsyncApi
 */

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { AsyncApi, SocketApi } from "@thomasfosterau/effect-ext";

const info = { title: "Test", version: "1.0.0" };

/** An inline object from a map that also admits references; `undefined` for a reference. */
const inline = <A extends object>(
  value: A | AsyncApi.AsyncAPIReference | undefined,
): A | undefined => (value === undefined || AsyncApi.isReference(value) ? undefined : value);

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
/** The document as a consumer reads it: plain JSON. */
const asJson = (spec: AsyncApi.AsyncAPISpec): unknown => decodeJson(encodeJson(spec));

/** Every `$ref` string in a JSON value. */
const refs = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value)
    ? Array.flatMap(value, refs)
    : Predicate.isObject(value)
      ? Array.flatMap(Record.toEntries(value), ([key, member]) =>
          key === "$ref" && Predicate.isString(member) ? [member] : refs(member),
        )
      : [];

const resolvePointer = (document: unknown, ref: string): Option.Option<unknown> =>
  Array.reduce(
    Array.map(ref.slice(2).split("/"), (segment) =>
      segment.replace(/~1/g, "/").replace(/~0/g, "~"),
    ),
    Option.some(document),
    (node, segment) =>
      Option.flatMap(node, (value) =>
        Predicate.isObject(value) ? Record.get(value, segment) : Option.none(),
      ),
  );

const expectRefsResolve = (spec: AsyncApi.AsyncAPISpec) => {
  const json = asJson(spec);
  Array.forEach(refs(json), (ref) => {
    expect(ref.startsWith("#/"), ref).toBe(true);
    expect(Option.isSome(resolvePointer(json, ref)), ref).toBe(true);
  });
};

class User extends Schema.Class<User, { readonly brand: unique symbol }>("User")({
  id: Schema.String,
  joined: Schema.DateTimeUtcFromString,
}) {}

class NotFound extends Schema.TaggedError<NotFound, { readonly brand: unique symbol }>()(
  "NotFound",
  { id: Schema.String },
) {}

const Users = RpcGroup.make(
  Rpc.make("GetUser", { payload: { id: Schema.String }, success: User, error: NotFound }),
  Rpc.make("WatchUsers", { success: User, stream: true }),
  Rpc.make("Ping").annotateMerge(
    AsyncApi.annotations({
      summary: "Check the server",
      description: "Answers at once.",
      tags: [{ name: "health" }],
      externalDocs: { url: "https://example.com/ping" },
    }),
  ),
  Rpc.make("Internal").annotateMerge(AsyncApi.annotations({ exclude: true })),
);

describe("fromRpcGroup", () => {
  const spec = AsyncApi.fromRpcGroup(Users, {
    info,
    id: "urn:example:users",
    servers: { local: { host: "localhost:8080", protocol: "ws" } },
  });

  it("declares AsyncAPI 3 with one channel and every reference resolving", () => {
    expect(spec.asyncapi).toBe(AsyncApi.ASYNCAPI_VERSION);
    expect(spec.id).toBe("urn:example:users");
    expect(inline(spec.servers?.local)?.host).toBe("localhost:8080");
    expect(spec.defaultContentType).toBe("application/json");
    expect(Record.keys(spec.channels ?? {})).toEqual(["rpc"]);
    expect(inline(spec.channels?.rpc)?.address).toBe("/rpc");
    expectRefsResolve(spec);
  });

  it("describes each RPC as a receive operation whose reply is its exit", () => {
    const getUser = inline(spec.operations?.GetUser);
    expect(getUser?.action).toBe("receive");
    expect(getUser?.["x-effect-rpc"]?.tag).toBe("GetUser");
    expect(getUser?.["x-effect-rpc"]?.stream).toBe(false);
    expect(getUser?.["x-effect-rpc"]?.payload).toBeDefined();
    expect(getUser?.["x-effect-rpc"]?.error).toBeDefined();
    expect(refs(getUser?.messages)).toEqual(["#/channels/rpc/messages/GetUser.Request"]);
    expect(refs(inline(getUser?.reply)?.messages)).toEqual([
      "#/channels/rpc/messages/GetUser.Exit",
    ]);
  });

  it("adds a chunk message to streams and leaves out a Never error", () => {
    const watch = inline(spec.operations?.WatchUsers);
    expect(watch?.["x-effect-rpc"]?.stream).toBe(true);
    expect(watch?.["x-effect-rpc"]?.error).toBeUndefined();
    expect(refs(inline(watch?.reply)?.messages)).toEqual([
      "#/channels/rpc/messages/WatchUsers.Chunk",
      "#/channels/rpc/messages/WatchUsers.Exit",
    ]);
    expect(inline(spec.operations?.Ping)?.["x-effect-rpc"]?.payload).toBeUndefined();
  });

  it("correlates requests, chunks and exits by request id", () => {
    const messages = spec.components?.messages ?? {};
    const correlation = (key: string) => {
      const message = messages[key];
      return message === undefined || AsyncApi.isReference(message)
        ? undefined
        : message.correlationId;
    };
    expect(correlation("GetUser.Request")).toEqual({ location: "$message.payload#/id" });
    expect(correlation("WatchUsers.Chunk")).toEqual({ location: "$message.payload#/requestId" });
    expect(correlation("GetUser.Exit")).toEqual({ location: "$message.payload#/requestId" });
  });

  it("emits a schema shared by several RPCs once", () => {
    const schemas = Record.keys(spec.components?.schemas ?? {});
    expect(Array.filter(schemas, (key) => key.startsWith("User"))).toHaveLength(1);
  });

  it("applies annotations and honours exclude", () => {
    const ping = inline(spec.operations?.Ping);
    expect(ping?.summary).toBe("Check the server");
    expect(ping?.description).toBe("Answers at once.");
    expect(ping?.tags).toEqual([{ name: "health" }]);
    expect(ping?.externalDocs).toEqual({ url: "https://example.com/ping" });
    expect(inline(spec.operations?.Internal)).toBeUndefined();
  });

  it("describes the protocol's control messages, with Ack only for streams", () => {
    const operations = Record.keys(spec.operations ?? {});
    expect(operations).toEqual(
      expect.arrayContaining([
        "effect.rpc.Ack",
        "effect.rpc.Interrupt",
        "effect.rpc.Eof",
        "effect.rpc.Ping",
        "effect.rpc.Defect",
      ]),
    );
    expect(refs(inline(inline(spec.operations?.["effect.rpc.Ping"])?.reply)?.messages)).toEqual([
      "#/channels/rpc/messages/Pong",
    ]);
    expect(inline(spec.operations?.["effect.rpc.Defect"])?.action).toBe("send");

    const unary = AsyncApi.fromRpcGroup(RpcGroup.make(Rpc.make("Ping")), { info });
    expect(inline(unary.operations?.["effect.rpc.Ack"])).toBeUndefined();
    expect(unary.components?.schemas).toBeUndefined();
  });

  it("takes the channel's id, address and docs from the options", () => {
    const custom = AsyncApi.fromRpcGroup(Users, {
      info,
      channel: { id: "users", address: "/ws/users", title: "Users", description: "The user RPCs" },
    });
    expect(inline(custom.channels?.users)).toMatchObject({
      address: "/ws/users",
      title: "Users",
      description: "The user RPCs",
    });
    expectRefsResolve(custom);
  });
});

class Say extends Schema.TaggedClass<Say, { readonly brand: unique symbol }>()("Say", {
  text: Schema.String,
}) {}
class Leave extends Schema.TaggedClass<Leave, { readonly brand: unique symbol }>()("Leave", {}) {}
const Said = Schema.Struct({ type: Schema.Literal("said"), text: Schema.String }).annotate({
  description: "A message someone said",
});

describe("fromSocketApi", () => {
  const Chat = SocketApi.make("chat", {
    client: Schema.Union([Say, Leave]),
    server: Said,
    description: "A chat room",
    tags: [{ name: "chat" }],
  });
  const Feed = SocketApi.make("feed", {
    address: "/live/feed",
    client: Schema.Never,
    server: Schema.String,
  });
  const spec = AsyncApi.fromSocketApi([Chat, Feed], { info });

  it("describes a channel per API, at its address, with its docs", () => {
    expect(inline(spec.channels?.chat)).toMatchObject({
      address: "/chat",
      description: "A chat room",
      tags: [{ name: "chat" }],
    });
    expect(inline(spec.channels?.feed)?.address).toBe("/live/feed");
    expectRefsResolve(spec);
  });

  it("names messages by identifier, then discriminant, then a fallback", () => {
    expect(Record.keys(inline(spec.channels?.chat)?.messages ?? {})).toEqual([
      "Say",
      "Leave",
      "said",
    ]);
    expect(Record.keys(inline(spec.channels?.feed)?.messages ?? {})).toEqual([
      "feed.ServerMessage",
    ]);
    const said = spec.components?.messages?.said;
    expect(said !== undefined && !AsyncApi.isReference(said) && said.description).toBe(
      "A message someone said",
    );
  });

  it("splits each side into a receive and a send operation", () => {
    expect(inline(spec.operations?.["chat.receive"])?.action).toBe("receive");
    expect(refs(inline(spec.operations?.["chat.receive"])?.messages)).toEqual([
      "#/channels/chat/messages/Say",
      "#/channels/chat/messages/Leave",
    ]);
    expect(refs(inline(spec.operations?.["chat.send"])?.messages)).toEqual([
      "#/channels/chat/messages/said",
    ]);
    expect(inline(spec.operations?.["feed.receive"])?.messages).toEqual([]);
  });

  it("allocates distinct keys when names collide", () => {
    const twice = AsyncApi.fromSocketApi([Chat, SocketApi.annotate(Chat, { title: "Again" })], {
      info,
    });
    expect(Record.keys(twice.channels ?? {})).toEqual(["chat", "chat_2"]);
    expect(inline(twice.channels?.chat_2)?.title).toBe("Again");
    expect(Record.keys(twice.components?.messages ?? {})).toEqual(
      expect.arrayContaining(["Say", "Say_2"]),
    );
    expectRefsResolve(twice);
  });
});

describe("isReference", () => {
  it("accepts only an object with a string $ref", () => {
    expect(AsyncApi.isReference({ $ref: "#/x" })).toBe(true);
    expect(AsyncApi.isReference({ $ref: 1 })).toBe(false);
    expect(AsyncApi.isReference("#/x")).toBe(false);
  });
});
