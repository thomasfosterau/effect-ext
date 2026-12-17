/**
 * The parser and serialiser against the httpwg structured-field-tests suite
 * (`fixtures/structured-field-tests`, BSD-3-Clause; see that directory's
 * README), through a converter to the suite's JSON representation.
 */
import { describe, expect, it } from "vite-plus/test";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as P from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { StructuredField as SF } from "@thomasfosterau/effect-ext";
import binary from "./fixtures/structured-field-tests/binary.json" with { type: "json" };
import boolean from "./fixtures/structured-field-tests/boolean.json" with { type: "json" };
import date from "./fixtures/structured-field-tests/date.json" with { type: "json" };
import dictionary from "./fixtures/structured-field-tests/dictionary.json" with { type: "json" };
import displayString from "./fixtures/structured-field-tests/display-string.json" with { type: "json" };
import examples from "./fixtures/structured-field-tests/examples.json" with { type: "json" };
import item from "./fixtures/structured-field-tests/item.json" with { type: "json" };
import keyGenerated from "./fixtures/structured-field-tests/key-generated.json" with { type: "json" };
import largeGenerated from "./fixtures/structured-field-tests/large-generated.json" with { type: "json" };
import list from "./fixtures/structured-field-tests/list.json" with { type: "json" };
import listlist from "./fixtures/structured-field-tests/listlist.json" with { type: "json" };
import numberGenerated from "./fixtures/structured-field-tests/number-generated.json" with { type: "json" };
import number from "./fixtures/structured-field-tests/number.json" with { type: "json" };
import paramDict from "./fixtures/structured-field-tests/param-dict.json" with { type: "json" };
import paramList from "./fixtures/structured-field-tests/param-list.json" with { type: "json" };
import paramListlist from "./fixtures/structured-field-tests/param-listlist.json" with { type: "json" };
import stringGenerated from "./fixtures/structured-field-tests/string-generated.json" with { type: "json" };
import string from "./fixtures/structured-field-tests/string.json" with { type: "json" };
import tokenGenerated from "./fixtures/structured-field-tests/token-generated.json" with { type: "json" };
import token from "./fixtures/structured-field-tests/token.json" with { type: "json" };
import keySerialisation from "./fixtures/structured-field-tests/serialisation-tests/key-generated.json" with { type: "json" };
import numberSerialisation from "./fixtures/structured-field-tests/serialisation-tests/number.json" with { type: "json" };
import stringSerialisation from "./fixtures/structured-field-tests/serialisation-tests/string-generated.json" with { type: "json" };
import tokenSerialisation from "./fixtures/structured-field-tests/serialisation-tests/token-generated.json" with { type: "json" };

// The suite's JSON representation, as schemas so the vectors decode typed.
const BareJson = Schema.Union([
  Schema.Number,
  Schema.String,
  Schema.Boolean,
  Schema.Struct({
    __type: Schema.Literals(["token", "displaystring", "binary"]),
    value: Schema.String,
  }),
  Schema.Struct({ __type: Schema.Literal("date"), value: Schema.Number }),
]);
type BareJson = typeof BareJson.Type;
const ParamsJson = Schema.Array(Schema.Tuple([Schema.String, BareJson]));
const ItemJson = Schema.Tuple([BareJson, ParamsJson]);
const MemberJson = Schema.Union([ItemJson, Schema.Tuple([Schema.Array(ItemJson), ParamsJson])]);
type MemberJson = typeof MemberJson.Type;
const ListJson = Schema.Array(MemberJson);
const DictionaryJson = Schema.Array(Schema.Tuple([Schema.String, MemberJson]));

const Vector = Schema.Struct({
  name: Schema.String,
  raw: Schema.optionalKey(Schema.Array(Schema.String)),
  header_type: Schema.Literals(["item", "list", "dictionary"]),
  expected: Schema.optionalKey(Schema.Json),
  must_fail: Schema.optionalKey(Schema.Boolean),
  can_fail: Schema.optionalKey(Schema.Boolean),
  canonical: Schema.optionalKey(Schema.Array(Schema.String)),
});
type Vector = typeof Vector.Type;

const decodeVectors = Schema.decodeUnknownSync(Schema.Array(Vector));
const suite = (files: Record<string, unknown>) =>
  Arr.flatMap(Object.entries(files), ([file, vectors]) =>
    Arr.map(decodeVectors(vectors), (vector) => ({ file, ...vector })),
  );

// RFC 4648 §6 base32, as the suite writes binary content.
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const base32 = (bytes: Uint8Array): string => {
  const bits = Arr.map(Array.from(bytes), (byte) => byte.toString(2).padStart(8, "0")).join("");
  const text = Arr.map(Arr.chunksOf(bits.split(""), 5), (chunk) =>
    ALPHABET.charAt(Number.parseInt(chunk.join("").padEnd(5, "0"), 2)),
  ).join("");
  return text.padEnd(Math.ceil(text.length / 8) * 8, "=");
};
const fromBase32 = (text: string): Uint8Array => {
  const bits = Arr.map(text.replace(/=+$/, "").split(""), (c) =>
    ALPHABET.indexOf(c).toString(2).padStart(5, "0"),
  ).join("");
  return Uint8Array.from(
    Arr.filterMap(Arr.chunksOf(bits.split(""), 8), (chunk) =>
      chunk.length === 8 ? Result.succeed(Number.parseInt(chunk.join(""), 2)) : Result.failVoid,
    ),
  );
};

// Parsed values to the suite's JSON.
const bareToJson = (value: SF.BareItem): BareJson => {
  if (value instanceof SF.Decimal) return value.value;
  if (value instanceof SF.Token) return { __type: "token", value: value.value };
  if (value instanceof SF.DisplayString) return { __type: "displaystring", value: value.value };
  if (value instanceof Uint8Array) return { __type: "binary", value: base32(value) };
  if (DateTime.isDateTime(value))
    return { __type: "date", value: DateTime.toEpochMillis(value) / 1000 };
  return value;
};
const paramsToJson = (params: SF.Parameters) =>
  Arr.map(Array.from(params), ([key, value]) => [key, bareToJson(value)] as const);
const itemToJson = (value: SF.Item) =>
  [bareToJson(value.value), paramsToJson(value.params)] as const;
const memberToJson = (member: SF.Member): MemberJson =>
  P.isTagged(member, "Item")
    ? itemToJson(member)
    : [Arr.map(member.items, itemToJson), paramsToJson(member.params)];

// The suite's JSON to values: a JSON number with a fraction is a Decimal.
const bareFromJson = (json: BareJson): SF.BareItem => {
  if (P.isNumber(json)) return Number.isInteger(json) ? json : new SF.Decimal({ value: json });
  if (P.isString(json) || P.isBoolean(json)) return json;
  if (json.__type === "date") return DateTime.makeUnsafe(json.value * 1000);
  if (json.__type === "token") return new SF.Token({ value: json.value });
  if (json.__type === "displaystring") return new SF.DisplayString({ value: json.value });
  return fromBase32(json.value);
};
const paramsFromJson = (json: typeof ParamsJson.Type): SF.Parameters =>
  new Map(Arr.map(json, ([key, value]) => [key, bareFromJson(value)] as const));
const itemFromJson = ([value, params]: typeof ItemJson.Type): SF.Item =>
  SF.item(bareFromJson(value), paramsFromJson(params));
const memberFromJson = ([value, params]: MemberJson): SF.Member =>
  Arr.isArray(value)
    ? SF.innerList(Arr.map(value, itemFromJson), paramsFromJson(params))
    : itemFromJson([value, params]);

interface Codec {
  /** Parses a field into its JSON, and serialises the parsed value again. */
  readonly parse: (
    input: string,
  ) => Result.Result<
    { readonly value: unknown; readonly serialized: string },
    SF.StructuredFieldError
  >;
  /** Serialises a field given as the suite's JSON. */
  readonly serialize: (json: Schema.Json) => Result.Result<string, SF.StructuredFieldError>;
}

const written = (result: Result.Result<string, SF.StructuredFieldError>): string =>
  Result.getOrElse(result, (error) => error.message);

const codecs: Record<Vector["header_type"], Codec> = {
  item: {
    parse: (input) =>
      Result.map(SF.parseItem(input), (value) => ({
        value: itemToJson(value),
        serialized: written(SF.serializeItem(value)),
      })),
    serialize: (json) => SF.serializeItem(itemFromJson(Schema.decodeUnknownSync(ItemJson)(json))),
  },
  list: {
    parse: (input) =>
      Result.map(SF.parseList(input), (value) => ({
        value: Arr.map(value, memberToJson),
        serialized: written(SF.serializeList(value)),
      })),
    serialize: (json) =>
      SF.serializeList(Arr.map(Schema.decodeUnknownSync(ListJson)(json), memberFromJson)),
  },
  dictionary: {
    parse: (input) =>
      Result.map(SF.parseDictionary(input), (value) => ({
        value: Arr.map(Array.from(value), ([key, member]) => [key, memberToJson(member)]),
        serialized: written(SF.serializeDictionary(value)),
      })),
    serialize: (json) =>
      SF.serializeDictionary(
        new Map(
          Arr.map(
            Schema.decodeUnknownSync(DictionaryJson)(json),
            ([key, member]) => [key, memberFromJson(member)] as const,
          ),
        ),
      ),
  },
};

/** The suite's canonical form: one string, or the empty string for an empty List or Dictionary. */
const canonical = (vector: Vector): string => (vector.canonical ?? vector.raw ?? [""])[0] ?? "";

/** What a parsing vector produced, beside what the suite asks of it. */
const parseOutcome = (vector: Vector): readonly [unknown, unknown] => {
  const parsed = codecs[vector.header_type].parse((vector.raw ?? []).join(", "));
  if (vector.must_fail === true) return [Result.isFailure(parsed), true];
  return Result.match(parsed, {
    onFailure: (error) => [vector.can_fail === true ? "may fail" : error.message, "may fail"],
    onSuccess: (outcome) => [outcome, { value: vector.expected, serialized: canonical(vector) }],
  });
};

/** What a serialisation vector produced, beside what the suite asks of it. */
const serializeOutcome = (vector: Vector): readonly [unknown, unknown] => {
  const result = codecs[vector.header_type].serialize(vector.expected ?? []);
  return vector.must_fail === true
    ? [Result.isFailure(result), true]
    : [written(result), canonical(vector)];
};

describe("structured-field-tests", () => {
  it.each(
    suite({
      binary,
      boolean,
      date,
      dictionary,
      displayString,
      examples,
      item,
      keyGenerated,
      largeGenerated,
      list,
      listlist,
      numberGenerated,
      number,
      paramDict,
      paramList,
      paramListlist,
      stringGenerated,
      string,
      tokenGenerated,
      token,
    }),
  )("parses $file: $name", (vector) => {
    const [actual, expected] = parseOutcome(vector);
    expect(actual).toEqual(expected);
  });

  it.each(
    suite({ keySerialisation, numberSerialisation, stringSerialisation, tokenSerialisation }),
  )("serialises $file: $name", (vector) => {
    const [actual, expected] = serializeOutcome(vector);
    expect(actual).toEqual(expected);
  });
});

describe("StructuredField", () => {
  it("reports where a parse failed", () => {
    expect(Result.map(Result.flip(SF.parseItem("1.2345")), (error) => error.offset)).toEqual(
      Result.succeed(6),
    );
    expect(SF.serializeItem(SF.item("é"))).toSatisfy(Result.isFailure);
  });

  it("round-trips a Dictionary through its schema", () => {
    const field = 'camera=(), geolocation=(self "https://a.example")';
    const decode = Schema.decodeUnknownResult(SF.DictionaryFromString);
    expect(Result.map(decode(field), Schema.encodeSync(SF.DictionaryFromString))).toEqual(
      Result.succeed(field),
    );
    expect(decode("a=")).toSatisfy(Result.isFailure);
  });
});
