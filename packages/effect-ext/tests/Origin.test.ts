import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Origin from "@thomasfosterau/effect-ext/Origin";

const parsed = (input: string) => Option.getOrUndefined(Origin.parse(input));
const originOf = (url: string | URL) => Option.getOrUndefined(Origin.of(url));

describe("Origin", () => {
  it.each([
    ["https://example.com", "https://example.com"],
    ["HTTPS://Example.com:443/", "https://example.com"],
    ["http://localhost:5173", "http://localhost:5173"],
    ["https://[::1]:8443/", "https://[::1]:8443"],
    ["https://bücher.example", "https://xn--bcher-kva.example"],
    ["wss://example.com", "wss://example.com"],
  ])("parses %j as %j", (input, expected) => {
    expect(parsed(input)).toBe(expected);
  });

  it.each([
    "",
    "null",
    "*",
    "example.com",
    "//example.com",
    "https://example.com/blog",
    "https://example.com/?q",
    "https://example.com/#top",
    "https://user:pw@example.com",
    "https://example.com, https://evil.test",
    "blob:https://example.com/0",
    "data:,x",
    "file:///etc/passwd",
    "mailto:ada@example.com",
  ])("refuses %j", (input) => {
    expect(parsed(input)).toBeUndefined();
  });

  it("holds only the canonical spelling", () => {
    const is = Schema.is(Origin.Origin);
    expect([
      is("https://example.com"),
      is("https://example.com/"),
      is("https://Example.com"),
    ]).toEqual([true, false, false]);
  });

  it("reads any URL's origin, and none from an opaque one", () => {
    expect(originOf("https://user:pw@Example.com:8443/a?b#c")).toBe("https://example.com:8443");
    expect(originOf(new URL("https://example.com@evil.test/"))).toBe("https://evil.test");
    expect(originOf("blob:https://example.com/0")).toBe("https://example.com");
    expect(originOf("data:,x")).toBeUndefined();
    expect(originOf("/relative")).toBeUndefined();
  });

  it("gives the root URL", () => {
    expect(Origin.toUrl(Origin.Origin.make("http://localhost:5173"))).toBe(
      "http://localhost:5173/",
    );
  });
});
