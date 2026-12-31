/** Property tests for language tags: parsing canonicalises, so parsing a parsed tag changes nothing, and case never decides a tag. */
import { describe, expect, it } from "vite-plus/test";
import * as Option from "effect/Option";
import * as fc from "fast-check";
import { LanguageTag } from "@thomasfosterau/effect-ext/Langtag";

const alnum = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");
const subtag = fc.string({ unit: fc.constantFrom(...alnum), minLength: 1, maxLength: 8 });
const tagLike = fc.array(subtag, { minLength: 1, maxLength: 6 }).map((parts) => parts.join("-"));

const flipCase = (text: string, mask: ReadonlyArray<boolean>) =>
  Array.from(text, (character, index) =>
    (mask[index % Math.max(mask.length, 1)] ?? false)
      ? character.toUpperCase()
      : character.toLowerCase(),
  ).join("");

describe("LanguageTag properties", () => {
  it("parses a parsed tag to itself", () => {
    fc.assert(
      fc.property(fc.oneof(tagLike, fc.string()), (input) => {
        Option.map(LanguageTag.parse(input), (tag) => {
          expect(LanguageTag.parse(tag)).toStrictEqual(Option.some(tag));
        });
      }),
    );
  });

  it("parses the same tag whatever the input's case", () => {
    fc.assert(
      fc.property(tagLike, fc.array(fc.boolean(), { minLength: 1 }), (input, mask) => {
        expect(LanguageTag.parse(flipCase(input, mask))).toStrictEqual(LanguageTag.parse(input));
      }),
    );
  });
});
