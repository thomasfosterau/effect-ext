import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Headers from "effect/http/Headers";
import { Directives } from "@thomasfosterau/effect-ext/Crawl";

const TOKEN = "ExampleBot";

describe("Directives.fromHeaderValue", () => {
  it("reads generic directives, case-insensitively", () => {
    const directives = Directives.fromHeaderValue("NoIndex, noarchive, unknown", TOKEN);
    expect(directives.noindex).toBe(true);
    expect(directives.noarchive).toBe(true);
    expect(directives.nofollow).toBe(false);
  });

  it("expands none to noindex and nofollow", () => {
    const directives = Directives.fromHeaderValue("none", TOKEN);
    expect([directives.noindex, directives.nofollow]).toStrictEqual([true, true]);
  });

  it("applies a user-agent prefix to the rest of the value, and only to that agent", () => {
    const value = "googlebot: noindex, nofollow, examplebot/2.0: noai";
    expect(Directives.fromHeaderValue(value, TOKEN)).toStrictEqual({
      ...Directives.empty,
      noai: true,
    });
    expect(Directives.fromHeaderValue(value, "Googlebot").noindex).toBe(true);
    // A substring is not a match.
    expect(Directives.fromHeaderValue("Example: noindex", TOKEN).noindex).toBe(false);
  });

  it("keeps an unavailable_after date whole, commas included, and does not read it as an agent", () => {
    const directives = Directives.fromHeaderValue(
      "unavailable_after: Wednesday, 25-Jun-2025 15:00:00 GMT, noarchive",
      TOKEN,
    );
    expect(directives.unavailableAfter).toStrictEqual(
      Option.some("Wednesday, 25-Jun-2025 15:00:00 GMT"),
    );
    expect(directives.noarchive).toBe(true);
  });

  it("ignores empty parts and a prefix with nothing after it, and keeps the first unavailable_after", () => {
    const directives = Directives.fromHeaderValue(
      "examplebot:, , noindex,, unavailable_after: 2030-01-01, unavailable_after: 2040-01-01",
      TOKEN,
    );
    expect(directives.noindex).toBe(true);
    expect(directives.unavailableAfter).toStrictEqual(Option.some("2030-01-01"));
    expect(
      Directives.fromHeaderValue("unavailable_after: 1 Jan 2030, max-snippet: 20", TOKEN)
        .unavailableAfter,
    ).toStrictEqual(Option.some("1 Jan 2030"));
    expect(Directives.fromHeaderValue("unavailable_after", TOKEN).unavailableAfter).toStrictEqual(
      Option.none(),
    );
  });

  it("reads a response's X-Robots-Tag header", () => {
    expect(
      Directives.fromHeaders(Headers.fromInput({ "X-Robots-Tag": "noarchive" }), TOKEN).noarchive,
    ).toBe(true);
    expect(Directives.fromHeaders(Headers.fromInput({}), TOKEN)).toStrictEqual(Directives.empty);
  });
});

describe("Directives.fromMeta", () => {
  it("reads robots and the crawler's own name, nothing else", () => {
    expect(Directives.fromMeta("ROBOTS", "noindex", TOKEN).noindex).toBe(true);
    expect(Directives.fromMeta("examplebot", "nofollow", TOKEN).nofollow).toBe(true);
    expect(Directives.fromMeta("description", "noindex", TOKEN)).toStrictEqual(Directives.empty);
  });

  it("combines to the most restrictive reading", () => {
    const combined = Directives.combine(
      Directives.fromHeaderValue("unavailable_after: 2030-01-01", TOKEN),
      Directives.fromMeta("robots", "noimageai", TOKEN),
    );
    expect(combined.noimageai).toBe(true);
    expect(combined.unavailableAfter).toStrictEqual(Option.some("2030-01-01"));
  });
});
