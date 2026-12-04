import * as Arr from "effect/Array";
import * as JsonSchema from "effect/JsonSchema";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaRepresentation from "effect/SchemaRepresentation";

/** The prefix of every reference into a document's shared schemas. */
const componentsSchemasPrefix = "#/components/schemas/";

/**
 * A batch of schemas compiled together, so that every root shares one set of
 * named definitions under `#/components/schemas/`.
 */
export interface Compiled {
  readonly schemas: ReadonlyArray<JsonSchema.JsonSchema>;
  readonly components: Readonly<Record<string, JsonSchema.JsonSchema>>;
}

/**
 * Compiles the canonical JSON encoding of each schema (`Schema.toCodecJson`,
 * the codec Effect's RPC serializations and `SocketApi` put on the wire) to
 * the JSON Schema Draft 07 dialect AsyncAPI's Schema Object extends. Objects
 * are closed (`additionalProperties: false`), matching OpenRPC's output.
 */
export const compileSchemas = (schemas: ReadonlyArray<Schema.Top>): Compiled =>
  Arr.match(schemas, {
    onEmpty: () => ({ schemas: [], components: {} }),
    onNonEmpty: (nonEmpty) => {
      const multi = SchemaRepresentation.toJsonSchemaMultiDocument(
        SchemaRepresentation.toRepresentations(
          Arr.map(nonEmpty, (schema) => Schema.toCodecJson(schema).ast),
        ),
        { onExcessProperty: "error" },
      );
      // Relocate the definitions to `#/components/schemas/` (sanitising
      // their keys) while still Draft 2020-12, then lower to Draft 07.
      const relocated = JsonSchema.toMultiDocumentOpenApi3_1(multi);
      const draft07 = JsonSchema.toDocumentDraft07({
        dialect: "draft-2020-12",
        schema: { anyOf: relocated.schemas },
        definitions: relocated.definitions,
      });
      return shortenEncodedNames(
        dedupe({
          schemas: Arr.isArray(draft07.schema.anyOf)
            ? Arr.filter(draft07.schema.anyOf, P.isObject)
            : [],
          components: draft07.definitions,
        }),
      );
    },
  });

/** Keywords whose values are data, not schemas, so a `$ref` inside them is not a reference. */
const dataKeywords: ReadonlyArray<string> = ["const", "enum", "default", "examples"];

const rewriteRefs = (value: unknown, rename: Readonly<Record<string, string>>): unknown => {
  if (Arr.isArray(value)) return Arr.map(value, (item) => rewriteRefs(item, rename));
  if (!P.isObject(value)) return value;
  return R.map(value, (member, key) => {
    if (key === "$ref" && P.isString(member) && member.startsWith(componentsSchemasPrefix)) {
      return Option.match(R.get(rename, member.slice(componentsSchemasPrefix.length)), {
        onNone: () => member,
        onSome: (target) => `${componentsSchemasPrefix}${target}`,
      });
    }
    return Arr.contains(dataKeywords, key) ? member : rewriteRefs(member, rename);
  });
};

const asSchema = (value: unknown): JsonSchema.JsonSchema => (P.isObject(value) ? value : {});

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * Merges definitions that compile to the same schema. Each
 * `Schema.toCodecJson` derivation builds fresh nodes for transformations, so
 * a schema shared by several roots can come out as `User` and `User_1`.
 * Repeats until no two definitions are equal, since merging two may make
 * the definitions that reference them equal too.
 */
const dedupe = (compiled: Compiled): Compiled => {
  const { rename: renamed } = Arr.reduce(
    R.toEntries(compiled.components),
    { first: R.empty<string, string>(), rename: R.empty<string, string>() },
    ({ first, rename }, [key, schema]) => {
      const text = encodeJson(schema);
      return Option.match(R.get(first, text), {
        onNone: () => ({ first: R.set(first, text, key), rename }),
        onSome: (existing) => ({ first, rename: R.set(rename, key, existing) }),
      });
    },
  );
  if (R.isEmptyRecord(renamed)) return compiled;
  return dedupe({
    schemas: Arr.map(compiled.schemas, (schema) => asSchema(rewriteRefs(schema, renamed))),
    components: R.map(
      R.filter(compiled.components, (_, key) => !R.has(renamed, key)),
      (schema) => asSchema(rewriteRefs(schema, renamed)),
    ),
  });
};

const encodedSuffix = "Encoded";

/**
 * Names a class's wire shape after the class: Effect names the encoded side
 * of `User` `UserEncoded`, but a document describes only the wire, so it is
 * `User` there, unless that key is taken.
 */
const shortenEncodedNames = (compiled: Compiled): Compiled => {
  const rename = R.fromEntries(
    Arr.filterMap(R.keys(compiled.components), (key) => {
      const short = key.slice(0, -encodedSuffix.length);
      return key.endsWith(encodedSuffix) && short !== "" && !R.has(compiled.components, short)
        ? Result.succeed([key, short] as const)
        : Result.failVoid;
    }),
  );
  return R.isEmptyRecord(rename)
    ? compiled
    : {
        schemas: Arr.map(compiled.schemas, (schema) => asSchema(rewriteRefs(schema, rename))),
        components: R.fromEntries(
          Arr.map(R.toEntries(compiled.components), ([key, schema]) => [
            Option.getOrElse(R.get(rename, key), () => key),
            asSchema(rewriteRefs(schema, rename)),
          ]),
        ),
      };
};

/** Follows `$ref`s into `components` until a schema that is not one. */
export const resolveSchema = (
  schema: JsonSchema.JsonSchema,
  components: Readonly<Record<string, JsonSchema.JsonSchema>>,
  seen: ReadonlyArray<string> = [],
): Option.Option<JsonSchema.JsonSchema> => {
  const ref = schema.$ref;
  if (!P.isString(ref)) return Option.some(schema);
  if (Arr.contains(seen, ref) || !ref.startsWith(componentsSchemasPrefix)) return Option.none();
  return Option.flatMap(R.get(components, ref.slice(componentsSchemasPrefix.length)), (next) =>
    resolveSchema(next, components, Arr.append(seen, ref)),
  );
};

/** The single string a schema admits, from `const` or a one-member `enum`. */
const singleString = (schema: JsonSchema.JsonSchema): Option.Option<string> => {
  if (P.isString(schema.const)) return Option.some(schema.const);
  const values = schema.enum;
  return Arr.isArray(values)
    ? Arr.match(values, {
        onEmpty: () => Option.none(),
        onNonEmpty: ([value, ...rest]) =>
          Arr.isReadonlyArrayEmpty(rest) && P.isString(value) ? Option.some(value) : Option.none(),
      })
    : Option.none();
};

/**
 * The literal discriminant of an object schema: the single string its
 * `_tag` (or `type`) property admits.
 */
export const discriminant = (
  schema: JsonSchema.JsonSchema,
  components: Readonly<Record<string, JsonSchema.JsonSchema>>,
): Option.Option<string> =>
  Option.flatMap(resolveSchema(schema, components), (resolved) => {
    const properties = resolved.properties;
    if (!P.isObject(properties)) return Option.none();
    return Arr.findFirst(["_tag", "type"], (key) => {
      const property = R.get(properties, key);
      return Option.flatMap(Option.filter(property, P.isObject), singleString);
    });
  });

/** A component key AsyncAPI accepts (`^[a-zA-Z0-9.\-_]+$`). */
export const sanitizeKey = (key: string): string => key.replace(/[^\w.-]/g, "_") || "_";

/** The first of `key`, `key_2`, `key_3`, … that `taken` does not hold. */
const freeKey = (taken: ReadonlyArray<string>, base: string, suffix = 1): string => {
  const key = suffix === 1 ? base : `${base}_${suffix}`;
  return Arr.contains(taken, key) ? freeKey(taken, base, suffix + 1) : key;
};

/**
 * Allocates keys unique within one map: the sanitised preferred key, or that
 * key with the first free numeric suffix.
 */
export const keyAllocator = (): ((preferred: string) => string) => {
  const taken: Array<string> = [];
  return (preferred) => {
    const key = freeKey(taken, sanitizeKey(preferred));
    taken.push(key);
    return key;
  };
};
