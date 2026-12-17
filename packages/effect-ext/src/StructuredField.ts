/**
 * `@thomasfosterau/effect-ext/StructuredField` — Structured Field Values for
 * HTTP (RFC 9651): parse and serialise Items, Lists and Dictionaries, the
 * shapes behind `Permissions-Policy`, `Priority`, `Cache-Status`,
 * `Proxy-Status`, `Signature-Input` and Client Hints.
 *
 * Parsing and serialising are total and synchronous: each returns a
 * `Result`. A field sent on several lines is parsed from the lines joined
 * with `", "`.
 *
 * @since 0.11.0
 */
import * as Effect from "effect/Effect";
import * as P from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";
import {
  Decimal,
  DisplayString,
  Token,
  type BareItem,
  type InnerList,
  type Item,
  type Member,
  type Parameters,
} from "./internal/structured-field/model.ts";
import * as Parse from "./internal/structured-field/parse.ts";
import * as Serialize from "./internal/structured-field/serialize.ts";

export {
  /**
   * A Decimal (§3.3.2), kept apart from an Integer so `1.0` stays a decimal.
   * Serialised rounded to three fractional digits, ties to even.
   *
   * @example
   * ```ts
   * import * as Result from "effect/Result"
   * import { StructuredField } from "@thomasfosterau/effect-ext"
   *
   * const item = StructuredField.item(new StructuredField.Decimal({ value: 1.0005 }))
   * console.log(Result.getOrThrow(StructuredField.serializeItem(item))) // "1.0"
   * ```
   *
   * @since 0.11.0
   * @category models
   */
  Decimal,
  /**
   * A Display String (§3.3.8): Unicode text, sent percent-encoded.
   *
   * @example
   * ```ts
   * import * as Result from "effect/Result"
   * import { StructuredField } from "@thomasfosterau/effect-ext"
   *
   * const item = StructuredField.item(new StructuredField.DisplayString({ value: "Füü" }))
   * console.log(Result.getOrThrow(StructuredField.serializeItem(item))) // %"F%c3%bc%c3%bc"
   * ```
   *
   * @since 0.11.0
   * @category models
   */
  DisplayString,
  /**
   * A Token (§3.3.4): an unquoted identifier such as `text/html` or `*`.
   *
   * @example
   * ```ts
   * import * as Result from "effect/Result"
   * import { StructuredField } from "@thomasfosterau/effect-ext"
   *
   * const item = StructuredField.item(new StructuredField.Token({ value: "gzip" }))
   * console.log(Result.getOrThrow(StructuredField.serializeItem(item))) // gzip
   * ```
   *
   * @since 0.11.0
   * @category models
   */
  Token,
};

export type {
  /**
   * A Bare Item (§3.3): an Integer (`number`), a {@link Decimal}, a String
   * (`string`), a {@link Token}, Binary Content (`Uint8Array`), a Boolean, a
   * Date (`DateTime.Utc`, whole seconds) or a {@link DisplayString}.
   *
   * @since 0.11.0
   * @category models
   */
  BareItem,
  /**
   * An Inner List (§3.1.1): Items in parentheses, with Parameters of its own.
   *
   * @since 0.11.0
   * @category models
   */
  InnerList,
  /**
   * An Item (§3.3): a Bare Item with Parameters.
   *
   * @since 0.11.0
   * @category models
   */
  Item,
  /**
   * A member of a List or a Dictionary: an Item or an Inner List.
   *
   * @since 0.11.0
   * @category models
   */
  Member,
  /**
   * Parameters (§3.1.2), in order. A repeated key keeps its first position
   * and its last value.
   *
   * @since 0.11.0
   * @category models
   */
  Parameters,
};

/**
 * A List (§3.1): members in order.
 *
 * @since 0.11.0
 * @category models
 */
export type List = ReadonlyArray<Member>;

/**
 * A Dictionary (§3.2): members by key, in order. A repeated key keeps its
 * first position and its last value.
 *
 * @since 0.11.0
 * @category models
 */
export type Dictionary = ReadonlyMap<string, Member>;

/**
 * A field that does not parse, or a value that cannot be serialised. A parse
 * failure carries the character `offset` where it was found.
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import { StructuredField } from "@thomasfosterau/effect-ext"
 *
 * const parsed = StructuredField.parseItem("1.2345")
 * if (Result.isFailure(parsed)) console.log(parsed.failure.offset) // 6
 * ```
 *
 * @since 0.11.0
 * @category errors
 */
export class StructuredFieldError extends Schema.TaggedError<
  StructuredFieldError,
  { readonly brand: unique symbol }
>()("StructuredFieldError", {
  operation: Schema.Literals(["parse", "serialize"]),
  reason: Schema.String,
  offset: Schema.optionalKey(Schema.Int),
}) {
  override get message(): string {
    return this.offset === undefined ? this.reason : `${this.reason} (at ${this.offset})`;
  }
}

const parseError = (invalid: Parse.Invalid) =>
  new StructuredFieldError({ operation: "parse", reason: invalid.message, offset: invalid.offset });

const serializeError = (invalid: Parse.Invalid) =>
  new StructuredFieldError({ operation: "serialize", reason: invalid.message });

const noParameters: Parameters = new Map();

/**
 * Builds an {@link Item}.
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import { StructuredField } from "@thomasfosterau/effect-ext"
 *
 * const item = StructuredField.item(5, new Map([["q", new StructuredField.Decimal({ value: 0.5 })]]))
 * console.log(Result.getOrThrow(StructuredField.serializeItem(item))) // 5;q=0.5
 * ```
 *
 * @since 0.11.0
 * @category constructors
 */
export const item = (value: BareItem, params: Parameters = noParameters): Item => ({
  _tag: "Item",
  value,
  params,
});

/**
 * Builds an {@link InnerList}.
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import { StructuredField } from "@thomasfosterau/effect-ext"
 *
 * const list = [StructuredField.innerList([StructuredField.item("a"), StructuredField.item("b")])]
 * console.log(Result.getOrThrow(StructuredField.serializeList(list))) // ("a" "b")
 * ```
 *
 * @since 0.11.0
 * @category constructors
 */
export const innerList = (
  items: ReadonlyArray<Item>,
  params: Parameters = noParameters,
): InnerList => ({ _tag: "InnerList", items, params });

/**
 * Parses an Item field (§4.2).
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import { StructuredField } from "@thomasfosterau/effect-ext"
 *
 * const parsed = Result.getOrThrow(StructuredField.parseItem("u=1; i"))
 * console.log(parsed.value instanceof StructuredField.Token, parsed.params.get("i")) // true true
 * ```
 *
 * @since 0.11.0
 * @category parsing
 */
export const parseItem = (input: string): Result.Result<Item, StructuredFieldError> =>
  Result.mapError(Parse.run(input, Parse.parseItem), parseError);

/**
 * Parses a List field (§4.2). An empty field is an empty list.
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import { StructuredField } from "@thomasfosterau/effect-ext"
 *
 * console.log(Result.getOrThrow(StructuredField.parseList("sugar, tea, rum")).length) // 3
 * ```
 *
 * @since 0.11.0
 * @category parsing
 */
export const parseList = (input: string): Result.Result<List, StructuredFieldError> =>
  Result.mapError(Parse.run(input, Parse.parseListMembers), parseError);

/**
 * Parses a Dictionary field (§4.2). An empty field is an empty dictionary.
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import { StructuredField } from "@thomasfosterau/effect-ext"
 *
 * const policy = Result.getOrThrow(StructuredField.parseDictionary("camera=(), geolocation=(self)"))
 * console.log([...policy.keys()]) // ["camera", "geolocation"]
 * ```
 *
 * @since 0.11.0
 * @category parsing
 */
export const parseDictionary = (input: string): Result.Result<Dictionary, StructuredFieldError> =>
  Result.mapError(Parse.run(input, Parse.parseDictionaryMembers), parseError);

/**
 * Serialises an Item (§4.1).
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import { StructuredField } from "@thomasfosterau/effect-ext"
 *
 * console.log(Result.getOrThrow(StructuredField.serializeItem(StructuredField.item("hello")))) // "hello"
 * console.log(Result.isFailure(StructuredField.serializeItem(StructuredField.item("é")))) // true
 * ```
 *
 * @since 0.11.0
 * @category serialization
 */
export const serializeItem = (value: Item): Result.Result<string, StructuredFieldError> =>
  Result.mapError(Serialize.serialize(value, Serialize.item), serializeError);

/**
 * Serialises a List (§4.1). An empty list is the empty string: leave the
 * field out.
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import { StructuredField } from "@thomasfosterau/effect-ext"
 *
 * const list = [StructuredField.item(1), StructuredField.item(true)]
 * console.log(Result.getOrThrow(StructuredField.serializeList(list))) // 1, ?1
 * ```
 *
 * @since 0.11.0
 * @category serialization
 */
export const serializeList = (value: List): Result.Result<string, StructuredFieldError> =>
  Result.mapError(Serialize.serialize(value, Serialize.list), serializeError);

/**
 * Serialises a Dictionary (§4.1). A member whose value is `true` is written
 * as its key alone. An empty dictionary is the empty string: leave the field
 * out.
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import { StructuredField } from "@thomasfosterau/effect-ext"
 *
 * const priority = new Map([
 *   ["u", StructuredField.item(1)],
 *   ["i", StructuredField.item(true)],
 * ])
 * console.log(Result.getOrThrow(StructuredField.serializeDictionary(priority))) // u=1, i
 * ```
 *
 * @since 0.11.0
 * @category serialization
 */
export const serializeDictionary = (
  value: Dictionary,
): Result.Result<string, StructuredFieldError> =>
  Result.mapError(Serialize.serialize(value, Serialize.dictionary), serializeError);

const fromString = <A>(
  name: string,
  is: P.Refinement<unknown, A>,
  decode: (input: string) => Result.Result<A, StructuredFieldError>,
  encode: (value: A) => Result.Result<string, StructuredFieldError>,
) =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.declare(is, {
        identifier: `StructuredField${name}`,
        expected: `a structured field ${name.toLowerCase()}`,
      }),
      SchemaTransformation.transformEffect<A, string>({
        decode: (input, options) =>
          Result.match(decode(input), {
            onSuccess: Effect.succeed,
            onFailure: (error) =>
              Effect.fail(new SchemaIssue.InvalidValue({ message: error.message }, input, options)),
          }),
        encode: (value, options) =>
          Result.match(encode(value), {
            onSuccess: Effect.succeed,
            onFailure: (error) =>
              Effect.fail(new SchemaIssue.InvalidValue({ message: error.message }, value, options)),
          }),
      }),
    ),
  );

const isParameters = (u: unknown): u is Parameters => u instanceof Map;
const isItem: P.Refinement<unknown, Item> = (u): u is Item =>
  P.isTagged(u, "Item") && P.hasProperty(u, "params") && isParameters(u.params);
const isMember: P.Refinement<unknown, Member> = (u): u is Member =>
  isItem(u) || P.isTagged(u, "InnerList");
const isList: P.Refinement<unknown, List> = (u): u is List => Array.isArray(u) && u.every(isMember);
const isDictionary: P.Refinement<unknown, Dictionary> = (u): u is Dictionary =>
  u instanceof Map && [...u.values()].every(isMember);

/**
 * A `Schema` from an Item field to an {@link Item}; encodes with
 * {@link serializeItem}.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { StructuredField } from "@thomasfosterau/effect-ext"
 *
 * const parsed = Schema.decodeUnknownSync(StructuredField.ItemFromString)("?1")
 * console.log(parsed.value) // true
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const ItemFromString = fromString("Item", isItem, parseItem, serializeItem);

/**
 * A `Schema` from a List field to a {@link List}; encodes with
 * {@link serializeList}.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { StructuredField } from "@thomasfosterau/effect-ext"
 *
 * const parsed = Schema.decodeUnknownSync(StructuredField.ListFromString)("a, b")
 * console.log(parsed.length) // 2
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const ListFromString = fromString("List", isList, parseList, serializeList);

/**
 * A `Schema` from a Dictionary field to a {@link Dictionary}; encodes with
 * {@link serializeDictionary}.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { StructuredField } from "@thomasfosterau/effect-ext"
 *
 * const parsed = Schema.decodeUnknownSync(StructuredField.DictionaryFromString)("a=1, b")
 * console.log(parsed.size) // 2
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const DictionaryFromString = fromString(
  "Dictionary",
  isDictionary,
  parseDictionary,
  serializeDictionary,
);
