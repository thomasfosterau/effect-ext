import * as Array from "effect/Array";
import * as JsonSchema from "effect/JsonSchema";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaRepresentation from "effect/SchemaRepresentation";
import { fail } from "./document.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * Points references into `components.schemas` at the shared `$defs`
 * that `fromJsonSchemaMultiDocument` resolves. It rewrites the JSON text: a
 * quote inside a string value is escaped there, so only a `$ref` key matches,
 * never data that happens to spell one.
 */
const toDefinitionsRefs = (schema: JsonSchema.JsonSchema): unknown =>
  decodeJson(encodeJson(schema).replaceAll('"$ref":"#/components/schemas/', '"$ref":"#/$defs/'));

const toDraft2020 = (schema: JsonSchema.JsonSchema): JsonSchema.Document<"draft-2020-12"> => {
  const converted = toDefinitionsRefs(schema);
  return JsonSchema.fromSchemaDraft07(Predicate.isObject(converted) ? converted : {});
};

/**
 * Turns named AsyncAPI schemas (Draft 07, referencing `components.schemas`)
 * into Effect schema representations sharing one reference table, ready for
 * `Codegen.Module.addSchemas`.
 */
export const toRepresentations = (
  roots: ReadonlyArray<readonly [name: string, schema: JsonSchema.JsonSchema]>,
  components: Readonly<Record<string, JsonSchema.JsonSchema>>,
): {
  readonly schemas: Readonly<Record<string, SchemaRepresentation.Representation>>;
  readonly references: SchemaRepresentation.References;
} =>
  Array.match(roots, {
    onEmpty: () => ({ schemas: {}, references: {} }),
    onNonEmpty: (nonEmpty) => {
      const documents = Array.map(nonEmpty, ([, schema]) => toDraft2020(schema));
      const definitions = Array.reduce(
        Record.toEntries(components),
        Array.reduce(documents, Record.empty<string, JsonSchema.JsonSchema>(), (all, document) => ({
          ...all,
          ...document.definitions,
        })),
        (all, [key, schema]) => {
          const document = toDraft2020(schema);
          return { ...all, ...document.definitions, [key]: document.schema };
        },
      );
      // Effect's importer throws on a schema it cannot read (a dangling
      // `$ref`, say): that is the document's fault, not a generator bug.
      const imported = Result.getOrElse(
        Result.try({
          try: () =>
            SchemaRepresentation.fromJsonSchemaMultiDocument(
              {
                dialect: "draft-2020-12",
                schemas: Array.map(documents, (document) => document.schema),
                definitions,
              },
              { patterns: "apply", closeObjects: true },
            ),
          catch: (cause) => (Predicate.isError(cause) ? cause.message : String(cause)),
        }),
        (message) => fail(`a payload or component schema cannot be read: ${message}`),
      );
      const representation = SchemaRepresentation.toRepresentations(
        Array.map(imported, (schema) => schema.ast),
      );
      return {
        schemas: Record.fromEntries(
          Array.zipWith(
            nonEmpty,
            representation.representations,
            ([name], rep) => [name, rep] as const,
          ),
        ),
        references: representation.references,
      };
    },
  });
