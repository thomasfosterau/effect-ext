// @vitest-environment happy-dom
/**
 * Unit tests for `TextSelection`, over happy-dom's document.
 */

import { afterEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import type * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { TextSelection } from "@thomasfosterau/effect-platform-browser";

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const rootOf = (html: string): Element => {
  const root = document.createElement("article");
  root.innerHTML = html;
  document.body.append(root);
  return root;
};

/** The range from character `from` of `startNode`'s text to `to` of `endNode`'s. */
const rangeIn = (startNode: Node, from: number, endNode: Node, to: number): Range => {
  const range = document.createRange();
  range.setStart(startNode, from);
  range.setEnd(endNode, to);
  return range;
};

const some = <A>(option: Option.Option<A>): A =>
  Option.getOrElse(option, () => expect.fail("expected a value"));

const element = (root: ParentNode, selector: string): Element =>
  some(Option.fromNullOr(root.querySelector(selector)));

const textNode = (root: Element, selector: string, child = 0): Node =>
  some(Option.fromUndefinedOr(element(root, selector).childNodes[child]));

const at = (start: number): TextAnchor.TextPositionSelector => ({
  type: "TextPositionSelector",
  start,
  end: start,
});

const currentSelection = (): Selection => some(Option.fromNullOr(document.getSelection()));

const describeOrThrow = (root: Element, range: Range): ReadonlyArray<TextAnchor.Selector> =>
  some(TextSelection.describe(root, range));

const anchored = (
  root: Element,
  selectors: ReadonlyArray<TextAnchor.Selector>,
): Result.Result<{ readonly text: string; readonly method: string }, string> =>
  TextSelection.anchor(root, selectors).pipe(
    Result.map((found) => ({ text: found.range.toString(), method: found.method })),
    Result.mapError((error) => error.reason),
  );

describe("TextSelection.text", () => {
  it("separates blocks once, keeps breaks and leaves out what is not rendered", () => {
    const root = rootOf(
      `<h1>Title</h1>
       <ul>
         <li>One <em>two</em></li>
         <li><p>Three</p><p></p><p>four<br>five</p></li>
       </ul>
       <script>ignored()</script><style>p{}</style><p hidden>gone</p><template>t</template>
       <p>six <!-- note --><b>seven</b> <i>eight</i></p>`,
    );
    expect(TextSelection.text(root)).toBe("Title\nOne two\nThree\nfour\nfive\nsix seven eight");
  });
});

describe("TextSelection.describe", () => {
  const html = `<p id="a">It was the best of times, it was the <b>worst</b> of times.</p><p id="b">It was the age of wisdom.</p>`;

  it("builds quote, position and a structural range for a selection in nested inline elements", () => {
    const root = rootOf(html);
    const selectors = describeOrThrow(
      root,
      rangeIn(textNode(root, "b"), 1, textNode(root, "#a", 2), 3),
    );
    expect(selectors).toStrictEqual([
      {
        type: "TextQuoteSelector",
        exact: "orst of",
        prefix: " the best of times, it was the w",
        suffix: " times.\nIt was the age of wisdom",
      },
      { type: "TextPositionSelector", start: 38, end: 45 },
      {
        type: "RangeSelector",
        startSelector: {
          type: "CssSelector",
          value: "#a",
          refinedBy: { type: "TextPositionSelector", start: 38, end: 38 },
        },
        endSelector: {
          type: "CssSelector",
          value: "#a",
          refinedBy: { type: "TextPositionSelector", start: 45, end: 45 },
        },
      },
    ]);
  });

  it("is None outside the root, for an empty range and for an empty selection", () => {
    const root = rootOf(html);
    const outside = document.createElement("p");
    outside.textContent = "elsewhere";
    document.body.append(outside);
    expect([
      Option.isNone(
        TextSelection.describe(
          root,
          rangeIn(
            some(Option.fromNullOr(outside.firstChild)),
            0,
            some(Option.fromNullOr(outside.firstChild)),
            3,
          ),
        ),
      ),
      Option.isNone(
        TextSelection.describe(root, rangeIn(textNode(root, "b"), 2, textNode(root, "b"), 2)),
      ),
      Option.isNone(TextSelection.describeSelection(root, currentSelection())),
      Option.isNone(TextSelection.describe(root, rangeIn(root, 0, root, 0))),
      Option.isNone(
        TextSelection.describe(
          root,
          rangeIn(root, root.childNodes.length, root, root.childNodes.length),
        ),
      ),
    ]).toStrictEqual([true, true, true, true, true]);
  });

  it("reads a range over whole elements, and quotes ids that are not identifiers", () => {
    const root = rootOf(`<p id="1st">One <b>two</b></p><p id='a"b'>three</p>`);
    const range = document.createRange();
    range.setStart(element(root, "b"), 0);
    range.setEnd(root, 2);
    expect(describeOrThrow(root, range)).toStrictEqual([
      { type: "TextQuoteSelector", exact: "two\nthree", prefix: "One ", suffix: "" },
      { type: "TextPositionSelector", start: 4, end: 13 },
    ]);
    const inner = document.createRange();
    inner.setStart(textNode(root, "b"), 1);
    inner.setEnd(element(root, "p:last-child"), 1);
    expect(describeOrThrow(root, inner)[2]).toStrictEqual({
      type: "RangeSelector",
      startSelector: {
        type: "CssSelector",
        value: '[id="1st"]',
        refinedBy: { type: "TextPositionSelector", start: 5, end: 5 },
      },
      endSelector: {
        type: "CssSelector",
        value: '[id="a\\"b"]',
        refinedBy: { type: "TextPositionSelector", start: 5, end: 5 },
      },
    });
  });

  it("reads the user's selection", () => {
    const root = rootOf(html);
    const selection = currentSelection();
    selection.removeAllRanges();
    selection.addRange(rangeIn(textNode(root, "b"), 0, textNode(root, "b"), 5));
    const selectors = some(
      TextSelection.describeSelection(root, selection, { context: 4, structure: false }),
    );
    expect(selectors[0]).toStrictEqual({
      type: "TextQuoteSelector",
      exact: "worst",
      prefix: "the ",
      suffix: " of ",
    });
    expect(selectors).toHaveLength(2);
  });
});

describe("TextSelection.anchor", () => {
  const original = `<p>It was the best of times, it was the <b>worst</b> of times.</p><p>It was the age of wisdom.</p>`;
  const selectorsFor = (): ReadonlyArray<TextAnchor.Selector> => {
    const root = rootOf(original);
    const selectors = describeOrThrow(
      root,
      rangeIn(textNode(root, "b"), 0, textNode(root, "p", 2), 9),
    );
    document.body.innerHTML = "";
    return selectors;
  };

  it("anchors after a reload by position", () => {
    const selectors = selectorsFor();
    expect(anchored(rootOf(original), selectors)).toStrictEqual(
      Result.succeed({ text: "worst of times", method: "position" }),
    );
  });

  it("anchors after edits before and after the passage, and in its markup", () => {
    const selectors = selectorsFor();
    const edited = `<h2>Preface</h2><p>Now: it was the best of times, it was the <i>worst of</i> times!</p><p>New.</p>`;
    expect(anchored(rootOf(edited), selectors)).toStrictEqual(
      Result.succeed({ text: "worst of times", method: "quote" }),
    );
  });

  it("anchors approximately after an edit inside the passage", () => {
    const selectors = selectorsFor();
    const edited = `<p>It was the best of times, it was the worst of all times.</p><p>It was the age of wisdom.</p>`;
    expect(anchored(rootOf(edited), selectors)).toStrictEqual(
      Result.succeed({ text: "worst of all times", method: "fuzzy" }),
    );
  });

  it("round-trips a selection across blocks and around unrendered elements", () => {
    const html = `<p>Alpha <b>beta</b></p><script>x()</script><div><p>gamma <i>delta</i></p></div>`;
    const root = rootOf(html);
    const selectors = describeOrThrow(
      root,
      rangeIn(textNode(root, "b"), 1, textNode(root, "i"), 3),
    );
    expect(selectors[0]).toMatchObject({ exact: "eta\ngamma del" });
    document.body.innerHTML = "";
    expect(anchored(rootOf(`<h1>New</h1>${html}`), selectors)).toStrictEqual(
      // The DOM range spans the script; its text is left out of the quote.
      Result.succeed({ text: "etax()gamma del", method: "quote" }),
    );
  });

  it("fails NotFound when the passage is gone", () => {
    const selectors = selectorsFor();
    expect(
      anchored(rootOf("<p>Something else entirely, written later.</p>"), selectors),
    ).toStrictEqual(Result.fail("NotFound"));
  });

  it("places empty positions at the ends of the text, and fails in an empty root", () => {
    const root = rootOf("<p>abc</p>");
    const point = (position: TextAnchor.TextPositionSelector) =>
      TextSelection.anchor(root, position).pipe(
        Result.map(({ range }) => [range.startOffset, range.endOffset, range.collapsed]),
      );
    expect([point(at(0)), point(at(3))]).toStrictEqual([
      Result.succeed([0, 0, true]),
      Result.succeed([3, 3, true]),
    ]);
    expect(anchored(rootOf("<p></p>"), [at(0)])).toStrictEqual(Result.fail("NotFound"));
  });

  it("follows structural selectors when there is no text selector", () => {
    const root = rootOf(`<p id="intro">Call me Ishmael.</p><p id="next">Some years ago.</p>`);
    const css: TextAnchor.CssSelector = {
      type: "CssSelector",
      value: "#intro",
      refinedBy: { type: "TextQuoteSelector", exact: "Ishmael" },
    };
    const fragment: TextAnchor.FragmentSelector = { type: "FragmentSelector", value: "next" };
    const range: TextAnchor.RangeSelector = {
      type: "RangeSelector",
      startSelector: {
        type: "CssSelector",
        value: "#intro",
        refinedBy: { type: "TextPositionSelector", start: 8, end: 8 },
      },
      endSelector: {
        type: "CssSelector",
        value: "#next",
        refinedBy: { type: "TextPositionSelector", start: 4, end: 4 },
      },
    };
    const backwards: TextAnchor.RangeSelector = {
      type: "RangeSelector",
      startSelector: range.endSelector,
      endSelector: range.startSelector,
    };
    expect([
      anchored(root, [css]),
      anchored(root, [fragment]),
      anchored(root, [range]),
      anchored(root, [backwards]),
      anchored(root, [
        { type: "RangeSelector", startSelector: css, endSelector: range.endSelector },
      ]),
      anchored(root, [{ type: "CssSelector", value: "##" }]),
      anchored(root, [{ type: "XPathSelector", value: "/p[1]" }]),
      anchored(root, [
        {
          type: "FragmentSelector",
          value: "next",
          conformsTo: "http://tools.ietf.org/rfc/rfc3236",
        },
      ]),
      anchored(root, [
        {
          type: "FragmentSelector",
          value: "next",
          conformsTo: "http://www.w3.org/TR/media-frags/",
        },
      ]),
    ]).toStrictEqual([
      Result.succeed({ text: "Ishmael", method: "quote" }),
      Result.succeed({ text: "Some years ago.", method: "position" }),
      Result.succeed({ text: "Ishmael.Some", method: "position" }),
      Result.fail("NotFound"),
      Result.succeed({ text: "Ishmael.Some", method: "quote" }),
      Result.fail("NotFound"),
      Result.fail("NoTextSelector"),
      Result.succeed({ text: "Some years ago.", method: "position" }),
      Result.fail("NotFound"),
    ]);
  });
});

describe("TextSelection.Highlighter", () => {
  it.effect("wraps the ranges' text and restores it when the scope closes", () =>
    Effect.gen(function* () {
      const root = rootOf(`<p>Call me <b>Ishmael</b>. Some years ago.</p>`);
      const before = root.innerHTML;
      const found = some(
        Result.getSuccess(
          TextSelection.anchor(root, { type: "TextQuoteSelector", exact: "me Ishmael. Some" }),
        ),
      );
      const highlighter = TextSelection.makeHighlighter();
      const during = yield* Effect.scoped(
        Effect.as(
          highlighter.highlight("note", [found.range], { className: "hl" }),
          Effect.sync(() => root.innerHTML),
        ).pipe(Effect.flatten),
      );
      expect({ native: highlighter.native, during, after: root.innerHTML }).toStrictEqual({
        native: false,
        during: `<p>Call <mark data-highlight="note" class="hl">me </mark><b><mark data-highlight="note" class="hl">Ishmael</mark></b><mark data-highlight="note" class="hl">. Some</mark> years ago.</p>`,
        after: before,
      });
      expect(element(root, "p").childNodes).toHaveLength(3);
    }),
  );

  it.effect("skips unrendered and untouched text, and survives its marks being removed", () =>
    Effect.gen(function* () {
      const root = rootOf(`<p>a</p><style>p {}</style><p>b c</p><p>z</p><p>y</p>`);
      const range = document.createRange();
      range.setStart(textNode(root, "p"), 0);
      range.setEnd(textNode(root, "p:nth-of-type(3)"), 0);
      const highlighter = TextSelection.makeHighlighter();
      yield* Effect.scoped(
        Effect.andThen(
          highlighter.highlight("note", [range]),
          Effect.sync(() => {
            const marks = Array.fromIterable(root.querySelectorAll("mark"));
            expect(marks).toHaveLength(2);
            Array.map(marks, (mark) => mark.remove());
          }),
        ),
      );
      expect(root.innerHTML).toBe("<p></p><style>p {}</style><p></p><p>z</p><p>y</p>");
    }),
  );

  it.effect("registers ranges with the Custom Highlight API and removes them", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const highlighter = TextSelection.makeHighlighter({
        set: (name, ranges) => calls.push(`set ${name} ${ranges.length}`),
        delete: (name) => calls.push(`delete ${name}`),
      });
      const range = document.createRange();
      yield* Effect.scoped(highlighter.highlight("note", [range, range]));
      expect({ native: highlighter.native, calls }).toStrictEqual({
        native: true,
        calls: ["set note 2", "delete note"],
      });
    }),
  );

  it.effect("the live layer uses the agent's Custom Highlight API", () => {
    const calls: Array<string> = [];
    vi.stubGlobal("CSS", {
      highlights: {
        set: (name: string, highlight: { readonly ranges: ReadonlyArray<AbstractRange> }) =>
          calls.push(`set ${name} ${highlight.ranges.length}`),
        delete: (name: string) => calls.push(`delete ${name}`),
      },
    });
    vi.stubGlobal(
      "Highlight",
      class {
        readonly ranges: ReadonlyArray<AbstractRange>;
        constructor(...ranges: ReadonlyArray<AbstractRange>) {
          this.ranges = ranges;
        }
      },
    );
    return Effect.gen(function* () {
      const highlighter = yield* TextSelection.Highlighter;
      const range = document.createRange();
      yield* Effect.scoped(highlighter.highlight("note", [range]));
      expect({ native: highlighter.native, calls }).toStrictEqual({
        native: true,
        calls: ["set note 1", "delete note"],
      });
    }).pipe(Effect.provide(TextSelection.layerHighlighter));
  });

  it.effect("the live layer falls back to wrapping without the API", () =>
    Effect.gen(function* () {
      const highlighter = yield* TextSelection.Highlighter;
      expect(highlighter.native).toBe(false);
    }).pipe(Effect.provide(TextSelection.layerHighlighter)),
  );
});
