/**
 * @module tests/MergePatch
 *
 * `MergePatch.apply` against the 15 examples of RFC 7396 Appendix A, the
 * `__proto__` / `toString` member names, `diff`'s `Option.none()` cases, a
 * property test (`apply(from, diff(from, to))` equals `to`), and `fromStruct`:
 * the three states, nested structs, `rejectNull`, and that a decoded patch
 * encodes to the same bytes and applies like the untyped one.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { MergePatch } from "@thomasfosterau/effect-ext";

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

describe("apply", () => {
  // RFC 7396 Appendix A, the 15 examples.
  const rfcExamples: ReadonlyArray<readonly [Schema.Json, Schema.Json, Schema.Json]> = [
    [{ a: "b" }, { a: "c" }, { a: "c" }],
    [{ a: "b" }, { b: "c" }, { a: "b", b: "c" }],
    [{ a: "b" }, { a: null }, {}],
    [{ a: "b", b: "c" }, { a: null }, { b: "c" }],
    [{ a: ["b"] }, { a: "c" }, { a: "c" }],
    [{ a: "c" }, { a: ["b"] }, { a: ["b"] }],
    [{ a: { b: "c" } }, { a: { b: "d", c: null } }, { a: { b: "d" } }],
    [{ a: [{ b: "c" }] }, { a: [1] }, { a: [1] }],
    [
      ["a", "b"],
      ["c", "d"],
      ["c", "d"],
    ],
    [{ a: "b" }, ["c"], ["c"]],
    [{ a: "foo" }, null, null],
    [{ a: "foo" }, "bar", "bar"],
    [{ e: null }, { a: 1 }, { e: null, a: 1 }],
    [[1, 2], { a: "b", c: null }, { a: "b" }],
    [{}, { a: { bb: { ccc: null } } }, { a: { bb: {} } }],
  ];

  rfcExamples.forEach(([document, patch, expected], index) => {
    it(`RFC 7396 Appendix A example ${index + 1}`, () => {
      expect(MergePatch.apply(document, patch)).toEqual(expected);
    });
  });

  // `JSON.parse` is the only way to get an own `__proto__` member — an object
  // literal sets the prototype instead — so the documents are parsed from text.
  it("returns an own __proto__ member and leaves the prototype alone", () => {
    const result = MergePatch.apply({}, fromJson('{"__proto__": {"x": 1}}'));
    expect(toJson(result)).toBe('{"__proto__":{"x":1}}');
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });

  it("removes an own __proto__ member on null, without touching the prototype", () => {
    const document = fromJson('{"__proto__": {"x": 1}}');
    const result = MergePatch.apply(document, fromJson('{"__proto__": null}'));
    expect(toJson(result)).toBe("{}");
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });

  it("returns an own toString member", () => {
    const result = MergePatch.apply({}, fromJson('{"toString": 1}'));
    expect(toJson(result)).toBe('{"toString":1}');
  });
});

describe("diff", () => {
  it("returns none when to sets a member to null", () => {
    expect(Option.isNone(MergePatch.diff({ a: 1 }, { a: null }))).toBe(true);
  });

  it("returns none when a nested member becomes null", () => {
    expect(Option.isNone(MergePatch.diff(1, { a: { b: null } }))).toBe(true);
  });

  it("patches added members, and leaves nulls inside arrays alone", () => {
    expect(MergePatch.diff({ a: null }, { a: null, b: [null] })).toEqual(
      Option.some({ b: [null] }),
    );
  });
});

describe("property", () => {
  const Leaf = Schema.Union([Schema.Literals([0, 1]), Schema.Null]);
  const Member = Schema.Union([
    Leaf,
    Schema.Array(Leaf),
    Schema.Struct({ a: Schema.optionalKey(Leaf), b: Schema.optionalKey(Leaf) }),
  ]);
  const Doc = Schema.Union([
    Member,
    Schema.Struct({ a: Schema.optionalKey(Member), b: Schema.optionalKey(Member) }),
  ]);

  const isJson = Schema.is(Schema.Json);
  const hasNullMember = (value: Schema.Json): boolean => {
    if (Array.isArray(value)) {
      return value.some((element) => isJson(element) && hasNullMember(element));
    }
    if (Predicate.isObject(value)) {
      return Record.values(value).some(
        (member) => member === null || (isJson(member) && hasNullMember(member)),
      );
    }
    return false;
  };

  it.prop(
    "apply(from, diff(from, to)) equals to; diff is none only when to has a null member",
    [Doc, Doc],
    ([from, to]) => {
      const patch = MergePatch.diff(from, to);
      return Option.isNone(patch)
        ? hasNullMember(to)
        : Equal.equals(MergePatch.apply(from, patch.value), to);
    },
  );
});

describe("fromStruct", () => {
  class Address extends Schema.Class<Address, { readonly brand: unique symbol }>("Address")({
    street: Schema.String,
    city: Schema.String,
  }) {}

  const Person = Schema.Struct({
    name: Schema.String,
    born: Schema.optional(Schema.DateTimeUtcFromString),
    nickname: Schema.NullOr(Schema.String),
    motto: Schema.OptionFromNullOr(Schema.String),
    bio: Schema.OptionFromOptionalKey(Schema.String),
    role: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("guest"))),
    extra: Schema.optionalKey(Schema.Json),
    home: Address,
    work: Schema.optionalKey(
      Schema.NullOr(Schema.Struct({ desk: Schema.FiniteFromString, floor: Schema.Finite })),
    ),
    tags: Schema.Array(Schema.NullOr(Schema.String)),
  });
  const Patch = MergePatch.fromStruct(Person);
  const decode = Schema.decodeUnknownSync(Patch);
  const encode = Schema.encodeSync(Patch);

  it("leaves absent members absent", () => {
    expect(decode({})).toStrictEqual({});
  });

  it("reads null as a removal for every member, whatever its schema accepts", () => {
    const patch = Record.map(Person.fields, () => null);
    const decoded = decode(patch);
    expect(decoded).toStrictEqual(Record.map(Person.fields, () => Option.none()));
    expect(encode(decoded)).toStrictEqual(patch);
  });

  it("decodes each value with its field's schema, and structs as patches", () => {
    const patch = {
      born: "1815-12-10T00:00:00.000Z",
      nickname: "Ada",
      motto: "Onwards",
      bio: "Wrote programs",
      role: "admin",
      extra: { theme: "dark", font: null },
      home: { city: "London", street: null },
      work: { desk: "12" },
      tags: ["a", null],
    };
    const decoded = decode(patch);
    expect(decoded).toStrictEqual({
      born: Option.some(DateTime.makeUnsafe(patch.born)),
      nickname: Option.some("Ada"),
      motto: Option.some(Option.some("Onwards")),
      bio: Option.some(Option.some("Wrote programs")),
      role: Option.some("admin"),
      extra: Option.some({ theme: "dark", font: null }),
      home: Option.some({ city: Option.some("London"), street: Option.none() }),
      work: Option.some({ desk: Option.some(12) }),
      tags: Option.some(["a", null]),
    });
    expect(encode(decoded)).toStrictEqual(patch);
  });

  it("refuses a value its field's schema refuses, at any depth", () => {
    expect(Option.isNone(Schema.decodeUnknownOption(Patch)({ name: 1 }))).toBe(true);
    expect(Option.isNone(Schema.decodeUnknownOption(Patch)({ home: { city: 1 } }))).toBe(true);
  });

  it("with rejectNull, refuses null only for members the document requires", () => {
    const strict = Schema.decodeUnknownOption(MergePatch.fromStruct(Person, { rejectNull: true }));
    const refused = Record.keys(
      Record.filter(Person.fields, (_, key) => Option.isNone(strict(Record.singleton(key, null)))),
    );
    expect(refused).toStrictEqual(["name", "home", "tags"]);
    expect(Option.isNone(strict({ work: { desk: null } }))).toBe(true);
    expect(strict({ name: "Ada" })).toStrictEqual(Option.some({ name: Option.some("Ada") }));
  });

  it("applies once encoded, giving a document the struct decodes", () => {
    const patched = MergePatch.apply(
      { title: "Hello", author: { name: "Ada", url: "https://a.example" } },
      Schema.encodeSync(
        MergePatch.fromStruct(
          Schema.Struct({
            title: Schema.String,
            author: Schema.Struct({ name: Schema.String, url: Schema.optionalKey(Schema.String) }),
          }),
        ),
      )({ author: Option.some({ url: Option.none() }) }),
    );
    expect(patched).toEqual({ title: "Hello", author: { name: "Ada" } });
  });
});
