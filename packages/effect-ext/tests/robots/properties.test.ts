/** Property tests for the robots.txt grammar and matcher: totality, a canonical encoding, and decisions that survive re-encoding and percent-encoding. */
import { describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as fc from "fast-check";
import { encode, isAllowed, parse } from "@thomasfosterau/effect-ext/Robots";

const AGENTS = ["ExampleBot", "OtherBot", "*"] as const;

const pathChars = fc.constantFrom("a", "b", "/", "-", ".", "_", "~", "*", "$", "?", "=");
const pattern = fc.string({ unit: pathChars, maxLength: 8 }).map((text) => `/${text}`);

/** A line a robots.txt might hold, well-formed or not. */
const line = fc.oneof(
  fc.constantFrom(...AGENTS).map((agent) => `User-agent: ${agent}`),
  pattern.map((text) => `Allow: ${text}`),
  pattern.map((text) => `Disallow: ${text}`),
  fc.constant("Disallow:"),
  fc.nat(60).map((count) => `Crawl-delay: ${count}`),
  fc.constant("Sitemap: https://example.com/sitemap.xml"),
  fc.constant("# a comment"),
  fc.constant(""),
  fc.string({ maxLength: 20 }),
);

const robotsTxt = fc
  .tuple(fc.array(line, { maxLength: 16 }), fc.constantFrom("\n", "\r\n", "\r"))
  .map(([lines, eol]) => lines.join(eol));

const path = fc
  .string({ unit: fc.constantFrom("a", "b", "/", "-", ".", "_", "~", "?", "="), maxLength: 10 })
  .map((text) => `/${text}`);

const UNRESERVED = /[A-Za-z0-9\-._~]/;

/** `path` with its `i`th unreserved character percent-encoded, upper- or lower-case. */
const percentEncodeOne = (text: string, index: number, lower: boolean): string =>
  Array.match(
    globalThis.Array.from(text).flatMap((character, innerIndex) =>
      UNRESERVED.test(character) ? [innerIndex] : [],
    ),
    {
      onEmpty: () => text,
      onNonEmpty: (positions) => {
        const at = positions[index % positions.length] ?? 0;
        const hex = text.charCodeAt(at).toString(16).toUpperCase().padStart(2, "0");
        return `${text.slice(0, at)}%${lower ? hex.toLowerCase() : hex}${text.slice(at + 1)}`;
      },
    },
  );

describe("Robots properties", () => {
  it("parses any string without throwing", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(encode(parse(text))).toBeTypeOf("string");
      }),
    );
  });

  it("encodes to a canonical form that encodes to itself", () => {
    fc.assert(
      fc.property(robotsTxt, (text) => {
        const once = encode(parse(text));
        expect(encode(parse(once))).toBe(once);
      }),
    );
  });

  it("decides every path the same after re-encoding", () => {
    fc.assert(
      fc.property(robotsTxt, fc.constantFrom(...AGENTS), path, (text, agent, part) => {
        const parsed = parse(text);
        expect(isAllowed(parse(encode(parsed)), agent, part)).toBe(isAllowed(parsed, agent, part));
      }),
    );
  });

  it("decides a path the same when an unreserved character is percent-encoded", () => {
    fc.assert(
      fc.property(
        robotsTxt,
        fc.constantFrom(...AGENTS),
        path,
        fc.nat(),
        fc.boolean(),
        (text, agent, part, index, lower) => {
          const parsed = parse(text);
          expect(isAllowed(parsed, agent, percentEncodeOne(part, index, lower))).toBe(
            isAllowed(parsed, agent, part),
          );
        },
      ),
    );
  });
});
