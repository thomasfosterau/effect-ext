/**
 * Reading and comparing HTTP entity tags (RFC 9110 §8.8.3): the `ETag`
 * header, and the `If-Match` and `If-None-Match` conditions a server answers.
 *
 * The value is Effect's own `Etag` (`effect/http/Etag`), which makes tags and
 * writes them; this module adds what it leaves out. An `Etag` keeps weak and
 * strong apart, where a plain string invites comparing `W/"1"` with `"1"`.
 *
 * @since 0.18.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaIssue from "effect/SchemaIssue";
import * as Etag from "effect/http/Etag";

/** `etagc`: anything visible but a double quote, commas included. */
const OPAQUE = String.raw`[\x21\x23-\x7e\x80-\xff]*`;
const TAG = new RegExp(`^(W/)?"(${OPAQUE})"$`);
/** One list member and the comma after it; a list may have empty members. */
const TAGS = new RegExp(`(W/)?"(${OPAQUE})"`, "g");

const Value = Schema.String.check(
  Schema.isPattern(new RegExp(`^${OPAQUE}$`), { expected: "the inside of an entity tag" }),
);

/**
 * An `Etag` whose value can be written in a header: no quote, space or
 * control character.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { EntityTag } from "@thomasfosterau/effect-ext/EntityTag"
 *
 * console.log(Schema.is(EntityTag)({ _tag: "Strong", value: "33a64df5" })) // true
 * console.log(Schema.is(EntityTag)({ _tag: "Strong", value: 'a", "b' })) // false
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const EntityTag = Schema.Union([
  Schema.TaggedStruct("Weak", { value: Value }),
  Schema.TaggedStruct("Strong", { value: Value }),
]);

/**
 * An `Etag` whose value can be written in a header.
 *
 * @since 0.18.0
 * @category models
 */
export type EntityTag = typeof EntityTag.Type;

const isStrong = Predicate.isTagged("Strong");

const make = (weak: boolean, value: string): EntityTag => ({
  _tag: weak ? "Weak" : "Strong",
  value,
});

/**
 * Parses an `ETag` header; `None` for anything else, an unquoted tag
 * included.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as EntityTag from "@thomasfosterau/effect-ext/EntityTag"
 *
 * console.log(Option.getOrUndefined(EntityTag.parse('W/"33a64df5"'))) // { _tag: "Weak", value: "33a64df5" }
 * console.log(Option.isNone(EntityTag.parse("33a64df5"))) // true
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const parse = (header: string): Option.Option<EntityTag> =>
  Option.map(Option.fromNullishOr(TAG.exec(header.trim())), ([, weak, value = ""]) =>
    make(weak === "W/", value),
  );

/**
 * Decodes an `ETag` header, and encodes a tag as one.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { EntityTagFromString } from "@thomasfosterau/effect-ext/EntityTag"
 *
 * console.log(Schema.decodeUnknownSync(EntityTagFromString)('"v1"')) // { _tag: "Strong", value: "v1" }
 * console.log(Schema.encodeSync(EntityTagFromString)({ _tag: "Weak", value: "v1" })) // 'W/"v1"'
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const EntityTagFromString: Schema.Codec<EntityTag, string> = Schema.String.pipe(
  Schema.decodeTo(EntityTag, {
    decode: SchemaGetter.transformEffect((input: string) =>
      Effect.mapError(
        Effect.fromOption(parse(input)),
        () => new SchemaIssue.InvalidValue({ message: "not an entity tag" }, input),
      ),
    ),
    encode: SchemaGetter.transform((tag: EntityTag) => Etag.toString(tag)),
  }),
);

/**
 * The decoded side of {@link EntityTagFromString}: an {@link EntityTag}.
 *
 * @since 0.18.0
 * @category models
 */
export type EntityTagFromString = typeof EntityTagFromString.Type;

/**
 * Whether two tags name the same bytes: both strong, with one value. The
 * comparison for `If-Match` and ranges.
 *
 * @example
 * ```ts
 * import * as EntityTag from "@thomasfosterau/effect-ext/EntityTag"
 *
 * const weak = { _tag: "Weak", value: "1" } as const
 * console.log(EntityTag.strongEquals(weak, weak)) // false
 * ```
 *
 * @since 0.18.0
 * @category predicates
 */
export const strongEquals = (self: Etag.Etag, that: Etag.Etag): boolean =>
  isStrong(self) && isStrong(that) && self.value === that.value;

/**
 * Whether two tags name equivalent content: one value, weak or strong. The
 * comparison for `If-None-Match`.
 *
 * @example
 * ```ts
 * import * as EntityTag from "@thomasfosterau/effect-ext/EntityTag"
 *
 * console.log(EntityTag.weakEquals({ _tag: "Weak", value: "1" }, { _tag: "Strong", value: "1" })) // true
 * ```
 *
 * @since 0.18.0
 * @category predicates
 */
export const weakEquals = (self: Etag.Etag, that: Etag.Etag): boolean => self.value === that.value;

/**
 * What an `If-Match` or `If-None-Match` header holds: `*`, which any current
 * representation matches, or a list of tags.
 *
 * @since 0.18.0
 * @category models
 */
export type Condition = "*" | Array.NonEmptyReadonlyArray<EntityTag>;

/**
 * Parses an `If-Match` or `If-None-Match` header; `None` when it is
 * malformed or lists nothing.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as EntityTag from "@thomasfosterau/effect-ext/EntityTag"
 *
 * // A comma inside the quotes belongs to the tag.
 * console.log(Option.getOrUndefined(EntityTag.parseCondition('"a,b", W/"c"')))
 * // [{ _tag: "Strong", value: "a,b" }, { _tag: "Weak", value: "c" }]
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const parseCondition = (header: string): Option.Option<Condition> => {
  const text = header.trim();
  if (text === "*") return Option.some("*");
  // With each tag emptied, so that no comma is inside one, every member is a
  // tag or nothing: RFC 9110 §5.6.1 lets a list have empty members.
  const members = text.replaceAll(TAGS, '""').split(",");
  if (!members.every((member) => ["", '""'].includes(member.trim()))) return Option.none();
  const tags = globalThis.Array.from(text.matchAll(TAGS), ([, weak, value = ""]) =>
    make(weak === "W/", value),
  );
  return Array.isReadonlyArrayNonEmpty(tags) ? Option.some(tags) : Option.none();
};

/**
 * Whether a request with this `If-Match` may go ahead: the resource has a
 * current representation, and `*` or a listed tag matches it strongly.
 * Answer `412 Precondition Failed` otherwise.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as EntityTag from "@thomasfosterau/effect-ext/EntityTag"
 *
 * const current = EntityTag.parse('"v2"')
 * console.log(Option.map(EntityTag.parseCondition('"v1"'), (sent) => EntityTag.ifMatch(sent, current)))
 * // Option.some(false): someone else has written since
 * ```
 *
 * @since 0.18.0
 * @category conditions
 */
export const ifMatch = (condition: Condition, current: Option.Option<Etag.Etag>): boolean =>
  Option.exists(
    current,
    (tag) => condition === "*" || condition.some((sent) => strongEquals(sent, tag)),
  );

/**
 * Whether a request with this `If-None-Match` may go ahead: nothing it
 * names, `*` being anything at all, is the current representation. Answer
 * `304 Not Modified` to a `GET` or `HEAD` otherwise, and `412 Precondition
 * Failed` to any other method.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as EntityTag from "@thomasfosterau/effect-ext/EntityTag"
 *
 * const current = EntityTag.parse('"v2"')
 * console.log(Option.map(EntityTag.parseCondition('W/"v2"'), (sent) => EntityTag.ifNoneMatch(sent, current)))
 * // Option.some(false): the client's copy is still good
 * ```
 *
 * @since 0.18.0
 * @category conditions
 */
export const ifNoneMatch = (condition: Condition, current: Option.Option<Etag.Etag>): boolean =>
  !Option.exists(
    current,
    (tag) => condition === "*" || condition.some((sent) => weakEquals(sent, tag)),
  );
