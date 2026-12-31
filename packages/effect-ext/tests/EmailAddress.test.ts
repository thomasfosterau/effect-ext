import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as EmailAddress from "@thomasfosterau/effect-ext/EmailAddress";

const parsed = (input: string) => Option.getOrUndefined(EmailAddress.parse(input));

describe("EmailAddress", () => {
  it.each([
    ["ada@example.com", "ada@example.com"],
    ["Ada.Lovelace+news@Example.COM", "Ada.Lovelace+news@example.com"],
    ["\tada@example.com \n", "ada@example.com"],
    ["o'hara!#$%&*/=?^_`{|}~-@example.com", "o'hara!#$%&*/=?^_`{|}~-@example.com"],
    ["ada@bücher.example", "ada@xn--bcher-kva.example"],
    [`${"a".repeat(64)}@example.com`, `${"a".repeat(64)}@example.com`],
  ])("accepts %j as %j", (input, expected) => {
    expect(parsed(input)).toBe(expected);
  });

  it.each([
    "",
    "@",
    "ada",
    "ada@",
    "@example.com",
    "ada@@example.com",
    "eve@evil.test@example.com",
    ".ada@example.com",
    "ada.@example.com",
    "a..b@example.com",
    "a b@example.com",
    '"a b"@example.com',
    "adá@example.com",
    "Ada <ada@example.com>",
    "ada@example.com, eve@evil.test",
    "ada@example.com\r\nBcc: eve@evil.test",
    "ada@localhost",
    "ada@example.com.",
    "ada@-example.com",
    "ada@exa_mple.com",
    "ada@example..com",
    "ada@192.0.2.1",
    "ada@[192.0.2.1]",
    "ada@example.com/path",
    "ada@example.com:25",
    `${"a".repeat(65)}@example.com`,
  ])("refuses %j", (input) => {
    expect(parsed(input)).toBeUndefined();
  });

  it("caps the whole address at 254 characters", () => {
    const local = "a".repeat(64);
    const labels = `${"b".repeat(63)}.${"c".repeat(63)}`;
    const at = (last: number) => `${local}@${labels}.${"d".repeat(last - 4)}.com`;
    expect(at(61)).toHaveLength(254);
    expect(parsed(at(61))).toBe(at(61));
    expect(parsed(at(62))).toBeUndefined();
  });

  it("holds only the canonical spelling", () => {
    const is = Schema.is(EmailAddress.EmailAddress);
    expect([is("Ada@example.com"), is("ada@Example.com"), is(" ada@example.com")]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("takes an address apart, and folds only the local part's case", () => {
    const address = EmailAddress.EmailAddress.make("Ada.L@example.com");
    expect(EmailAddress.localPart(address)).toBe("Ada.L");
    expect(EmailAddress.domain(address)).toBe("example.com");
    expect(EmailAddress.foldCase(address)).toBe("ada.l@example.com");
  });
});
