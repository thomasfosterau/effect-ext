/**
 * Generates Effect source from an AsyncAPI 3 document, as
 * `@effect/openapi-generator` does from OpenAPI: `Schema` declarations for
 * every component schema and message payload, plus, by format,
 * `@thomasfosterau/effect-ext` `SocketApi` contracts for its channels or the
 * Effect `RpcGroup` its `x-effect-rpc` operations describe (documents from
 * `AsyncApi.fromRpcGroup`).
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Codegen from "effect/Codegen";
import * as Effect from "effect/Effect";
import * as JsonPointer from "effect/JsonPointer";
import type * as JsonSchema from "effect/JsonSchema";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import {
  type ChannelModel,
  DocumentError,
  GeneratorDefect,
  type MessageModel,
  readDocument,
  type RpcModel,
} from "./internal/document.ts";
import { toRepresentations } from "./internal/schemas.ts";

/**
 * What to generate besides the schemas:
 *
 * - `schema`: `Schema` declarations only.
 * - `socketapi`: a `SocketApi` per channel; its `client` messages are the
 *   ones the application receives, its `server` messages the ones it sends.
 * - `rpc`: an `RpcGroup` of the operations that carry `x-effect-rpc`.
 *
 * @since 0.1.0
 * @category models
 */
export type Format = "schema" | "socketapi" | "rpc";

/**
 * The formats {@link generate} accepts.
 *
 * @since 0.1.0
 * @category constants
 */
export const formats: ReadonlyArray<Format> = ["schema", "socketapi", "rpc"];

/**
 * The options {@link generate} takes.
 *
 * @since 0.1.0
 * @category models
 */
export interface GenerateOptions {
  /** `socketapi` when omitted. */
  readonly format?: Format;
  /** The `RpcGroup`'s name in the `rpc` format; `Rpcs` when omitted. */
  readonly name?: string;
}

/**
 * The generated module's source, and what the generator had to approximate.
 *
 * @since 0.1.0
 * @category models
 */
export interface Generated {
  readonly source: string;
  readonly warnings: ReadonlyArray<string>;
}

/**
 * A document the generator cannot read or generate from.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { AsyncApiGenerator } from "@thomasfosterau/effect-asyncapi-generator";
 *
 * const program = AsyncApiGenerator.generate({ asyncapi: "2.6.0" }).pipe(
 *   Effect.catchTag("AsyncApiGeneratorError", (error) => Effect.succeed(error.message)),
 * );
 * ```
 *
 * @since 0.1.0
 * @category errors
 */
export class AsyncApiGeneratorError extends Schema.TaggedError<
  AsyncApiGeneratorError,
  { readonly brand: unique symbol }
>()("AsyncApiGeneratorError", { message: Schema.String }) {}

/** A PascalCase identifier from a channel, message or schema key. */
const pascal = (key: string): string => {
  const name = Array.map(
    Array.filter(key.split(/[^\p{L}\p{N}]+/u), String.isNonEmpty),
    (part) => part.charAt(0).toUpperCase() + part.slice(1),
  ).join("");
  return name === "" ? "Anonymous" : /^\p{N}/u.test(name) ? `_${name}` : name;
};

/** The first of `name`, `name2`, `name3`, … that `taken` does not hold. */
const freeName = (taken: ReadonlyArray<string>, preferred: string, suffix = 1): string => {
  const name = suffix === 1 ? preferred : `${preferred}${suffix}`;
  return Array.contains(taken, name) ? freeName(taken, preferred, suffix + 1) : name;
};

/** Allocates names unique among one module's schema roots. */
const nameAllocator = (): ((preferred: string) => string) => {
  const taken: Array<string> = [];
  return (preferred) => {
    const name = freeName(taken, preferred);
    taken.push(name);
    return name;
  };
};

const componentRef = (key: string): JsonSchema.JsonSchema => ({
  $ref: JsonPointer.formatUriFragment(["components", "schemas", key]),
});

const withDoc = (
  description: Option.Option<string>,
  fragment: Codegen.Fragment,
): ReadonlyArray<Codegen.Fragment> =>
  Option.match(description, {
    onNone: () => [fragment],
    onSome: (text) => [Codegen.code`${Codegen.docComment(text)}${fragment}`],
  });

/**
 * `text` as a string literal for a `//` comment. U+2028 and U+2029 may stand
 * in a string literal, but they end a line, and so the comment.
 */
const commentLiteral = (text: string): string =>
  Codegen.literal(text).replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");

const SchemaNs = Codegen.importNamespace("effect/Schema", "Schema");
const SocketApiNs = Codegen.importNamespace("@thomasfosterau/effect-ext/SocketApi", "SocketApi");
const RpcNs = Codegen.importNamespace("effect/rpc/Rpc", "Rpc");
const RpcGroupNs = Codegen.importNamespace("effect/rpc/RpcGroup", "RpcGroup");

const generateSync = (spec: unknown, options: GenerateOptions): Generated => {
  const model = readDocument(spec);
  const format = options.format ?? "socketapi";
  const warnings = [...model.warnings];
  const name = nameAllocator();

  // Every component schema is a root of its own, so each gets a declaration.
  const roots: Array<readonly [string, JsonSchema.JsonSchema]> = Array.map(
    Record.keys(model.schemas),
    (key) => [name(pascal(key)), componentRef(key)] as const,
  );
  const root = (preferred: string, schema: JsonSchema.JsonSchema): string => {
    const allocated = name(pascal(preferred));
    roots.push([allocated, schema]);
    return allocated;
  };
  const messageNames: ReadonlyArray<readonly [MessageModel, string]> =
    format === "rpc"
      ? []
      : Array.map(model.messages, (message) => [message, root(message.name, message.payload)]);
  const rpcNames = Array.map(model.rpcs, (rpc) => ({
    rpc,
    payload: Option.map(rpc.payload, (schema) => root(`${rpc.tag}Payload`, schema)),
    success: Option.map(rpc.success, (schema) => root(`${rpc.tag}Success`, schema)),
    error: Option.map(rpc.error, (schema) => root(`${rpc.tag}Error`, schema)),
  }));
  if (format === "rpc" && Array.isReadonlyArrayEmpty(rpcNames)) {
    throw new DocumentError({
      message:
        "the document has no operation with `x-effect-rpc`; generate with --format socketapi instead",
    });
  }

  const module = new Codegen.Module();
  const representations = toRepresentations(roots, model.schemas);
  const bindings = module.addSchemas(representations.schemas, {
    references: representations.references,
  });
  const binding = (declared: string): Codegen.DeclarationBinding => {
    const found = bindings.get(declared);
    // Every declared root was passed to `addSchemas`, so a miss is a bug here.
    if (found === undefined) {
      throw new GeneratorDefect({ message: `schema ${declared} was not generated` });
    }
    return found;
  };

  if (format === "socketapi") {
    Array.forEach(model.channels, (channel) =>
      declareSocketApi(module, channel, messageNames, binding, warnings),
    );
  }
  if (format === "rpc") {
    const group = module.declare(options.name ?? "Rpcs");
    const used: Array<Codegen.Binding> = [];
    const use = (declared: Option.Option<string>) =>
      Option.map(declared, (text) => {
        const declarationBinding = binding(text);
        used.push(declarationBinding);
        return declarationBinding;
      });
    const rpcs = Array.map(rpcNames, (entry) =>
      rpcFragment(entry.rpc, use(entry.payload), use(entry.success), use(entry.error)),
    );
    module.define(
      group,
      withDoc(
        model.description,
        Codegen.code`export const ${group} = ${RpcGroupNs}.make(${Codegen.indent(Codegen.code`\n${Codegen.join(rpcs, ",\n")}`)}\n)`,
      ),
      used,
    );
  }

  const header = `// Generated by asyncapigen from ${commentLiteral(model.title)}. Do not edit by hand.\n\n`;
  return { source: header + module.print(), warnings };
};

const declareSocketApi = (
  module: Codegen.Module,
  channel: ChannelModel,
  messageNames: ReadonlyArray<readonly [MessageModel, string]>,
  binding: (declared: string) => Codegen.DeclarationBinding,
  warnings: Array<string>,
): void => {
  if (Array.isReadonlyArrayEmpty(channel.received) && Array.isReadonlyArrayEmpty(channel.sent)) {
    warnings.push(
      `channel ${channel.id}: no operation sends or receives on it, so it has no SocketApi`,
    );
    return;
  }
  const used: Array<Codegen.Binding> = [];
  const side = (messages: ReadonlyArray<MessageModel>): Codegen.Fragment => {
    const members = Array.getSomes(
      Array.map(messages, (message) =>
        Option.map(
          Array.findFirst(messageNames, ([named]) => named === message),
          ([, declared]) => {
            const declarationBinding = binding(declared);
            used.push(declarationBinding);
            return declarationBinding;
          },
        ),
      ),
    );
    return Array.match(members, {
      onEmpty: () => Codegen.code`${SchemaNs}.Never`,
      onNonEmpty: (nonEmpty) =>
        nonEmpty.length === 1
          ? Codegen.code`${nonEmpty[0]}`
          : Codegen.code`${SchemaNs}.Union([${Codegen.join(nonEmpty, ", ")}])`,
    });
  };
  const declared = module.declare(pascal(channel.id));
  const fields = [
    ...Option.toArray(
      Option.map(channel.address, (address) => Codegen.code`address: ${Codegen.literal(address)}`),
    ),
    Codegen.code`client: ${side(channel.received)}`,
    Codegen.code`server: ${side(channel.sent)}`,
    ...Option.toArray(
      Option.map(
        channel.description,
        (description) => Codegen.code`description: ${Codegen.literal(description)}`,
      ),
    ),
  ];
  module.define(
    declared,
    withDoc(
      channel.description,
      Codegen.code`export const ${declared} = ${SocketApiNs}.make(${Codegen.literal(channel.id)}, {${Codegen.indent(Codegen.code`\n${Codegen.join(fields, ",\n")}`)}\n})`,
    ),
    used,
  );
};

const rpcFragment = (
  rpc: RpcModel,
  payload: Option.Option<Codegen.Binding>,
  success: Option.Option<Codegen.Binding>,
  error: Option.Option<Codegen.Binding>,
): Codegen.Fragment => {
  const fields = [
    ...Option.toArray(Option.map(payload, (binding) => Codegen.code`payload: ${binding}`)),
    ...Option.toArray(Option.map(success, (binding) => Codegen.code`success: ${binding}`)),
    ...Option.toArray(Option.map(error, (binding) => Codegen.code`error: ${binding}`)),
    ...(rpc.stream ? [Codegen.code`stream: true`] : []),
  ];
  return Array.match(fields, {
    onEmpty: () => Codegen.code`${RpcNs}.make(${Codegen.literal(rpc.tag)})`,
    onNonEmpty: (nonEmpty) =>
      Codegen.code`${RpcNs}.make(${Codegen.literal(rpc.tag)}, { ${Codegen.join(nonEmpty, ", ")} })`,
  });
};

/**
 * Generates a TypeScript module from a parsed AsyncAPI 3 document (JSON or
 * YAML, already parsed).
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { AsyncApiGenerator } from "@thomasfosterau/effect-asyncapi-generator";
 *
 * const spec = {
 *   asyncapi: "3.1.0",
 *   info: { title: "Echo", version: "1.0.0" },
 *   channels: {
 *     echo: { address: "/echo", messages: { Text: { payload: { type: "string" } } } },
 *   },
 *   operations: {
 *     receiveText: { action: "receive", channel: { $ref: "#/channels/echo" }, messages: [{ $ref: "#/channels/echo/messages/Text" }] },
 *     sendText: { action: "send", channel: { $ref: "#/channels/echo" }, messages: [{ $ref: "#/channels/echo/messages/Text" }] },
 *   },
 * };
 *
 * const { source } = Effect.runSync(AsyncApiGenerator.generate(spec));
 * source.includes('SocketApi.make("echo"'); // → true
 * ```
 *
 * @since 0.1.0
 * @category generating
 */
export const generate = (
  spec: unknown,
  options: GenerateOptions = {},
): Effect.Effect<Generated, AsyncApiGeneratorError> =>
  // A `DocumentError` is the document's fault and the typed failure; any
  // other throw is a generator bug and stays a defect.
  Effect.sync(() => generateSync(spec, options)).pipe(
    Effect.catchDefect((defect) =>
      defect instanceof DocumentError
        ? Effect.fail(new AsyncApiGeneratorError({ message: defect.message }))
        : Effect.die(defect),
    ),
  );
