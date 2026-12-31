import * as Array from "effect/Array";
import * as JsonPointer from "effect/JsonPointer";
import type * as JsonSchema from "effect/JsonSchema";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/** A document the generator cannot read; its message says where and why. */
export class DocumentError extends Schema.TaggedError<
  DocumentError,
  { readonly brand: unique symbol }
>()("DocumentError", { message: Schema.String }) {}

/** A bug in the generator, never the document's fault: thrown, it stays a defect. */
export class GeneratorDefect extends Schema.TaggedError<
  GeneratorDefect,
  { readonly brand: unique symbol }
>()("GeneratorDefect", { message: Schema.String }) {}

type JsonObject = { readonly [key: string]: unknown };

/** One message, as the generator emits it: a name and a payload schema. */
export interface MessageModel {
  readonly name: string;
  readonly payload: JsonSchema.JsonSchema;
  readonly description: Option.Option<string>;
}

/** One channel and the messages each side sends on it. */
export interface ChannelModel {
  readonly id: string;
  readonly address: Option.Option<string>;
  readonly description: Option.Option<string>;
  /** What the application receives: the messages a client sends. */
  readonly received: ReadonlyArray<MessageModel>;
  /** What the application sends. */
  readonly sent: ReadonlyArray<MessageModel>;
}

/** An operation carrying `x-effect-rpc`. */
export interface RpcModel {
  readonly tag: string;
  readonly stream: boolean;
  readonly payload: Option.Option<JsonSchema.JsonSchema>;
  readonly success: Option.Option<JsonSchema.JsonSchema>;
  readonly error: Option.Option<JsonSchema.JsonSchema>;
  readonly description: Option.Option<string>;
}

/** What the generator reads out of an AsyncAPI 3 document. */
export interface DocumentModel {
  readonly title: string;
  readonly description: Option.Option<string>;
  readonly schemas: Readonly<Record<string, JsonSchema.JsonSchema>>;
  readonly messages: ReadonlyArray<MessageModel>;
  readonly channels: ReadonlyArray<ChannelModel>;
  readonly rpcs: ReadonlyArray<RpcModel>;
  readonly warnings: ReadonlyArray<string>;
}

/** Throws a `DocumentError`; `generate` turns it into its typed failure, and any other throw into a defect. */
export const fail = (message: string): never => {
  throw new DocumentError({ message });
};

const isJsonObject = (input: unknown): input is JsonObject => Predicate.isObject(input);

const stringMember = (object: JsonObject, key: string): Option.Option<string> =>
  Option.filter(Record.get(object, key), Predicate.isString);

const objectMember = (object: JsonObject, key: string): Option.Option<JsonObject> =>
  Option.filter(Record.get(object, key), isJsonObject);

const recordMember = (object: JsonObject, key: string): ReadonlyArray<readonly [string, unknown]> =>
  Option.match(objectMember(object, key), {
    onNone: () => [],
    onSome: (record) => Record.toEntries(record),
  });

const arrayMember = (object: JsonObject, key: string): ReadonlyArray<unknown> =>
  Option.match(Record.get(object, key), {
    onNone: () => [],
    onSome: (value) => (Array.isArray(value) ? value : []),
  });

const decodeFragment = ($ref: string): string =>
  Result.getOrElse(
    Result.try({ try: () => decodeURIComponent($ref), catch: () => undefined }),
    () => fail(`${$ref}: the reference is not a valid URI fragment`),
  );

/**
 * A local reference's tokens. Lenient where `JsonPointer.parseUriFragment` is
 * strict: hand-written documents leave characters such as `{` unencoded.
 */
const referenceTokens = ($ref: string): ReadonlyArray<string> => {
  if (!$ref.startsWith("#/")) fail(`${$ref}: only references within the document are supported`);
  return Array.map(decodeFragment($ref).slice(2).split("/"), JsonPointer.unescapeToken);
};

/** Follows a local JSON Pointer reference (`#/a/b`) through the document. */
const follow = (document: JsonObject, $ref: string): unknown => {
  const root: unknown = document;
  return Array.reduce(referenceTokens($ref), root, (node, token) =>
    isJsonObject(node) && Object.hasOwn(node, token)
      ? node[token]
      : fail(`${$ref}: the reference does not resolve`),
  );
};

/** Appends tokens to a pointer fragment, escaped as `JsonPointer.formatUriFragment` writes them. */
const pointerTo = (pointer: string, ...tokens: ReadonlyArray<string>): string =>
  `${pointer}${JsonPointer.formatUriFragment(tokens).slice(1)}`;

const isReference = (input: unknown): input is { readonly $ref: string } =>
  isJsonObject(input) && Predicate.isString(input.$ref);

/** A resolved value and the JSON Pointer it was found at. */
interface Located {
  readonly value: unknown;
  readonly pointer: string;
}

/**
 * Resolves references until a value that is not one, keeping where it was
 * found: a value reached by several references resolves to one pointer.
 */
const locate = (
  document: JsonObject,
  value: unknown,
  pointer: string,
  seen: ReadonlyArray<string> = [],
): Located => {
  if (!isReference(value)) return { value, pointer };
  if (Array.contains(seen, value.$ref)) fail(`${value.$ref}: the reference is circular`);
  return locate(
    document,
    follow(document, value.$ref),
    // One spelling per place, however the reference wrote it.
    JsonPointer.formatUriFragment(referenceTokens(value.$ref)),
    Array.append(seen, value.$ref),
  );
};

const resolve = (document: JsonObject, value: unknown): unknown =>
  locate(document, value, "#").value;

const componentsSchemasPrefix = "#/components/schemas/";

/** The `schemaFormat`s whose schema is AsyncAPI's own dialect or JSON Schema Draft 07. */
const supportedSchemaFormat =
  /^application\/(vnd\.aai\.asyncapi(\+json|\+yaml)?|schema\+(json|yaml))(;version=[\w.-]+)?$/;

/**
 * A payload's JSON Schema. References into `components.schemas` stay
 * references (they become named declarations); other references resolve.
 */
const payloadSchema = (
  document: JsonObject,
  value: unknown,
  where: string,
  warn: (warning: string) => void,
): JsonSchema.JsonSchema => {
  if (value === undefined) return {};
  if (isReference(value) && value.$ref.startsWith(componentsSchemasPrefix))
    return { $ref: value.$ref };
  const resolved = resolve(document, value);
  if (Predicate.isBoolean(resolved)) return resolved ? {} : { not: {} };
  if (!isJsonObject(resolved)) return fail(`${where}: the schema is not an object`);
  const format = stringMember(resolved, "schemaFormat");
  if (Option.isNone(format)) return resolved;
  if (!supportedSchemaFormat.test(format.value)) {
    warn(
      `${where}: schemaFormat ${format.value} is not supported; the payload is typed as unknown`,
    );
    return {};
  }
  return payloadSchema(
    document,
    Record.get(resolved, "schema").pipe(Option.getOrUndefined),
    where,
    warn,
  );
};

/**
 * Reads an AsyncAPI 3 document (already parsed from JSON or YAML). Throws a
 * {@link DocumentError} for anything it cannot read.
 */
export const readDocument = (input: unknown): DocumentModel => {
  if (!isJsonObject(input)) return fail("the document is not an object");
  const document = input;
  const version = stringMember(document, "asyncapi");
  if (Option.isNone(version)) return fail("the document has no `asyncapi` version");
  if (!version.value.startsWith("3.")) {
    return fail(
      `AsyncAPI ${version.value} is not supported: convert it to 3.x first (for example with \`asyncapi convert\`)`,
    );
  }
  const info = objectMember(document, "info");
  const warnings: Array<string> = [];
  const warn = (warning: string) => {
    warnings.push(warning);
  };

  const components = Option.getOrElse(objectMember(document, "components"), () => ({}));
  const schemas = Record.fromEntries(
    Array.map(recordMember(components, "schemas"), ([key, value]) => [
      key,
      payloadSchema(document, value, `components.schemas.${key}`, warn),
    ]),
  );

  // Messages by where they resolve to, so a message reached through a
  // channel, an operation and `components.messages` is emitted once.
  const messages: Record<string, MessageModel> = {};
  const message = (value: unknown, key: string, pointer: string): MessageModel => {
    const located = locate(document, value, pointer);
    return Option.getOrElse(Record.get(messages, located.pointer), () => {
      const resolved = located.value;
      if (!isJsonObject(resolved)) return fail(`message ${key}: the message is not an object`);
      const model: MessageModel = {
        name: Option.getOrElse(stringMember(resolved, "name"), () => key),
        payload: payloadSchema(
          document,
          Option.getOrUndefined(Record.get(resolved, "payload")),
          `message ${key}`,
          warn,
        ),
        description: Option.orElse(stringMember(resolved, "description"), () =>
          stringMember(resolved, "summary"),
        ),
      };
      messages[located.pointer] = model;
      return model;
    });
  };
  Array.forEach(recordMember(components, "messages"), ([key, value]) =>
    message(value, key, pointerTo("#", "components", "messages", key)),
  );

  interface ChannelState {
    readonly id: string;
    readonly channel: JsonObject;
    readonly received: Array<MessageModel>;
    readonly sent: Array<MessageModel>;
  }
  const channels: Record<string, ChannelState> = {};
  Array.forEach(recordMember(document, "channels"), ([id, value]) => {
    const located = locate(document, value, pointerTo("#", "channels", id));
    const channel = located.value;
    if (!isJsonObject(channel)) return fail(`channel ${id}: the channel is not an object`);
    Array.forEach(recordMember(channel, "messages"), ([key, message_]) =>
      message(message_, key, pointerTo(located.pointer, "messages", key)),
    );
    channels[located.pointer] = { id, channel, received: [], sent: [] };
    return undefined;
  });

  const rpcs: Array<RpcModel> = [];
  Array.forEach(recordMember(document, "operations"), ([id, value]) => {
    const operation = resolve(document, value);
    if (!isJsonObject(operation)) return fail(`operation ${id}: the operation is not an object`);
    const action = stringMember(operation, "action");
    const channelPointer = locate(
      document,
      Option.getOrUndefined(Record.get(operation, "channel")),
      pointerTo("#", "operations", id, "channel"),
    ).pointer;
    const state = Option.getOrElse(Record.get(channels, channelPointer), () =>
      fail(`operation ${id}: its channel is not one of the document's channels`),
    );
    const operationMessages = Array.map(arrayMember(operation, "messages"), (value_, index) =>
      message(
        value_,
        `${id}.${index}`,
        pointerTo("#", "operations", id, "messages", String(index)),
      ),
    );
    const side = Option.contains(action, "send") ? state.sent : state.received;
    Array.forEach(operationMessages, (model) => {
      if (!Array.contains(side, model)) side.push(model);
    });
    Option.map(objectMember(operation, "x-effect-rpc"), (rpc) => {
      const schema = (key: string) =>
        Option.map(objectMember(rpc, key), (js) =>
          payloadSchema(document, js, `operation ${id} x-effect-rpc.${key}`, warn),
        );
      rpcs.push({
        tag: Option.getOrElse(stringMember(rpc, "tag"), () => id),
        stream: Option.contains(Record.get(rpc, "stream"), true),
        payload: schema("payload"),
        success: schema("success"),
        error: schema("error"),
        description: Option.orElse(stringMember(operation, "description"), () =>
          stringMember(operation, "summary"),
        ),
      });
    });
    return undefined;
  });

  return {
    title: Option.getOrElse(
      Option.flatMap(info, (jsonObject) => stringMember(jsonObject, "title")),
      () => "AsyncApi",
    ),
    description: Option.flatMap(info, (jsonObject) => stringMember(jsonObject, "description")),
    schemas,
    messages: Record.values(messages),
    channels: Array.map(Record.values(channels), ({ id, channel, received, sent }) => ({
      id,
      address: stringMember(channel, "address"),
      description: Option.orElse(stringMember(channel, "description"), () =>
        stringMember(channel, "summary"),
      ),
      received,
      sent,
    })),
    rpcs,
    warnings,
  };
};
