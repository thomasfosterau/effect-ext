import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { Origin } from "@thomasfosterau/effect-ext/Origin";
import * as Url from "@thomasfosterau/effect-ext/Url";
import * as UrlPath from "@thomasfosterau/effect-ext/UrlPath";

const parsed = (input: string) => Option.getOrUndefined(UrlPath.parse(input));
const joined = (...segments: ReadonlyArray<string>) =>
  Option.getOrUndefined(UrlPath.fromSegments(...segments));
const pathOf = (url: string | URL) => Option.getOrUndefined(UrlPath.of(url));

describe("UrlPath", () => {
  it.each([
    ["/", "/"],
    ["/a/../b/./c", "/b/c"],
    ["/café?q=a b#top", "/caf%C3%A9?q=a%20b#top"],
    ["/a//b", "/a//b"],
    ["/@evil.test", "/@evil.test"],
    ["/a?next=//evil.test", "/a?next=//evil.test"],
  ])("parses %j as %j", (input, expected) => {
    expect(parsed(input)).toBe(expected);
  });

  it.each([
    "",
    "posts/1",
    "?q",
    "https://evil.test/",
    "javascript:alert(1)",
    "//evil.test/x",
    "///evil.test/x",
    "/\\evil.test/x",
    "/\t/evil.test/x",
    "/.//evil.test/x",
    "/a/..//evil.test/x",
    "//path.invalid/x",
  ])("refuses %j", (input) => {
    expect(parsed(input)).toBeUndefined();
  });

  it("reads the path of a URL", () => {
    expect(pathOf("https://user:pw@example.com:8443/a?b#c")).toBe("/a?b#c");
    expect(pathOf(new URL("https://example.com"))).toBe("/");
    expect(pathOf("https://example.com//double")).toBeUndefined();
    expect(pathOf("mailto:ada@example.com")).toBeUndefined();
    expect(pathOf("/relative")).toBeUndefined();
  });

  it("keeps each segment whole", () => {
    expect(joined()).toBe("/");
    expect(joined("a/b", "c?d#e", "100%", "é")).toBe("/a%2Fb/c%3Fd%23e/100%25/%C3%A9");
    expect(joined("%2e%2e")).toBe("/%252e%252e");
    expect(joined("a", "..")).toBeUndefined();
    expect(joined(".")).toBeUndefined();
    expect(joined("", "evil.test")).toBeUndefined();
  });

  it("resolves on an origin to a canonical URL", () => {
    const url = UrlPath.on(UrlPath.UrlPath.make("/a?b"), Origin.make("https://example.com"));
    expect(url).toBe("https://example.com/a?b");
    expect(Url.is({})(url)).toBe(true);
  });
});
