/**
 * Property tests for the XML documents (sitemaps, Atom and RSS): whatever text
 * and paths they are given, the output is well-formed XML, and the text and
 * URLs read back are the inputs.
 */
import { describe, expect, it } from "vite-plus/test";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as fc from "fast-check";
import { renderAtom } from "@thomasfosterau/effect-ext/AtomFeed";
import { renderRss } from "@thomasfosterau/effect-ext/RssFeed";
import { renderSitemap } from "@thomasfosterau/effect-ext/Sitemap";
import { Origin } from "@thomasfosterau/effect-ext/Origin";
import * as UrlPath from "@thomasfosterau/effect-ext/UrlPath";

const BASE = Origin.make("https://example.com");

/** XML 1.0's `Char` production. */
const XML_CHAR = /^[\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]*$/u;

const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
} as const;

const unescape = (text: string): string =>
  text.replace(/&(#x[0-9A-Fa-f]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, ref: keyof typeof ENTITIES) =>
    ref.startsWith("#x")
      ? String.fromCodePoint(Number.parseInt(ref.slice(2), 16))
      : ref.startsWith("#")
        ? String.fromCodePoint(Number.parseInt(ref.slice(1), 10))
        : ENTITIES[ref],
  );

const TAG = /^<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>$/;

interface Scan {
  /** The elements still open, innermost last, and whether each has text yet. */
  readonly open: ReadonlyArray<{ readonly name: string; readonly text: boolean }>;
  /** Each element's text, unescaped, by name, in document order. */
  readonly texts: ReadonlyArray<readonly [string, string]>;
  readonly errors: ReadonlyArray<string>;
}

const EMPTY: Scan = { open: [], texts: [], errors: [] };

const step = (scan: Scan, token: string): Scan => {
  if (!token.startsWith("<")) {
    const element = Arr.last(scan.open);
    return {
      open: Option.match(element, {
        onNone: () => scan.open,
        onSome: (e) => [...scan.open.slice(0, -1), { name: e.name, text: true }],
      }),
      texts: Option.match(element, {
        onNone: () => scan.texts,
        onSome: (e) => [...scan.texts, [e.name, unescape(token)] as const],
      }),
      errors: token.includes(">") ? [...scan.errors, `stray > in ${token}`] : scan.errors,
    };
  }
  const tag = TAG.exec(token);
  if (tag === null) return { ...scan, errors: [...scan.errors, `bad tag ${token}`] };
  const [, closing, name = "", , selfClosing] = tag;
  if (selfClosing === "/") return scan;
  if (closing !== "/") return { ...scan, open: [...scan.open, { name, text: false }] };
  const element = Arr.last(scan.open);
  return {
    open: scan.open.slice(0, -1),
    texts: Option.exists(element, (e) => !e.text)
      ? [...scan.texts, [name, ""] as const]
      : scan.texts,
    errors: Option.exists(element, (e) => e.name === name)
      ? scan.errors
      : [...scan.errors, `</${name}> closes the wrong element`],
  };
};

/**
 * A small well-formedness check: only XML characters; every `&` starts a
 * predefined or numeric reference; every tag is closed in order; attribute
 * values are quoted with no `<` in them. Returns what is wrong, and each
 * element's text by name.
 */
const check = (xml: string) => {
  const scan = Arr.reduce(xml.replace(/^<\?xml [^?]*\?>/, "").split(/(?=<)|(?<=>)/), EMPTY, step);
  const errors = [
    ...(XML_CHAR.test(xml) ? [] : ["a character XML forbids"]),
    ...(/&(?!(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9A-Fa-f]+);)/.test(xml) ? ["a bare &"] : []),
    ...scan.errors,
    ...scan.open.map((e) => `<${e.name}> left open`),
  ];
  const textsOf = (name: string) =>
    Arr.map(
      Arr.filter(scan.texts, ([n]) => n === name),
      ([, t]) => t,
    );
  return { errors, textsOf };
};

/** Text with the characters XML escapes, and some it forbids. */
const text = fc.oneof(
  fc.string({ unit: fc.constantFrom("a", " ", "&", "<", ">", '"', "'", "é", "\u0001", "\uFFFE") }),
  fc.string({ unit: "grapheme" }),
);
const xmlText = (s: string) =>
  s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "");

const path = fc
  .string({ unit: fc.constantFrom("a", "/", "&", "<", '"', "'", "?", "=", "#", " ", "é", "%") })
  // `//host` would be a network-path reference, which `UrlPath` refuses.
  .map((p) => UrlPath.parse(`/${p.replace(/^\/+/, "")}`))
  .filter(Option.isSome)
  .map(({ value }) => value);

const when = DateTime.makeUnsafe("2026-01-02T00:00:00Z");

describe("XML document properties", () => {
  it("renders a well-formed sitemap whose locations read back as the URLs", () => {
    fc.assert(
      fc.property(fc.array(path, { maxLength: 5 }), (paths) => {
        const { errors, textsOf } = check(
          renderSitemap(
            BASE,
            paths.map((p) => ({ path: p })),
          ),
        );
        expect(errors).toStrictEqual([]);
        expect(textsOf("loc")).toStrictEqual(paths.map((p) => new URL(p, BASE).toString()));
      }),
    );
  });

  it("renders a well-formed Atom feed whose titles read back", () => {
    fc.assert(
      fc.property(
        text,
        fc.array(fc.tuple(path, text, text), { maxLength: 4 }),
        (title, entries) => {
          const { errors, textsOf } = check(
            renderAtom(
              { base: BASE, title, updated: when, subtitle: title },
              entries.map(([p, t, summary]) => ({
                path: p,
                title: t,
                updated: when,
                summary,
                content: summary,
              })),
            ),
          );
          expect(errors).toStrictEqual([]);
          expect(textsOf("title")).toStrictEqual(
            [title, ...entries.map(([, t]) => t)].map(xmlText),
          );
        },
      ),
    );
  });

  it("renders a well-formed RSS feed whose titles read back", () => {
    fc.assert(
      fc.property(text, fc.array(fc.tuple(path, text, text), { maxLength: 4 }), (title, items) => {
        const { errors, textsOf } = check(
          renderRss(
            { base: BASE, title, description: title },
            items.map(([p, t, content]) => ({ path: p, title: t, content, categories: [t] })),
          ),
        );
        expect(errors).toStrictEqual([]);
        expect(textsOf("title")).toStrictEqual([title, ...items.map(([, t]) => t)].map(xmlText));
      }),
    );
  });
});
