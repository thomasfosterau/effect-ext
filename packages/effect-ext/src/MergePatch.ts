/**
 * JSON Merge Patch ([RFC 7396](https://www.rfc-editor.org/rfc/rfc7396)): a patch
 * shaped like the document it changes, where an absent member is left alone,
 * `null` removes a member and anything else replaces it.
 *
 * @copyright Thomas Foster
 * @since 0.14.0
 */
import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaTransformation from "effect/SchemaTransformation";

type JsonObject = Record.ReadonlyRecord<string, Schema.Json>;

const isObject = (value: Schema.Json): value is JsonObject => Predicate.isObject(value);

const empty: JsonObject = {};

/**
 * Applies a merge patch to a document, returning the new document.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { MergePatch } from "@thomasfosterau/effect-ext"
 *
 * assert.deepStrictEqual(
 *   MergePatch.apply({ title: "Hello", tags: ["a"] }, { title: null, tags: ["b"] }),
 *   { tags: ["b"] },
 * )
 * ```
 *
 * @since 0.14.0
 * @category combinators
 */
export const apply = (target: Schema.Json, patch: Schema.Json): Schema.Json =>
  isObject(patch)
    ? Record.reduce(
        patch,
        isObject(target) ? target : empty,
        (result: JsonObject, value, key: string) =>
          value === null
            ? Record.remove(result, key)
            : Record.set(result, key, apply(Option.getOrNull(Record.get(result, key)), value)),
      )
    : patch;

/** The patch between two objects: `null` for each member removed, and a patch for each that changed. */
const diffObjects = (from: JsonObject, to: JsonObject): Option.Option<Schema.Json> => {
  const removed = Record.map(
    Record.filter(from, (_, key) => !Record.has(to, key)),
    () => null,
  );
  const changed = Record.filter(
    to,
    (value, key) => !Equal.equals(Record.get(from, key), Option.some(value)),
  );
  return Option.map(
    Option.all(
      Record.map(changed, (value, key) =>
        value === null ? Option.none() : diff(Option.getOrNull(Record.get(from, key)), value),
      ),
    ),
    (patches) => ({ ...removed, ...patches }),
  );
};

/**
 * The merge patch that turns `from` into `to`, or `Option.none()` when there is
 * none: `null` in a patch means “remove”, so a patch can’t set a member to `null`.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { Option } from "effect"
 * import { MergePatch } from "@thomasfosterau/effect-ext"
 *
 * assert.deepStrictEqual(
 *   MergePatch.diff({ title: "Hello", draft: true }, { title: "Hi" }),
 *   Option.some({ title: "Hi", draft: null }),
 * )
 * assert.deepStrictEqual(MergePatch.diff({ a: 1 }, { a: null }), Option.none())
 * ```
 *
 * @since 0.14.0
 * @category constructors
 */
export const diff = (from: Schema.Json, to: Schema.Json): Option.Option<Schema.Json> =>
  isObject(to) ? diffObjects(isObject(from) ? from : empty, to) : Option.some(to);

// ---------------------------------------------------------------------------
// Typed patches
// ---------------------------------------------------------------------------

type HasFields = Schema.Constraint & { readonly fields: Schema.Struct.Fields };

/**
 * What a patch holds for one field of a document, with the wrappers that only
 * say whether the member may be missing taken off (`optionalKey`, `optional`,
 * `NullOr`): a patch in turn for a struct, the field's own schema for anything
 * else.
 *
 * @since 0.15.0
 * @category models
 */
export type PatchValue<S extends Schema.Constraint> = S extends {
  readonly "~type.optionality": "optional";
  readonly schema: infer Inner extends Schema.Constraint;
}
  ? PatchValue<Inner>
  : S extends {
        readonly members: readonly [
          infer Inner extends Schema.Constraint,
          Schema.Null | Schema.Undefined,
        ];
      }
    ? PatchValue<Inner>
    : S extends HasFields
      ? Schema.Struct<PatchFields<S["fields"]>>
      : S;

/**
 * A member of a merge patch: an absent key stays absent, `null` decodes to
 * `Option.none()` and a value to `Option.some(value)`. It is
 * {@link TriState.clearable} with `null` read first, so that it clears a field
 * whose own schema also accepts `null`.
 *
 * @since 0.15.0
 * @category models
 */
export type PatchField<S extends Schema.Constraint> = Schema.optionalKey<PatchMember<S>>;

type PatchMember<S extends Schema.Constraint> = Schema.decodeTo<
  Schema.Option<Schema.toType<S>>,
  Schema.Union<readonly [Schema.Null, S]>
>;

/**
 * The fields of the patch for a document with the fields `Fields`.
 *
 * @since 0.15.0
 * @category models
 */
export type PatchFields<Fields extends Schema.Struct.Fields> = {
  readonly [K in keyof Fields]: PatchField<PatchValue<Fields[K]>>;
};

const patchMember = <S extends Schema.Constraint>(schema: S): PatchMember<S> =>
  Schema.Union([Schema.Null, schema]).pipe(
    Schema.decodeTo(Schema.Option(Schema.toType(schema)), SchemaTransformation.optionFromNullOr()),
  );

const isOptionalKey = (
  schema: Schema.Constraint,
): schema is Schema.optionalKey<Schema.Constraint> =>
  SchemaAST.isOptional(schema.ast) &&
  Predicate.hasProperty(schema, "schema") &&
  Schema.isSchema(schema.schema);

/** `NullOr(X)`, or the `UndefinedOr(X)` inside an `optional(X)`. */
const isNullableUnion = (
  schema: Schema.Constraint,
): schema is Schema.Union<readonly [Schema.Constraint, Schema.Null | Schema.Undefined]> =>
  Predicate.hasProperty(schema, "members") &&
  Array.isArray(schema.members) &&
  schema.members.length === 2 &&
  Schema.isSchema(schema.members[1]) &&
  (SchemaAST.isNull(schema.members[1].ast) || SchemaAST.isUndefined(schema.members[1].ast));

const hasFields = (schema: Schema.Constraint): schema is HasFields =>
  Predicate.hasProperty(schema, "fields") && Predicate.isObject(schema.fields);

const patchValue = (schema: Schema.Constraint, options: FromStructOptions): Schema.Constraint =>
  isOptionalKey(schema)
    ? patchValue(schema.schema, options)
    : isNullableUnion(schema)
      ? patchValue(schema.members[0], options)
      : hasFields(schema)
        ? fromStruct(schema, options)
        : schema;

/** Whether the document must have the member, and `null` is no value for it. */
const isRequired = (schema: Schema.Constraint): boolean => {
  const encoded = Schema.toEncoded(schema);
  return !SchemaAST.isOptional(encoded.ast) && !Schema.is(encoded)(null);
};

const notNull = Schema.makeFilter<Option.Option<unknown>>(Option.isSome, {
  identifier: "NotNull",
  title: "NotNull",
  description: "a member the document requires, which a patch can’t remove",
  expected: "a value, since the document requires this member",
});

/**
 * Options for {@link fromStruct}.
 *
 * @since 0.15.0
 * @category models
 */
export interface FromStructOptions {
  /**
   * Refuse `null` for a member the document requires (one whose schema is
   * neither optional nor accepts `null`), so that no patch can leave the
   * document without it. Defaults to `false`: RFC 7396 lets a patch remove any
   * member.
   */
  readonly rejectNull?: boolean;
}

/**
 * The schema of a merge patch for the documents `schema` describes. Every
 * member is optional: an absent one is left alone, `null` decodes to
 * `Option.none()` (remove it) and a value to `Option.some(value)`, which
 * {@link TriState.read} reads. A member that is itself a struct takes a patch
 * in turn, also where it is optional or nullable; anything else is replaced
 * whole.
 *
 * Checks on `schema` are not kept, since they are about whole documents:
 * decode the patched document to run them.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { Option, Schema } from "effect"
 * import { MergePatch } from "@thomasfosterau/effect-ext"
 *
 * const Note = Schema.Struct({
 *   title: Schema.String,
 *   summary: Schema.optionalKey(Schema.String),
 *   author: Schema.Struct({ name: Schema.String, url: Schema.NullOr(Schema.String) }),
 * })
 *
 * const decode = Schema.decodeUnknownSync(MergePatch.fromStruct(Note))
 * assert.deepStrictEqual(decode({ summary: null, author: { name: "Ada" } }), {
 *   summary: Option.none(),
 *   author: Option.some({ name: Option.some("Ada") }),
 * })
 *
 * // `title` is required, so with `rejectNull` a patch can't remove it.
 * assert.deepStrictEqual(decode({ title: null }), { title: Option.none() })
 * const strict = Schema.decodeUnknownOption(MergePatch.fromStruct(Note, { rejectNull: true }))
 * assert.deepStrictEqual(strict({ title: null }), Option.none())
 * ```
 *
 * @since 0.15.0
 * @category schemas
 */
export function fromStruct<S extends HasFields>(
  schema: S,
  options?: FromStructOptions,
): Schema.Struct<PatchFields<S["fields"]>>;
// The overload states each field's patch from its own schema; the
// implementation builds them over any fields, which is all the recursion into
// a nested struct knows.
export function fromStruct(
  schema: HasFields,
  options: FromStructOptions = {},
): Schema.Struct<Schema.Struct.Fields> {
  return Schema.Struct(
    Record.map(schema.fields, (field) => {
      const member = patchMember(patchValue(field, options));
      return Schema.optionalKey(
        options.rejectNull === true && isRequired(field) ? member.check(notNull) : member,
      );
    }),
  );
}
