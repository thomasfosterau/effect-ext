/** Property tests for the robots.txt grammar and matcher: totality, a canonical encoding, and decisions that survive re-encoding and percent-encoding. */
import { describe, expect, it } from "vite-plus/test";
import * as Arr from "effect/Array";
import * as fc from "fast-check";
import { encode, isAllowed, parse } from "@thomasfosterau/effect-ext/Robots";

const AGENTS = ["ExampleBot", "OtherBot", "*"] as const;

const pathChars = fc.constantFrom("a", "b", "/", "-", ".", "_", "~", "*", "$", "?", "=");
const pattern = fc.string({ unit: pathChars, maxLength: 8 }).map((p) => `/${p}`);

/** A line a robots.txt might hold, well-formed or not. */
const line = fc.oneof(
  fc.constantFrom(...AGENTS).map((agent) => `User-agent: ${agent}`),
  pattern.map((p) => `Allow: ${p}`),
  pattern.map((p) => `Disallow: ${p}`),
  fc.constant("Disallow:"),
  fc.nat(60).map((n) => `Crawl-delay: ${n}`),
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
  .map((p) => `/${p}`);

const UNRESERVED = /[A-Za-z0-9\-._~]/;

/** `path` with its `i`th unreserved character percent-encoded, upper- or lower-case. */
const percentEncodeOne = (p: string, i: number, lower: boolean): string =>
  Arr.match(
    Array.from(p).flatMap((c, j) => (UNRESERVED.test(c) ? [j] : [])),
    {
      onEmpty: () => p,
      onNonEmpty: (positions) => {
        const at = positions[i % positions.length] ?? 0;
        const hex = p.charCodeAt(at).toString(16).toUpperCase().padStart(2, "0");
        return `${p.slice(0, at)}%${lower ? hex.toLowerCase() : hex}${p.slice(at + 1)}`;
      },
    },
  );

describe("Robots properties", () => {
  it("parses any string without throwing", () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        expect(encode(parse(s))).toBeTypeOf("string");
      }),
    );
  });

  it("encodes to a canonical form that encodes to itself", () => {
    fc.assert(
      fc.property(robotsTxt, (s) => {
        const once = encode(parse(s));
        expect(encode(parse(once))).toBe(once);
      }),
    );
  });

  it("decides every path the same after re-encoding", () => {
    fc.assert(
      fc.property(robotsTxt, fc.constantFrom(...AGENTS), path, (s, agent, p) => {
        const parsed = parse(s);
        expect(isAllowed(parse(encode(parsed)), agent, p)).toBe(isAllowed(parsed, agent, p));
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
        (s, agent, p, i, lower) => {
          const parsed = parse(s);
          expect(isAllowed(parsed, agent, percentEncodeOne(p, i, lower))).toBe(
            isAllowed(parsed, agent, p),
          );
        },
      ),
    );
  });
});
