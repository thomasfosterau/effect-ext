import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as PhoneNumber from "@thomasfosterau/effect-ext/PhoneNumber";

const parsed = (input: string) => Option.getOrUndefined(PhoneNumber.parse(input));

describe("PhoneNumber", () => {
  it.each([
    ["+61491570006", "+61491570006"],
    [" +61 491 570 006 ", "+61491570006"],
    ["+1 (202) 555-0123", "+12025550123"],
    ["+1.202.555.0123", "+12025550123"],
    ["+1\u00a0202\u2013555\u20110123", "+12025550123"],
    ["+39 06 698 82019", "+390669882019"],
    ["+6834000", "+6834000"],
    ["+123456789012345", "+123456789012345"],
  ])("parses %j as %j", (input, expected) => {
    expect(parsed(input)).toBe(expected);
  });

  it.each([
    "",
    "+",
    "0491 570 006",
    "0061491570006",
    "61491570006",
    "+0491570006",
    "+44 (0)20 7946 0000",
    "+44 ( 0 ) 20 7946 0000",
    "+123456",
    "+1234567890123456",
    "+1 800 FLOWERS",
    "+12025550123x89",
    "++12025550123",
    "+١٢٠٢٥٥٥٠١٢٣",
  ])("refuses %j", (input) => {
    expect(parsed(input)).toBeUndefined();
  });

  it("holds only the canonical spelling", () => {
    expect(Schema.is(PhoneNumber.PhoneNumber)("+1 202 555 0123")).toBe(false);
  });
});
