/** Property tests for URI Templates: expansion is total, and simple expansion of unreserved text is substitution. */
import { describe, expect, it } from "vite-plus/test";
import * as Result from "effect/Result";
import * as fc from "fast-check";
import { UriTemplate } from "@thomasfosterau/effect-ext/UriTemplate";

const NAMES = ["a", "b", "list", "keys"] as const;
const OPERATORS = ["", "+", "#", ".", "/", ";", "?", "&"] as const;

const varspec = fc
  .tuple(fc.constantFrom(...NAMES), fc.constantFrom("", "*", ":1", ":3"))
  .map(([name, modifier]) => `${name}${modifier}`);
const expression = fc
  .tuple(fc.constantFrom(...OPERATORS), fc.array(varspec, { minLength: 1, maxLength: 3 }))
  .map(([op, specs]) => `{${op}${specs.join(",")}}`);
const literal = fc.stringMatching(/^[a-z/.-]{0,4}$/);
const template = fc
  .array(fc.oneof(literal, expression), { maxLength: 5 })
  .map((parts) => parts.join(""));

const value: fc.Arbitrary<UriTemplate.Value> = fc.oneof(
  fc.string(),
  fc.integer(),
  fc.boolean(),
  fc.constant(null),
  fc.array(fc.string(), { maxLength: 3 }),
  fc.dictionary(fc.string({ maxLength: 4 }), fc.string(), { maxKeys: 3 }),
);
const variables = fc.dictionary(fc.constantFrom(...NAMES), value);

const unreserved = fc.stringMatching(/^[A-Za-z0-9\-._~]{0,8}$/);

describe("UriTemplate properties", () => {
  it("expands any template with any values without throwing", () => {
    fc.assert(
      fc.property(template, variables, (source, values) => {
        const expanded = Result.map(UriTemplate.parse(source), (uriTemplate) =>
          UriTemplate.expand(uriTemplate, values),
        );
        expect(Result.isSuccess(expanded)).toBe(true);
      }),
    );
  });

  it("parses any string to a Result without throwing", () => {
    fc.assert(
      fc.property(fc.string(), (source) => {
        expect(Result.isResult(UriTemplate.parse(source))).toBe(true);
      }),
    );
  });

  it("expands simple expressions of unreserved text as plain substitution", () => {
    fc.assert(
      fc.property(literal, unreserved, literal, unreserved, (l1, left, l2, right) => {
        const expanded = Result.flatMap(UriTemplate.parse(`${l1}{a}${l2}{b}`), (uriTemplate) =>
          UriTemplate.expand(uriTemplate, { a: left, b: right }),
        );
        expect(expanded).toStrictEqual(Result.succeed(`${l1}${left}${l2}${right}`));
      }),
    );
  });
});
