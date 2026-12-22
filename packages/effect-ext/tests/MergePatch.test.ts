/**
 * @module tests/MergePatch
 *
 * `MergePatch.apply` against the 15 examples of RFC 7396 Appendix A, the
 * `__proto__` / `toString` member names, `diff`'s `Option.none()` cases, and a
 * property test: `apply(from, diff(from, to))` equals `to`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MergePatch } from "@thomasfosterau/effect-ext";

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

  it("returns an own __proto__ member and leaves the prototype alone", () => {
    const patch = JSON.parse('{"__proto__": {"x": 1}}') as Schema.Json;
    const result = MergePatch.apply({}, patch);
    expect(JSON.stringify(result)).toBe('{"__proto__":{"x":1}}');
    expect(Object.hasOwn(result as object, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });

  it("removes an own __proto__ member on null, without touching the prototype", () => {
    const document = JSON.parse('{"__proto__": {"x": 1}}') as Schema.Json;
    const result = MergePatch.apply(document, JSON.parse('{"__proto__": null}') as Schema.Json);
    expect(JSON.stringify(result)).toBe("{}");
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });

  it("returns an own toString member", () => {
    const result = MergePatch.apply({}, JSON.parse('{"toString": 1}') as Schema.Json);
    expect(JSON.stringify(result)).toBe('{"toString":1}');
    expect(Object.hasOwn(result as object, "toString")).toBe(true);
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

  const hasNullMember = (value: Schema.Json): boolean => {
    if (typeof value === "object" && value !== null) {
      if (Array.isArray(value)) {
        return value.some(hasNullMember);
      }
      return Object.values(value).some((member) => member === null || hasNullMember(member));
    }
    return false;
  };

  it.prop(
    "apply(from, diff(from, to)) equals to; diff is none only when to has a null member",
    [Doc, Doc],
    ([from, to]) => {
      const patch = MergePatch.diff(from, to);
      if (Option.isNone(patch)) {
        expect(hasNullMember(to)).toBe(true);
        return;
      }
      expect(MergePatch.apply(from, patch.value)).toEqual(to);
    },
  );
});
