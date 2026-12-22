/**
 * @module tests/MergePatch
 *
 * `MergePatch.apply` against the 15 examples of RFC 7396 Appendix A, the
 * `__proto__` / `toString` member names, `diff`'s `Option.none()` cases, and a
 * property test: `apply(from, diff(from, to))` equals `to`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Eq from "effect/Equal";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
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

  rfcExamples.forEach(([document, patch, expected], i) => {
    it(`RFC 7396 Appendix A example ${i + 1}`, () => {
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
    if (Arr.isArray(value)) {
      return value.some((element) => isJson(element) && hasNullMember(element));
    }
    if (P.isObject(value)) {
      return R.values(value).some(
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
        : Eq.equals(MergePatch.apply(from, patch.value), to);
    },
  );
});
