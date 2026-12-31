/**
 * AsyncAPI 3 documents for Effect's message-driven contracts, as
 * `effect/http-api`'s `OpenApi` is for `HttpApi` and `effect/rpc`'s `OpenRpc`
 * for JSON-RPC: {@link fromRpcGroup} describes an `RpcGroup` served over a
 * socket (Effect's own RPC protocol, JSON-serialised), and
 * {@link fromSocketApi} describes `SocketApi` endpoints. Generation needs no
 * handlers and no server.
 *
 * Every payload schema is the Draft 07 JSON Schema of the message's
 * canonical JSON encoding (`Schema.toCodecJson`), with named schemas under
 * `components.schemas`. Documents describe the server application: it
 * `receive`s what clients send and `send`s what they read.
 *
 * @since 0.5.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as JsonPointer from "effect/JsonPointer";
import type * as JsonSchema from "effect/JsonSchema";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSchema from "effect/rpc/RpcSchema";
import { compileSchemas, discriminant, keyAllocator } from "./internal/asyncapi/compile.ts";
import type * as SocketApi from "./SocketApi.ts";

// ── The document ───────────────────────────────────────────────────────

/**
 * The `asyncapi` version generated documents declare.
 *
 * @since 0.5.0
 * @category constants
 */
export const ASYNCAPI_VERSION = "3.1.0";

/**
 * A JSON Reference (`{ $ref }`) to another part of the document.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIReference {
  readonly $ref: string;
}

/**
 * Contact information for the API.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIContact {
  readonly name?: string;
  readonly url?: string;
  readonly email?: string;
}

/**
 * The API's licence.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPILicense {
  readonly name: string;
  readonly url?: string;
}

/**
 * A link to documentation.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIExternalDocs {
  readonly url: string;
  readonly description?: string;
}

/**
 * A tag, for grouping channels, operations and messages.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPITag {
  readonly name: string;
  readonly description?: string;
  readonly externalDocs?: AsyncAPIExternalDocs | AsyncAPIReference;
}

/**
 * The API's identity and metadata.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIInfo {
  readonly title: string;
  readonly version: string;
  readonly description?: string;
  readonly termsOfService?: string;
  readonly contact?: AsyncAPIContact;
  readonly license?: AsyncAPILicense;
  readonly tags?: ReadonlyArray<AsyncAPITag>;
  readonly externalDocs?: AsyncAPIExternalDocs | AsyncAPIReference;
}

/**
 * A variable substituted into a server's `host` or `pathname`.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIServerVariable {
  readonly enum?: ReadonlyArray<string>;
  readonly default?: string;
  readonly description?: string;
  readonly examples?: ReadonlyArray<string>;
}

/**
 * A security scheme. Its members depend on its `type` (`httpApiKey`,
 * `http`, `oauth2`, …), so the extra members are kept open.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPISecurityScheme {
  readonly type: string;
  readonly description?: string;
  readonly [key: string]: unknown;
}

/**
 * A message broker or server the API is reachable on.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIServer {
  readonly host: string;
  readonly protocol: string;
  readonly protocolVersion?: string;
  readonly pathname?: string;
  readonly title?: string;
  readonly summary?: string;
  readonly description?: string;
  readonly variables?: Readonly<Record<string, AsyncAPIServerVariable | AsyncAPIReference>>;
  readonly security?: ReadonlyArray<AsyncAPISecurityScheme | AsyncAPIReference>;
  readonly tags?: ReadonlyArray<AsyncAPITag>;
  readonly externalDocs?: AsyncAPIExternalDocs | AsyncAPIReference;
  readonly bindings?: Readonly<Record<string, unknown>>;
}

/**
 * A parameter substituted into a channel's `address`.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIParameter {
  readonly enum?: ReadonlyArray<string>;
  readonly default?: string;
  readonly description?: string;
  readonly examples?: ReadonlyArray<string>;
  readonly location?: string;
}

/**
 * Where a message carries the id that correlates it with another
 * (a runtime expression such as `$message.payload#/id`).
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPICorrelationId {
  readonly location: string;
  readonly description?: string;
}

/**
 * A schema in a format other than AsyncAPI's own (Avro, a JSON Schema
 * draft, …), named by `schemaFormat`.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIMultiFormatSchema {
  readonly schemaFormat: string;
  readonly schema: unknown;
}

/**
 * A message's schema: an AsyncAPI Schema Object (a Draft 07 superset), a
 * multi-format schema or a reference.
 *
 * @since 0.5.0
 * @category models
 */
export type AsyncAPISchema = JsonSchema.JsonSchema | AsyncAPIMultiFormatSchema | AsyncAPIReference;

/**
 * An example of a message.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIMessageExample {
  readonly headers?: Readonly<Record<string, unknown>>;
  readonly payload?: unknown;
  readonly name?: string;
  readonly summary?: string;
}

/**
 * A message: its payload and headers schemas and its metadata.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIMessage {
  readonly headers?: AsyncAPISchema;
  readonly payload?: AsyncAPISchema;
  readonly correlationId?: AsyncAPICorrelationId | AsyncAPIReference;
  readonly contentType?: string;
  readonly name?: string;
  readonly title?: string;
  readonly summary?: string;
  readonly description?: string;
  readonly tags?: ReadonlyArray<AsyncAPITag>;
  readonly externalDocs?: AsyncAPIExternalDocs | AsyncAPIReference;
  readonly bindings?: Readonly<Record<string, unknown>>;
  readonly examples?: ReadonlyArray<AsyncAPIMessageExample>;
  readonly traits?: ReadonlyArray<unknown>;
}

/**
 * A channel: an address and the messages that travel on it.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIChannel {
  readonly address?: string | null;
  readonly messages?: Readonly<Record<string, AsyncAPIMessage | AsyncAPIReference>>;
  readonly title?: string;
  readonly summary?: string;
  readonly description?: string;
  readonly servers?: ReadonlyArray<AsyncAPIReference>;
  readonly parameters?: Readonly<Record<string, AsyncAPIParameter | AsyncAPIReference>>;
  readonly tags?: ReadonlyArray<AsyncAPITag>;
  readonly externalDocs?: AsyncAPIExternalDocs | AsyncAPIReference;
  readonly bindings?: Readonly<Record<string, unknown>>;
}

/**
 * Where a reply goes: a reply channel and the messages it may carry.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIOperationReply {
  readonly address?:
    | { readonly location: string; readonly description?: string }
    | AsyncAPIReference;
  readonly channel?: AsyncAPIReference;
  readonly messages?: ReadonlyArray<AsyncAPIReference>;
}

/**
 * The Effect RPC an operation describes (`x-effect-rpc`): enough to rebuild
 * the `Rpc` from the document. Each schema is the canonical JSON encoding of
 * the corresponding `Rpc.make` option; an absent one is that option's
 * default.
 *
 * @since 0.5.0
 * @category models
 */
export interface EffectRpcExtension {
  readonly tag: string;
  readonly stream: boolean;
  readonly payload?: JsonSchema.JsonSchema;
  readonly success?: JsonSchema.JsonSchema;
  readonly error?: JsonSchema.JsonSchema;
}

/**
 * An operation: what the application does on a channel (`send` or
 * `receive`), with which messages, and how it is replied to.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIOperation {
  readonly action: "send" | "receive";
  readonly channel: AsyncAPIReference;
  readonly title?: string;
  readonly summary?: string;
  readonly description?: string;
  readonly security?: ReadonlyArray<AsyncAPISecurityScheme | AsyncAPIReference>;
  readonly tags?: ReadonlyArray<AsyncAPITag>;
  readonly externalDocs?: AsyncAPIExternalDocs | AsyncAPIReference;
  readonly bindings?: Readonly<Record<string, unknown>>;
  readonly traits?: ReadonlyArray<unknown>;
  readonly messages?: ReadonlyArray<AsyncAPIReference>;
  readonly reply?: AsyncAPIOperationReply | AsyncAPIReference;
  readonly "x-effect-rpc"?: EffectRpcExtension;
}

/**
 * The document's reusable objects.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPIComponents {
  readonly schemas?: Readonly<Record<string, AsyncAPISchema>>;
  readonly servers?: Readonly<Record<string, AsyncAPIServer | AsyncAPIReference>>;
  readonly channels?: Readonly<Record<string, AsyncAPIChannel | AsyncAPIReference>>;
  readonly operations?: Readonly<Record<string, AsyncAPIOperation | AsyncAPIReference>>;
  readonly messages?: Readonly<Record<string, AsyncAPIMessage | AsyncAPIReference>>;
  readonly securitySchemes?: Readonly<Record<string, AsyncAPISecurityScheme | AsyncAPIReference>>;
  readonly serverVariables?: Readonly<Record<string, AsyncAPIServerVariable | AsyncAPIReference>>;
  readonly parameters?: Readonly<Record<string, AsyncAPIParameter | AsyncAPIReference>>;
  readonly correlationIds?: Readonly<Record<string, AsyncAPICorrelationId | AsyncAPIReference>>;
  readonly replies?: Readonly<Record<string, AsyncAPIOperationReply | AsyncAPIReference>>;
  readonly externalDocs?: Readonly<Record<string, AsyncAPIExternalDocs | AsyncAPIReference>>;
  readonly tags?: Readonly<Record<string, AsyncAPITag | AsyncAPIReference>>;
  readonly [key: string]: unknown;
}

/**
 * An AsyncAPI 3 document.
 *
 * @since 0.5.0
 * @category models
 */
export interface AsyncAPISpec {
  readonly asyncapi: string;
  readonly id?: string;
  readonly info: AsyncAPIInfo;
  readonly servers?: Readonly<Record<string, AsyncAPIServer | AsyncAPIReference>>;
  readonly defaultContentType?: string;
  readonly channels?: Readonly<Record<string, AsyncAPIChannel | AsyncAPIReference>>;
  readonly operations?: Readonly<Record<string, AsyncAPIOperation | AsyncAPIReference>>;
  readonly components?: AsyncAPIComponents;
}

// ── Annotations ────────────────────────────────────────────────────────

/**
 * Annotation for an RPC operation's title, or a group default.
 *
 * @since 0.5.0
 * @category annotations
 */
export class Title extends Context.Service<Title, string>()(
  "@thomasfosterau/effect-ext/AsyncApi/Title",
) {}

/**
 * Annotation for an RPC operation's summary, or a group default.
 *
 * @since 0.5.0
 * @category annotations
 */
export class Summary extends Context.Service<Summary, string>()(
  "@thomasfosterau/effect-ext/AsyncApi/Summary",
) {}

/**
 * Annotation for an RPC operation's description, or a group default.
 *
 * @since 0.5.0
 * @category annotations
 */
export class Description extends Context.Service<Description, string>()(
  "@thomasfosterau/effect-ext/AsyncApi/Description",
) {}

/**
 * Annotation for an RPC operation's tags; a method's list replaces its group's.
 *
 * @since 0.5.0
 * @category annotations
 */
export class Tags extends Context.Service<Tags, ReadonlyArray<AsyncAPITag>>()(
  "@thomasfosterau/effect-ext/AsyncApi/Tags",
) {}

/**
 * Annotation for an RPC operation's external documentation, or a group default.
 *
 * @since 0.5.0
 * @category annotations
 */
export class ExternalDocs extends Context.Service<ExternalDocs, AsyncAPIExternalDocs>()(
  "@thomasfosterau/effect-ext/AsyncApi/ExternalDocs",
) {}

/**
 * Annotation that leaves an RPC out of the generated document.
 *
 * @since 0.5.0
 * @category annotations
 */
export class Exclude extends Context.Service<Exclude, boolean>()(
  "@thomasfosterau/effect-ext/AsyncApi/Exclude",
) {}

/**
 * The documentation {@link annotations} sets.
 *
 * @since 0.5.0
 * @category models
 */
export interface Annotations {
  readonly title?: string;
  readonly summary?: string;
  readonly description?: string;
  readonly tags?: ReadonlyArray<AsyncAPITag>;
  readonly externalDocs?: AsyncAPIExternalDocs;
  readonly exclude?: boolean;
}

/**
 * Builds a `Context` of AsyncAPI annotations, for `Rpc.annotateMerge` or
 * `RpcGroup.annotateMerge`. Absent members are left out, so a method can
 * override a group default with an empty list or `false`.
 *
 * @example
 * ```ts
 * import { Rpc, RpcGroup } from "effect/rpc";
 * import { AsyncApi } from "@thomasfosterau/effect-ext";
 *
 * const group = RpcGroup.make(
 *   Rpc.make("Ping").annotateMerge(AsyncApi.annotations({ summary: "Check availability" })),
 * );
 * const spec = AsyncApi.fromRpcGroup(group, { info: { title: "Health", version: "1.0.0" } });
 * spec.operations?.Ping; // → { action: "receive", summary: "Check availability", … }
 * ```
 *
 * @since 0.5.0
 * @category annotations
 */
export const annotations = (options: Annotations): Context.Context<never> =>
  Context.empty().pipe(
    addSome(Title, Option.fromUndefinedOr(options.title)),
    addSome(Summary, Option.fromUndefinedOr(options.summary)),
    addSome(Description, Option.fromUndefinedOr(options.description)),
    addSome(Tags, Option.fromUndefinedOr(options.tags)),
    addSome(ExternalDocs, Option.fromUndefinedOr(options.externalDocs)),
    addSome(Exclude, Option.fromUndefinedOr(options.exclude)),
  );

const addSome =
  <I, S>(key: Context.Key<I, S>, value: Option.Option<S>) =>
  (context: Context.Context<never>): Context.Context<never> =>
    Option.match(value, {
      onNone: () => context,
      onSome: (service) => Context.add(context, key, service),
    });

const operationDocs = (
  context: Context.Context<never>,
): Pick<AsyncAPIOperation, "title" | "summary" | "description" | "tags" | "externalDocs"> => ({
  ...Record.getSomes({
    title: Context.getOption(context, Title),
    summary: Context.getOption(context, Summary),
    description: Context.getOption(context, Description),
  }),
  ...Option.match(Context.getOption(context, Tags), {
    onNone: () => ({}),
    onSome: (tags) => ({ tags }),
  }),
  ...Option.match(Context.getOption(context, ExternalDocs), {
    onNone: () => ({}),
    onSome: (externalDocs) => ({ externalDocs }),
  }),
});

// ── Building documents ─────────────────────────────────────────────────

/**
 * What every generator takes besides its contract.
 *
 * @since 0.5.0
 * @category models
 */
export interface DocumentOptions {
  readonly info: AsyncAPIInfo;
  readonly id?: string;
  readonly servers?: Readonly<Record<string, AsyncAPIServer>>;
}

/**
 * The options {@link fromRpcGroup} takes.
 *
 * @since 0.5.0
 * @category models
 */
export interface FromRpcGroupOptions extends DocumentOptions {
  /**
   * The channel the protocol runs on: its key (`rpc` when omitted), its
   * address (`/rpc` when omitted, the socket's path) and its documentation.
   */
  readonly channel?: {
    readonly id?: string;
    readonly address?: string;
    readonly title?: string;
    readonly summary?: string;
    readonly description?: string;
  };
}

const ref = ($ref: string): AsyncAPIReference => ({ $ref });

const RequestId = Schema.Union([Schema.String, Schema.Finite]);

/** A document under construction: compiles every schema in one batch at the end. */
const makeBuilder = () => {
  const pending: Array<Schema.Top> = [];
  const register = (schema: Schema.Top): number => pending.push(schema) - 1;
  const messageKey = keyAllocator();
  return { register, messageKey, compile: () => compileSchemas(pending) };
};

const isVoid = (schema: Schema.Top): boolean =>
  SchemaAST.isVoid(schema.ast) || SchemaAST.isUndefined(schema.ast);

/**
 * Describes an `RpcGroup` served over a socket with Effect's RPC protocol
 * and a JSON serialization (`RpcSerialization.json` per WebSocket frame, or
 * `ndjson`): one channel carrying every protocol message.
 *
 * Each RPC is a `receive` operation keyed by its tag, whose message is the
 * `Request` envelope and whose `reply` lists its `Chunk` (streams only) and
 * `Exit` envelopes, correlated by `id` / `requestId`. The keep-alive,
 * acknowledgement, interruption, end-of-input and defect messages are
 * operations of their own, under `effect.rpc.*` keys. Every RPC operation
 * carries `x-effect-rpc`, which the AsyncAPI generator reads to rebuild the
 * group. Middleware failures are part of each `Exit`'s error schema.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import { Rpc, RpcGroup } from "effect/rpc";
 * import { AsyncApi } from "@thomasfosterau/effect-ext";
 *
 * const User = Schema.Struct({ id: Schema.String, name: Schema.String }).annotate({ identifier: "User" });
 * const Users = RpcGroup.make(
 *   Rpc.make("GetUser", { payload: { id: Schema.String }, success: User }),
 *   Rpc.make("WatchUsers", { success: User, stream: true }),
 * );
 *
 * const spec = AsyncApi.fromRpcGroup(Users, {
 *   info: { title: "Users", version: "1.0.0" },
 *   servers: { production: { host: "api.example.com", protocol: "wss" } },
 * });
 * Object.keys(spec.operations ?? {}); // → ["GetUser", "WatchUsers", "effect.rpc.Ack", …]
 * spec.components?.schemas?.User; // → { type: "object", … }
 * ```
 *
 * @since 0.5.0
 * @category constructors
 */
export const fromRpcGroup = <R extends Rpc.Any>(
  group: RpcGroup.RpcGroup<R>,
  options: FromRpcGroupOptions,
): AsyncAPISpec => {
  const channelId = options.channel?.id ?? "rpc";
  const channelRef = ref(JsonPointer.formatUriFragment(["channels", channelId]));
  const builder = makeBuilder();
  const operationKey = keyAllocator();

  const rpcs = Array.filter(
    Array.filter(Array.fromIterable(group.requests.values()), Rpc.isRpc),
    (rpc) =>
      !Context.getOrElse(Context.merge(group.annotations, rpc.annotations), Exclude, () => false),
  );
  const contracts = Array.map(rpcs, (rpc) => {
    const stream = Option.liftPredicate(rpc.successSchema, RpcSchema.isStreamSchema);
    const item = Option.match(stream, {
      onNone: () => rpc.successSchema,
      onSome: (state) => state.success,
    });
    return {
      rpc,
      key: operationKey(rpc._tag),
      stream,
      request: builder.register(
        Schema.Struct({
          _tag: Schema.tag("Request"),
          id: RequestId,
          tag: Schema.Literal(rpc._tag),
          payload: rpc.payloadSchema,
          headers: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
          discard: Schema.optionalKey(Schema.Literal(true)),
          traceId: Schema.optionalKey(Schema.String),
          spanId: Schema.optionalKey(Schema.String),
          sampled: Schema.optionalKey(Schema.Boolean),
        }),
      ),
      chunk: Option.map(stream, (state) =>
        builder.register(
          Schema.Struct({
            _tag: Schema.tag("Chunk"),
            requestId: RequestId,
            values: Schema.NonEmptyArray(state.success),
          }),
        ),
      ),
      exit: builder.register(
        Schema.Struct({
          _tag: Schema.tag("Exit"),
          requestId: RequestId,
          exit: Rpc.exitSchema(rpc),
        }),
      ),
      payload: isVoid(rpc.payloadSchema)
        ? Option.none()
        : Option.some(builder.register(rpc.payloadSchema)),
      success: isVoid(item) ? Option.none() : Option.some(builder.register(item)),
      error: Option.liftPredicate(
        Option.match(stream, {
          onNone: (): Schema.Top => rpc.errorSchema,
          onSome: (state) => state.error,
        }),
        (error) => !SchemaAST.isNever(error.ast),
      ).pipe(Option.map(builder.register)),
    };
  });
  const protocol = {
    ack: builder.register(Schema.Struct({ _tag: Schema.tag("Ack"), requestId: RequestId })),
    interrupt: builder.register(
      Schema.Struct({ _tag: Schema.tag("Interrupt"), requestId: RequestId }),
    ),
    eof: builder.register(Schema.Struct({ _tag: Schema.tag("Eof") })),
    ping: builder.register(Schema.Struct({ _tag: Schema.tag("Ping") })),
    pong: builder.register(Schema.Struct({ _tag: Schema.tag("Pong") })),
    defect: builder.register(
      Schema.Struct({ _tag: Schema.tag("Defect"), defect: Schema.Defect() }),
    ),
  };
  const compiled = builder.compile();
  const schema = (index: number): JsonSchema.JsonSchema => compiled.schemas[index] ?? {};

  const messages: Record<string, AsyncAPIMessage> = {};
  const channelMessages: Record<string, AsyncAPIReference> = {};
  const addMessage = (preferred: string, message: AsyncAPIMessage): AsyncAPIReference => {
    const key = builder.messageKey(preferred);
    messages[key] = message;
    channelMessages[key] = ref(`#/components/messages/${key}`);
    return ref(`${channelRef.$ref}/messages/${key}`);
  };
  const byId = { location: "$message.payload#/id" };
  const byRequestId = { location: "$message.payload#/requestId" };

  const operations: Record<string, AsyncAPIOperation> = {};
  Array.forEach(contracts, (contract) => {
    const tag = contract.rpc._tag;
    const request = addMessage(`${tag}.Request`, {
      name: `${tag}.Request`,
      title: `${tag} request`,
      payload: schema(contract.request),
      correlationId: byId,
    });
    const chunk = Option.map(contract.chunk, (index) =>
      addMessage(`${tag}.Chunk`, {
        name: `${tag}.Chunk`,
        title: `${tag} stream chunk`,
        payload: schema(index),
        correlationId: byRequestId,
      }),
    );
    const exit = addMessage(`${tag}.Exit`, {
      name: `${tag}.Exit`,
      title: `${tag} result`,
      payload: schema(contract.exit),
      correlationId: byRequestId,
    });
    operations[contract.key] = {
      action: "receive",
      channel: channelRef,
      ...operationDocs(Context.merge(group.annotations, contract.rpc.annotations)),
      messages: [request],
      reply: { channel: channelRef, messages: [...Option.toArray(chunk), exit] },
      "x-effect-rpc": {
        tag,
        stream: Option.isSome(contract.stream),
        ...Record.getSomes({
          payload: Option.map(contract.payload, schema),
          success: Option.map(contract.success, schema),
          error: Option.map(contract.error, schema),
        }),
      },
    };
  });

  const control = (
    key: string,
    action: AsyncAPIOperation["action"],
    message: AsyncAPIMessage,
    description: string,
    reply: Option.Option<AsyncAPIMessage> = Option.none(),
  ) => {
    const sent = addMessage(key, message);
    operations[operationKey(`effect.rpc.${key}`)] = {
      action,
      channel: channelRef,
      description,
      messages: [sent],
      ...Option.match(reply, {
        onNone: () => ({}),
        onSome: (replyMessage) => ({
          reply: {
            channel: channelRef,
            messages: [addMessage(replyMessage.name ?? `${key}.Reply`, replyMessage)],
          },
        }),
      }),
    };
  };
  if (Array.some(contracts, (contract) => Option.isSome(contract.stream))) {
    control(
      "Ack",
      "receive",
      { name: "Ack", payload: schema(protocol.ack), correlationId: byRequestId },
      "Acknowledges a stream chunk, when the client enables acknowledgements.",
    );
  }
  control(
    "Interrupt",
    "receive",
    { name: "Interrupt", payload: schema(protocol.interrupt), correlationId: byRequestId },
    "Interrupts an in-flight request.",
  );
  control(
    "Eof",
    "receive",
    { name: "Eof", payload: schema(protocol.eof) },
    "Ends the client's input.",
  );
  control(
    "Ping",
    "receive",
    { name: "Ping", payload: schema(protocol.ping) },
    "Keeps the connection alive; the server answers with a Pong.",
    Option.some({ name: "Pong", payload: schema(protocol.pong) }),
  );
  control(
    "Defect",
    "send",
    { name: "Defect", payload: schema(protocol.defect) },
    "Reports a protocol-level defect that ends the connection.",
  );

  const channel: AsyncAPIChannel = {
    address: options.channel?.address ?? "/rpc",
    ...Record.getSomes({
      title: Option.fromUndefinedOr(options.channel?.title),
      summary: Option.fromUndefinedOr(options.channel?.summary),
      description: Option.fromUndefinedOr(options.channel?.description),
    }),
    messages: channelMessages,
  };
  return document(options, { [channelId]: channel }, operations, {
    ...sharedSchemas(compiled.components),
    messages,
  });
};

const document = (
  options: DocumentOptions,
  channels: Readonly<Record<string, AsyncAPIChannel>>,
  operations: Readonly<Record<string, AsyncAPIOperation>>,
  components: AsyncAPIComponents,
): AsyncAPISpec => ({
  asyncapi: ASYNCAPI_VERSION,
  ...Record.getSomes({ id: Option.fromUndefinedOr(options.id) }),
  info: options.info,
  ...Option.match(Option.fromUndefinedOr(options.servers), {
    onNone: () => ({}),
    onSome: (servers) => ({ servers }),
  }),
  defaultContentType: "application/json",
  channels,
  operations,
  components,
});

/** `components.schemas`, left out when nothing is shared. */
const sharedSchemas = (
  schemas: Readonly<Record<string, JsonSchema.JsonSchema>>,
): Pick<AsyncAPIComponents, "schemas"> => (Record.isEmptyRecord(schemas) ? {} : { schemas });

/**
 * A schema's members when it is a union decoded member by member, else the
 * schema itself; `Never` (a side that sends nothing) has none.
 */
const members = (schema: Schema.Top): ReadonlyArray<Schema.Top> =>
  SchemaAST.isNever(schema.ast)
    ? []
    : SchemaAST.isUnion(schema.ast) && schema.ast.encoding === undefined
      ? Array.map(schema.ast.types, (ast) => Schema.make(ast))
      : [schema];

/**
 * Describes `SocketApi` endpoints: a channel per API (keyed by its name,
 * at its address), each union member of its message schemas a message of
 * its own (named by its `identifier` annotation, else its `_tag` / `type`
 * literal), and two operations per channel: `<name>.receive` for what
 * clients send and `<name>.send` for what the server sends.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import { AsyncApi, SocketApi } from "@thomasfosterau/effect-ext";
 *
 * class Say extends Schema.TaggedClass<Say>()("Say", { text: Schema.String }) {}
 * class Leave extends Schema.TaggedClass<Leave>()("Leave", {}) {}
 * class Said extends Schema.TaggedClass<Said>()("Said", { from: Schema.String, text: Schema.String }) {}
 *
 * const Chat = SocketApi.make("chat", { client: Schema.Union([Say, Leave]), server: Said });
 * const spec = AsyncApi.fromSocketApi([Chat], { info: { title: "Chat", version: "1.0.0" } });
 *
 * Object.keys(spec.components?.messages ?? {}); // → ["Say", "Leave", "Said"]
 * Object.keys(spec.operations ?? {}); // → ["chat.receive", "chat.send"]
 * ```
 *
 * @since 0.5.0
 * @category constructors
 */
export const fromSocketApi = (
  apis: ReadonlyArray<SocketApi.Any>,
  options: DocumentOptions,
): AsyncAPISpec => {
  const builder = makeBuilder();
  const channelKey = keyAllocator();
  const operationKey = keyAllocator();
  const side = (schema: Schema.Top) =>
    Array.map(members(schema), (member) => ({ member, index: builder.register(member) }));
  const endpoints = Array.map(apis, (api) => ({
    api,
    id: channelKey(api.name),
    client: side(api.client),
    server: side(api.server),
  }));
  const compiled = builder.compile();
  const messages: Record<string, AsyncAPIMessage> = {};
  const channels: Record<string, AsyncAPIChannel> = {};
  const operations: Record<string, AsyncAPIOperation> = {};

  Array.forEach(endpoints, ({ api, id, client, server }) => {
    const channelRef = ref(JsonPointer.formatUriFragment(["channels", id]));
    const channelMessages: Record<string, AsyncAPIReference> = {};
    const describe = (
      entries: ReadonlyArray<{ readonly member: Schema.Top; readonly index: number }>,
      fallback: string,
    ) =>
      Array.map(entries, ({ member, index }, position) => {
        const payload = compiled.schemas[index] ?? {};
        const name = Option.getOrElse(
          Option.orElse(Option.fromUndefinedOr(SchemaAST.resolveIdentifier(member.ast)), () =>
            discriminant(payload, compiled.components),
          ),
          () => (entries.length === 1 ? fallback : `${fallback}${position + 1}`),
        );
        const key = builder.messageKey(name);
        messages[key] = {
          name,
          payload,
          ...Record.getSomes({
            title: Option.fromUndefinedOr(SchemaAST.resolveTitle(member.ast)),
            description: Option.fromUndefinedOr(SchemaAST.resolveDescription(member.ast)),
          }),
        };
        channelMessages[key] = ref(`#/components/messages/${key}`);
        return ref(`${channelRef.$ref}/messages/${key}`);
      });
    const received = describe(client, `${api.name}.ClientMessage`);
    const sent = describe(server, `${api.name}.ServerMessage`);
    channels[id] = { address: api.address, ...api.docs, messages: channelMessages };
    operations[operationKey(`${api.name}.receive`)] = {
      action: "receive",
      channel: channelRef,
      summary: "Messages clients send",
      messages: received,
    };
    operations[operationKey(`${api.name}.send`)] = {
      action: "send",
      channel: channelRef,
      summary: "Messages the server sends",
      messages: sent,
    };
  });

  return document(options, channels, operations, {
    ...sharedSchemas(compiled.components),
    messages,
  });
};

/**
 * Returns `true` for a `{ $ref }` object.
 *
 * @example
 * ```ts
 * import { AsyncApi } from "@thomasfosterau/effect-ext";
 *
 * AsyncApi.isReference({ $ref: "#/components/messages/Ping" }); // → true
 * ```
 *
 * @since 0.5.0
 * @category guards
 */
export const isReference = (input: unknown): input is AsyncAPIReference =>
  Predicate.hasProperty(input, "$ref") && Predicate.isString(input.$ref);
