import { describe, expect, it } from "vite-plus/test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as fc from "fast-check";
import * as Panic from "@thomasfosterau/effect-ext/Panic";
import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor";
import { minErrors, search } from "../../src/internal/text-anchor/approx.ts";

// The selector examples of the Web Annotation Data Model, §4.2.
const specExamples: ReadonlyArray<unknown> = [
  {
    type: "FragmentSelector",
    conformsTo: "http://www.w3.org/TR/media-frags/",
    value: "xywh=50,50,640,480",
  },
  { type: "CssSelector", value: "#elemid > .elemclass + p" },
  { type: "XPathSelector", value: "/html/body/p[2]/table/tr[2]/td[3]/span" },
  {
    type: "TextQuoteSelector",
    exact: "anotation",
    prefix: "this is an ",
    suffix: " that has some",
  },
  { type: "TextPositionSelector", start: 412, end: 795 },
  { type: "DataPositionSelector", start: 4096, end: 4104 },
  { type: "SvgSelector", id: "http://example.org/svg1" },
  {
    type: "SvgSelector",
    value: "<svg:svg> ... </svg:svg>",
  },
  {
    type: "RangeSelector",
    startSelector: { type: "XPathSelector", value: "//table[1]/tr[1]/td[2]" },
    endSelector: { type: "XPathSelector", value: "//table[1]/tr[1]/td[4]" },
  },
  {
    type: "FragmentSelector",
    value: "para5",
    refinedBy: {
      type: "TextQuoteSelector",
      exact: "Selected Text",
      prefix: "text before the ",
      suffix: " and text after it",
    },
  },
  {
    type: "XPathSelector",
    value: "/html/body/p[2]",
    refinedBy: {
      type: "TextPositionSelector",
      start: 3,
      end: 10,
      refinedBy: { type: "TextQuoteSelector", exact: "deep" },
    },
  },
];

const anchored = (
  text: string,
  selectors: TextAnchor.Selector | ReadonlyArray<TextAnchor.Selector>,
) =>
  Result.map(TextAnchor.anchor(text, selectors), (found) => ({
    text: Arr.fromIterable(text).slice(found.start, found.end).join(""),
    method: found.method,
  }));

const reason = (result: Result.Result<unknown, TextAnchor.AnchorError>) =>
  Result.isFailure(result) ? result.failure.reason : "anchored";

const levenshtein = (a: string, b: string): number => {
  const row = Arr.makeBy(b.length + 1, (j) => j);
  Arr.forEach(Arr.fromIterable(a), (ca, i) => {
    let diag = row[0] ?? 0;
    row[0] = i + 1;
    Arr.forEach(Arr.fromIterable(b), (cb, j) => {
      const up = row[j + 1] ?? 0;
      row[j + 1] = Math.min(diag + (ca === cb ? 0 : 1), (row[j] ?? 0) + 1, up + 1);
      diag = up;
    });
  });
  return row[b.length] ?? 0;
};

describe("TextAnchor selectors", () => {
  it("decode and re-encode the specification's examples unchanged", () => {
    Arr.forEach(specExamples, (json) => {
      const selector = Schema.decodeUnknownSync(TextAnchor.Selector)(json);
      expect(Schema.encodeSync(TextAnchor.Selector)(selector)).toStrictEqual(json);
    });
  });

  it("refuses positions that are negative or fractional", () => {
    expect(
      Schema.is(TextAnchor.TextPositionSelector)({
        type: "TextPositionSelector",
        start: -1,
        end: 2,
      }),
    ).toBe(false);
    expect(
      Schema.is(TextAnchor.TextPositionSelector)({
        type: "TextPositionSelector",
        start: 0,
        end: 1.5,
      }),
    ).toBe(false);
  });
});

describe("TextAnchor offsets", () => {
  it("count code points, not UTF-16 code units", () => {
    const text = "a😀b";
    expect(TextAnchor.stringIndex(text, 2)).toStrictEqual(Option.some(3));
    expect(TextAnchor.stringIndex(text, 3)).toStrictEqual(Option.some(4));
    expect(TextAnchor.stringIndex(text, 4)).toStrictEqual(Option.none());
    expect(TextAnchor.codePointOffset(text, 4)).toBe(3);
  });
});

describe("TextAnchor.describe", () => {
  it("keeps the asked-for context, clipped at the ends of the text", () => {
    const { quote, position } = TextAnchor.describe(
      "abcdefghij",
      { start: 1, end: 3 },
      { context: 3 },
    );
    expect(quote).toStrictEqual({
      type: "TextQuoteSelector",
      exact: "bc",
      prefix: "a",
      suffix: "def",
    });
    expect(position).toStrictEqual({ type: "TextPositionSelector", start: 1, end: 3 });
  });

  it("counts context and offsets in code points, across emoji and combining marks", () => {
    const text = "👩‍👩‍👧 café ño é";
    const { quote, position } = TextAnchor.describe(text, { start: 6, end: 11 }, { context: 2 });
    expect(quote.exact).toBe(Arr.fromIterable(text).slice(6, 11).join(""));
    expect(quote.prefix).toBe(Arr.fromIterable(text).slice(4, 6).join(""));
    expect(position).toStrictEqual({ type: "TextPositionSelector", start: 6, end: 11 });
  });

  it("throws an IndexOutOfBoundsError for a range outside the text", () => {
    expect(() => TextAnchor.describe("abc", { start: 2, end: 4 })).toThrow(
      Panic.IndexOutOfBoundsError,
    );
    expect(() => TextAnchor.describe("abc", { start: 2, end: 1 })).toThrow(
      Panic.IndexOutOfBoundsError,
    );
  });
});

describe("TextAnchor.anchor", () => {
  const original =
    "In the beginning the Universe was created. This has made a lot of people very angry and been widely regarded as a bad move.";
  const range = { start: 43, end: 79 };
  const { quote, position } = TextAnchor.describe(original, range);
  const passage = original.slice(range.start, range.end);

  it("uses the position when the text has not changed", () => {
    expect(anchored(original, [quote, position])).toStrictEqual(
      Result.succeed({ text: passage, method: "position" }),
    );
  });

  it("finds the quote after an edit before the passage", () => {
    const edited = `Prologue. ${original.replace("Universe", "whole universe")}`;
    expect(anchored(edited, [quote, position])).toStrictEqual(
      Result.succeed({ text: passage, method: "quote" }),
    );
  });

  it("keeps the position after an edit after the passage", () => {
    const edited = original.replace("bad move", "terrible idea");
    expect(anchored(edited, [quote, position])).toStrictEqual(
      Result.succeed({ text: passage, method: "position" }),
    );
  });

  it("finds the edited passage after an edit inside it", () => {
    const edited = original.replace("a lot of people", "lots of people");
    expect(anchored(edited, [quote, position])).toStrictEqual(
      Result.succeed({ text: "This has made lots of people very a", method: "fuzzy" }),
    );
  });

  it("fails with NotFound when the passage is gone", () => {
    const edited = original.replace(passage, "Nothing else happened that day, so we went home.");
    expect(reason(TextAnchor.anchor(edited, [quote, position]))).toBe("NotFound");
  });

  it("fails with NotFound for a position past the end with no quote", () => {
    expect(
      reason(TextAnchor.anchor("short", { type: "TextPositionSelector", start: 2, end: 9 })),
    ).toBe("NotFound");
  });

  it("fails with NoTextSelector when no selector describes plain text", () => {
    expect(reason(TextAnchor.anchor(original, { type: "CssSelector", value: "p" }))).toBe(
      "NoTextSelector",
    );
  });

  it("chooses among repeated quotes by their context", () => {
    const text = "red apple, green apple, blue apple";
    const target = TextAnchor.describe(text, { start: 17, end: 22 }, { context: 6 }).quote;
    const shifted = `>> ${text}`;
    expect(
      TextAnchor.anchor(shifted, target).pipe(Result.map((found) => found.start)),
    ).toStrictEqual(Result.succeed(20));
  });

  it("anchors in code points when emoji and combining marks precede the passage", () => {
    const text = "e\u0301te\u0301 🎉🎉 the anchored passage";
    const described = TextAnchor.describe(text, { start: 10, end: 28 });
    const edited = `🌍 ${text.replace("🎉🎉", "🎉")}`;
    expect(anchored(edited, [described.quote, described.position])).toStrictEqual(
      Result.succeed({ text: Arr.fromIterable(text).slice(10, 28).join(""), method: "quote" }),
    );
  });

  it("anchors a RangeSelector of quotes from the start of one to the end of the other", () => {
    const selector: TextAnchor.RangeSelector = {
      type: "RangeSelector",
      startSelector: { type: "TextQuoteSelector", exact: "This has" },
      endSelector: { type: "TextQuoteSelector", exact: "very angry" },
    };
    expect(anchored(original, selector)).toStrictEqual(
      Result.succeed({ text: "This has made a lot of people very angry", method: "quote" }),
    );
  });

  it("anchors a refinement inside its parent's passage", () => {
    const selector: TextAnchor.TextQuoteSelector = {
      type: "TextQuoteSelector",
      exact: "This has made a lot of people",
      refinedBy: { type: "TextQuoteSelector", exact: "a" },
    };
    expect(
      TextAnchor.anchor(original, selector).pipe(Result.map((found) => found.start)),
    ).toStrictEqual(Result.succeed(original.indexOf("This has made a") + "This h".length));
  });
});

describe("approximate search", () => {
  const alphabet = fc.string({ unit: fc.constantFrom("a", "b", "c"), maxLength: 12 });

  it("finds the fewest edits that make the pattern a substring", () => {
    fc.assert(
      fc.property(alphabet, alphabet, (text, pattern) => {
        const substrings = Arr.flatMap(Arr.range(0, text.length), (i) =>
          Arr.map(Arr.range(i, text.length), (j) => text.slice(i, j)),
        );
        const brute = Math.min(...Arr.map(substrings, (s) => levenshtein(s, pattern)));
        expect(minErrors(text, pattern)).toBe(brute);
      }),
    );
  });

  it("reports occurrences whose span is within their stated errors", () => {
    fc.assert(
      fc.property(alphabet, alphabet, fc.nat(4), (text, pattern, k) => {
        Arr.forEach(search(text, pattern, Math.min(k, pattern.length - 1)), (occurrence) => {
          expect(
            levenshtein(text.slice(occurrence.start, occurrence.end), pattern),
          ).toBeLessThanOrEqual(occurrence.errors);
        });
      }),
    );
  });

  it("reports every end position a brute force finds", () => {
    fc.assert(
      fc.property(alphabet, alphabet, fc.nat(4), (text, pattern, k0) => {
        const k = Math.min(k0, pattern.length - 1);
        if (k < 0) return;
        const ends = Arr.filter(Arr.range(0, text.length), (j) =>
          Arr.some(Arr.range(0, j), (i) => levenshtein(text.slice(i, j), pattern) <= k),
        );
        expect(Arr.map(search(text, pattern, k), (o) => o.end)).toStrictEqual(ends);
      }),
    );
  });
});
