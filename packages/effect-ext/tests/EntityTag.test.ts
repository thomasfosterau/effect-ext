import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as EntityTag from "@thomasfosterau/effect-ext/EntityTag";

const strong = (value: string): EntityTag.EntityTag => ({ _tag: "Strong", value });
const weak = (value: string): EntityTag.EntityTag => ({ _tag: "Weak", value });

describe("EntityTag", () => {
  it.each([
    ['"abc"', strong("abc")],
    [' W/"abc" ', weak("abc")],
    ['""', strong("")],
    ['"a,b\\"', strong("a,b\\")],
  ])("parses %j", (input, expected) => {
    expect(EntityTag.parse(input)).toEqual(Option.some(expected));
  });

  it.each(["", "abc", 'w/"abc"', '"a"b"', '"a b"', '"a\n"', '"a", "b"', "*"])(
    "refuses %j",
    (input) => {
      expect(EntityTag.parse(input)).toEqual(Option.none());
    },
  );

  it("encodes to the header's spelling, and refuses a value a header cannot hold", () => {
    expect(Schema.encodeSync(EntityTag.EntityTagFromString)(weak("a"))).toBe('W/"a"');
    expect(Schema.is(EntityTag.EntityTag)(strong('a"b'))).toBe(false);
  });

  it("compares as RFC 9110 §8.8.3.2 tabulates", () => {
    const pairs = [
      [weak("1"), weak("1")],
      [weak("1"), weak("2")],
      [weak("1"), strong("1")],
      [strong("1"), strong("1")],
    ] as const;
    expect(pairs.map(([first, second]) => EntityTag.strongEquals(first, second))).toEqual([
      false,
      false,
      false,
      true,
    ]);
    expect(pairs.map(([first, second]) => EntityTag.weakEquals(first, second))).toEqual([
      true,
      false,
      true,
      true,
    ]);
  });
});

describe("parseCondition", () => {
  it.each([
    ["*", "*"],
    ['"a"', [strong("a")]],
    ['"a,b" , W/"c"', [strong("a,b"), weak("c")]],
    [', "a",, "b",', [strong("a"), strong("b")]],
  ] as const)("parses %j", (input, expected) => {
    expect(EntityTag.parseCondition(input)).toEqual(Option.some(expected));
  });

  it.each(["", ",", "a", '"a" "b"', '"a", *', '" "', '"a""b"', 'x"a"', '"a'])(
    "refuses %j",
    (input) => {
      expect(EntityTag.parseCondition(input)).toEqual(Option.none());
    },
  );
});

/** Whether a header's condition holds; `undefined` for a header that is not one. */
const holds = (check: typeof EntityTag.ifMatch, header: string, current?: EntityTag.EntityTag) =>
  EntityTag.parseCondition(header).pipe(
    Option.map((condition) => check(condition, Option.fromUndefinedOr(current))),
    Option.getOrUndefined,
  );

describe("conditional requests", () => {
  it("If-Match needs a strong match with something that exists", () => {
    expect(holds(EntityTag.ifMatch, '"a", "b"', strong("b"))).toBe(true);
    expect(holds(EntityTag.ifMatch, 'W/"b"', strong("b"))).toBe(false);
    expect(holds(EntityTag.ifMatch, "*", weak("b"))).toBe(true);
    expect(holds(EntityTag.ifMatch, "*")).toBe(false);
  });

  it("If-None-Match fails on a weak match, or on anything for *", () => {
    expect(holds(EntityTag.ifNoneMatch, 'W/"b"', strong("b"))).toBe(false);
    expect(holds(EntityTag.ifNoneMatch, '"a"', strong("b"))).toBe(true);
    expect(holds(EntityTag.ifNoneMatch, "*", strong("b"))).toBe(false);
    expect(holds(EntityTag.ifNoneMatch, "*")).toBe(true);
  });
});
