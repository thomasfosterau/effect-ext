import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as fc from "fast-check";
import * as EncodedBytes from "@thomasfosterau/effect-ext/EncodedBytes";

const base64 = Schema.decodeOption(EncodedBytes.Base64StringFromString);
const base64Url = Schema.decodeOption(EncodedBytes.Base64UrlStringFromString);
const hex = Schema.decodeOption(EncodedBytes.HexStringFromString);

describe("EncodedBytes", () => {
  it("encodes to a canonical string that decodes to the same bytes", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 200 }), (bytes) => {
        const asBase64 = EncodedBytes.encodeBase64(bytes);
        const asBase64Url = EncodedBytes.encodeBase64Url(bytes);
        const asHex = EncodedBytes.encodeHex(bytes);
        expect(Schema.is(EncodedBytes.Base64String)(asBase64)).toBe(true);
        expect(Schema.is(EncodedBytes.Base64UrlString)(asBase64Url)).toBe(true);
        expect(Schema.is(EncodedBytes.HexString)(asHex)).toBe(true);
        expect(Uint8Array.from(EncodedBytes.decodeBase64(asBase64))).toEqual(bytes);
        expect(Uint8Array.from(EncodedBytes.decodeBase64Url(asBase64Url))).toEqual(bytes);
        expect(Uint8Array.from(EncodedBytes.decodeHex(asHex))).toEqual(bytes);
      }),
    );
  });

  it("accepts only text its own encoder would write, once normalised", () => {
    fc.assert(
      fc.property(
        fc.string({ unit: fc.constantFrom(...Array.from("ABgQw8+/-_= ")), maxLength: 9 }),
        (text) => {
          Option.map(base64(text), (value) =>
            expect(EncodedBytes.encodeBase64(EncodedBytes.decodeBase64(value))).toBe(value),
          );
          Option.map(base64Url(text), (value) =>
            expect(EncodedBytes.encodeBase64Url(EncodedBytes.decodeBase64Url(value))).toBe(value),
          );
        },
      ),
      { numRuns: 1000 },
    );
  });

  it("normalises padding, whitespace and case", () => {
    expect(base64("+/8")).toStrictEqual(Option.some("+/8="));
    expect(base64("aGVs\r\nbG8=")).toStrictEqual(Option.some("aGVsbG8="));
    expect(base64Url("-_8=")).toStrictEqual(Option.some("-_8"));
    expect(hex("DEADbeef")).toStrictEqual(Option.some("deadbeef"));
  });

  it.each(["A", "AAAAA", "AA=", "AAA==", "A===", "=", "AAAA=", "AA==AA==", "-_8=", "AB==", "AAB="])(
    "refuses %j as base64",
    (text) => {
      expect(base64(text)).toStrictEqual(Option.none());
    },
  );

  it("keeps the alphabets apart", () => {
    expect(base64Url("+/8")).toStrictEqual(Option.none());
    expect(hex("0xff")).toStrictEqual(Option.none());
    expect(hex("fff")).toStrictEqual(Option.none());
  });

  it("checks tens of megabytes without running out of stack", () => {
    const large = "AbC9".repeat(5_000_000);
    expect(Schema.is(EncodedBytes.Base64String)(large)).toBe(true);
  });
});
