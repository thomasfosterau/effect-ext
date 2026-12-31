/**
 * Web Annotation selectors over the DOM, on effect-ext's `TextAnchor`:
 * `describe` turns a `Range` (or the user's `Selection`) under a root into
 * quote and position selectors, plus a `RangeSelector` over the nearest
 * elements with an `id`; `anchor` finds the passage again as a `Range`, after
 * edits before, inside or after it; `Highlighter` draws anchored ranges.
 *
 * The text is the root's rendered text as effect-richtext's adapter builds a
 * document's: unrendered elements (`script`, `style`, `template`, `hidden`)
 * and the whitespace between blocks left out, blocks separated by one `"\n"`,
 * a `<br>` as `"\n"`. So one selector anchors in a page and in its editor.
 *
 * @since 0.11.0
 */
import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Scope from "effect/Scope";
import { ambientHighlights } from "./internal/globals.ts";
import {
  indexOfPoint,
  nearestWithId,
  pointOfIndex,
  type TextModel,
  textModel,
  unwrap,
  wrapRange,
} from "./internal/text-selection.ts";

/**
 * The plain text of `root`, as `describe` and `anchor` read it.
 *
 * @example
 * ```ts
 * import { TextSelection } from "@thomasfosterau/effect-platform-browser"
 *
 * if ("document" in globalThis) {
 *   const root = document.createElement("article")
 *   root.innerHTML = "<h1>Title</h1>\n  <p>One <em>two</em><br>three</p><script>x()</script>"
 *   console.log(JSON.stringify(TextSelection.text(root))) // "Title\nOne two\nthree"
 * }
 * ```
 *
 * @since 0.11.0
 * @category text
 */
export const text = (root: Element): string => textModel(root).text;

/**
 * What `describe` reads: `context` code points of prefix and suffix
 * (default 32), and whether to add a `RangeSelector` over the elements with
 * an `id` around each end (default `true`).
 *
 * @since 0.11.0
 * @category models
 */
export interface DescribeOptions extends TextAnchor.DescribeOptions {
  readonly structure?: boolean;
}

const ID = /^-?[A-Za-z_][\w-]*$/;

const cssForId = (id: string): string =>
  ID.test(id) ? `#${id}` : `[id="${id.replace(/["\\]/g, (character) => `\\${character}`)}"]`;

const pointSelector = (
  root: Element,
  container: Node,
  offset: number,
  side: "start" | "end",
): Option.Option<TextAnchor.CssSelector> =>
  Option.map(nearestWithId(root, container), (element) => {
    const model = textModel(element);
    const at = TextAnchor.codePointOffset(model.text, indexOfPoint(model, container, offset, side));
    return {
      type: "CssSelector",
      value: cssForId(element.id),
      refinedBy: { type: "TextPositionSelector", start: at, end: at },
    };
  });

/**
 * The selectors for the text `range` covers under `root`: a
 * `TextQuoteSelector` and a `TextPositionSelector` over the root's text
 * (offsets in code points), then, where both ends sit inside elements with
 * an `id`, a `RangeSelector` from a `CssSelector` for each, refined by a
 * position inside that element. `None` when the range is not inside `root`
 * or covers no text.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import { TextSelection } from "@thomasfosterau/effect-platform-browser"
 *
 * if ("document" in globalThis) {
 *   const root = document.createElement("article")
 *   root.innerHTML = '<p id="intro">Call me <b>Ishmael</b>. Some years ago.</p>'
 *   const range = document.createRange()
 *   range.selectNodeContents(root.querySelector("b")!)
 *   const selectors = Option.getOrThrow(TextSelection.describe(root, range))
 *   console.log(selectors[0]) // { type: "TextQuoteSelector", exact: "Ishmael", prefix: "Call me ", suffix: ". Some years ago." }
 * }
 * ```
 *
 * @since 0.11.0
 * @category describing
 */
export const describe = (
  root: Element,
  range: AbstractRange,
  options?: DescribeOptions,
): Option.Option<ReadonlyArray<TextAnchor.Selector>> => {
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return Option.none();
  }
  const model = textModel(root);
  const start = indexOfPoint(model, range.startContainer, range.startOffset, "start");
  const end = indexOfPoint(model, range.endContainer, range.endOffset, "end");
  if (end <= start) return Option.none();
  const description = TextAnchor.describe(
    model.text,
    {
      start: TextAnchor.codePointOffset(model.text, start),
      end: TextAnchor.codePointOffset(model.text, end),
    },
    options?.context === undefined ? undefined : { context: options.context },
  );
  const structural: Option.Option<TextAnchor.RangeSelector> =
    options?.structure === false
      ? Option.none()
      : Option.map(
          Option.all([
            pointSelector(root, range.startContainer, range.startOffset, "start"),
            pointSelector(root, range.endContainer, range.endOffset, "end"),
          ]),
          ([startSelector, endSelector]) => ({
            type: "RangeSelector",
            startSelector,
            endSelector,
          }),
        );
  return Option.some([description.quote, description.position, ...Option.toArray(structural)]);
};

/**
 * `describe` for the first range of `selection` (the user's, from
 * `getSelection()`); `None` when nothing is selected.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import { TextSelection } from "@thomasfosterau/effect-platform-browser"
 *
 * if ("document" in globalThis) {
 *   const selection = document.getSelection()
 *   if (selection !== null) console.log(Option.isSome(TextSelection.describeSelection(document.body, selection)))
 * }
 * ```
 *
 * @since 0.11.0
 * @category describing
 */
export const describeSelection = (
  root: Element,
  selection: Selection,
  options?: DescribeOptions,
): Option.Option<ReadonlyArray<TextAnchor.Selector>> =>
  selection.rangeCount === 0 ? Option.none() : describe(root, selection.getRangeAt(0), options);

/**
 * A passage found again: its `range`, how it was found and its score, as
 * `TextAnchor.Anchored` reports them (`"position"` when the structure alone
 * placed it).
 *
 * @since 0.11.0
 * @category models
 */
export interface Anchored {
  readonly range: Range;
  readonly method: TextAnchor.Anchored["method"];
  readonly score: number;
}

const notFound = new TextAnchor.AnchorError({ reason: "NotFound" });
const noSelector = new TextAnchor.AnchorError({ reason: "NoTextSelector" });

const isStructural = (selector: TextAnchor.Selector): boolean =>
  selector.type === "CssSelector" ||
  selector.type === "FragmentSelector" ||
  (selector.type === "RangeSelector" &&
    isStructural(selector.startSelector) &&
    isStructural(selector.endSelector));

/** The DOM range over code points `start` to `end` of `model.text`. */
const rangeOf = (model: TextModel, start: number, end: number): Option.Option<Range> =>
  Option.map(
    Option.all([
      Option.flatMap(TextAnchor.stringIndex(model.text, start), (index) =>
        pointOfIndex(model, index, "start"),
      ),
      Option.flatMap(TextAnchor.stringIndex(model.text, end), (index) =>
        pointOfIndex(model, index, "end"),
      ),
    ]),
    ([[startNode, startOffset], [endNode, endOffset]]) => {
      const range = model.document.createRange();
      range.setStart(startNode, startOffset);
      range.setEnd(endNode, endOffset);
      return range;
    },
  );

const anchorText = (
  root: Element,
  selectors: ReadonlyArray<TextAnchor.Selector>,
  options?: TextAnchor.AnchorOptions,
): Result.Result<Anchored, TextAnchor.AnchorError> => {
  const model = textModel(root);
  return Result.flatMap(TextAnchor.anchor(model.text, selectors, options), (found) =>
    Option.match(rangeOf(model, found.start, found.end), {
      // A passage in text with no text node: a position in an empty root.
      onNone: () => Result.fail(notFound),
      onSome: (range) => Result.succeed({ range, method: found.method, score: found.score }),
    }),
  );
};

/** The specifications whose fragment identifiers are element ids: HTML's, and XHTML's (RFC 3236). */
const HTML_FRAGMENT = /html|rfc3236/i;

const elementFor = (root: Element, selector: TextAnchor.Selector): Option.Option<Element> => {
  if (selector.type === "CssSelector") {
    return Option.flatMap(
      Result.getSuccess(Result.try(() => root.querySelector(selector.value))),
      Option.fromNullOr,
    );
  }
  if (
    selector.type === "FragmentSelector" &&
    (selector.conformsTo === undefined || HTML_FRAGMENT.test(selector.conformsTo))
  ) {
    return Array.findFirst(
      root.querySelectorAll("[id]"),
      (element) => element.id === selector.value,
    );
  }
  return Option.none();
};

const anchorElement = (
  root: Element,
  selector: TextAnchor.Selector,
  options?: TextAnchor.AnchorOptions,
): Result.Result<Anchored, TextAnchor.AnchorError> => {
  if (!isStructural(selector)) return Result.fail(noSelector);
  if (selector.type === "RangeSelector") {
    return Result.flatMap(anchorElement(root, selector.startSelector, options), (from) =>
      Result.flatMap(anchorElement(root, selector.endSelector, options), (to) => {
        // `Range.START_TO_START`: the end selector must not start before the start one.
        if (from.range.compareBoundaryPoints(0, to.range) > 0) return Result.fail(notFound);
        const range = root.ownerDocument.createRange();
        range.setStart(from.range.startContainer, from.range.startOffset);
        range.setEnd(to.range.startContainer, to.range.startOffset);
        return Result.succeed({
          range,
          method: from.method === "position" ? to.method : from.method,
          score: Math.min(from.score, to.score),
        });
      }),
    );
  }
  return Option.match(elementFor(root, selector), {
    onNone: () => Result.fail(notFound),
    onSome: (element) => {
      if (selector.refinedBy !== undefined) {
        return anchorText(element, [selector.refinedBy], options);
      }
      const range = root.ownerDocument.createRange();
      range.selectNodeContents(element);
      return Result.succeed({ range, method: "position", score: 1 });
    },
  });
};

/**
 * Finds the passage `selectors` describe under `root`. The text selectors
 * come first, in `TextAnchor.anchor`'s order (a position that still holds
 * the quote, the best exact quote, the best approximate one), over the
 * root's text; only when there is none are the structural ones followed: a
 * `CssSelector`, or a `FragmentSelector` naming an element `id`, with its
 * text `refinedBy`, and a `RangeSelector` of those (`XPathSelector` is not
 * followed). A passage that is gone fails with `TextAnchor.AnchorError`
 * (`NotFound`), so the caller can show the annotation as orphaned;
 * `NoTextSelector` when there was nothing here to follow.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as Result from "effect/Result"
 * import { TextSelection } from "@thomasfosterau/effect-platform-browser"
 *
 * if ("document" in globalThis) {
 *   const root = document.createElement("article")
 *   root.innerHTML = "<p>Call me <b>Ishmael</b>. Some years ago.</p>"
 *   const range = document.createRange()
 *   range.selectNodeContents(root.querySelector("b")!)
 *   const selectors = Option.getOrThrow(TextSelection.describe(root, range))
 *   root.innerHTML = "<h1>Chapter 1</h1><p>Call me <i>Ishmael</i>. Some years ago.</p>"
 *   const found = Result.getOrThrow(TextSelection.anchor(root, selectors))
 *   console.log(found.range.toString(), found.method) // Ishmael quote
 * }
 * ```
 *
 * @since 0.11.0
 * @category anchoring
 */
export const anchor = (
  root: Element,
  selectors: TextAnchor.Selector | ReadonlyArray<TextAnchor.Selector>,
  options?: TextAnchor.AnchorOptions,
): Result.Result<Anchored, TextAnchor.AnchorError> => {
  const all = Array.ensure(selectors);
  const found = anchorText(root, all, options);
  if (Result.isSuccess(found) || found.failure.reason !== "NoTextSelector") return found;
  const results = Array.map(all, (selector) => anchorElement(root, selector, options));
  return Option.getOrElse(
    Option.orElse(Array.findFirst(results, Result.isSuccess), () =>
      Array.findFirst(
        results,
        (result) => Result.isFailure(result) && result.failure.reason === "NotFound",
      ),
    ),
    () => found,
  );
};

/**
 * The CSS Custom Highlight API as `Highlighter` uses it: register the
 * ranges of a named highlight, or remove it. `CSS.highlights` with the
 * `Highlight` constructor fit it.
 *
 * @since 0.11.0
 * @category models
 */
export interface HighlightsLike {
  readonly set: (name: string, ranges: ReadonlyArray<AbstractRange>) => void;
  readonly delete: (name: string) => void;
}

/**
 * How `Highlighter.highlight` draws where the agent has no Custom Highlight
 * API: each text node in the ranges is wrapped in a `tagName` element
 * (default `mark`) carrying `data-highlight="<name>"` and `className`.
 *
 * @since 0.11.0
 * @category models
 */
export interface HighlightOptions {
  readonly tagName?: string;
  readonly className?: string;
}

/**
 * Draws ranges until a scope closes.
 *
 * - `native` — whether highlights go through the CSS Custom Highlight API
 *   (style them with `::highlight(<name>)`), or are wrapped in elements
 *   (style `[data-highlight="<name>"]`).
 * - `highlight` — draws `ranges` as the highlight `name`; closing the scope
 *   removes it, unwrapping and re-joining the text where it was wrapped.
 *   With the API, one name holds one set of ranges: a second call with the
 *   same name replaces the first.
 *
 * @since 0.11.0
 * @category services
 */
export class Highlighter extends Context.Service<
  Highlighter,
  {
    readonly native: boolean;
    readonly highlight: (
      name: string,
      ranges: ReadonlyArray<Range>,
      options?: HighlightOptions,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@thomasfosterau/effect-platform-browser/TextSelection/Highlighter") {}

const wrap = (
  name: string,
  ranges: ReadonlyArray<Range>,
  options?: HighlightOptions,
): ReadonlyArray<Element> =>
  Array.flatMap(ranges, (range) =>
    wrapRange(range, options?.tagName ?? "mark", {
      "data-highlight": name,
      ...(options?.className !== undefined && { class: options.className }),
    }),
  );

/**
 * A `Highlighter` over `highlights`, or, without one, one that wraps the
 * text in elements.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TextSelection } from "@thomasfosterau/effect-platform-browser"
 *
 * if ("document" in globalThis) {
 *   const root = document.createElement("p")
 *   root.textContent = "Call me Ishmael."
 *   const range = document.createRange()
 *   range.setStart(root.firstChild!, 8)
 *   range.setEnd(root.firstChild!, 15)
 *   const program = Effect.scoped(
 *     Effect.tap(TextSelection.makeHighlighter().highlight("note", [range]), () =>
 *       Effect.sync(() => console.log(root.innerHTML)), // Call me <mark data-highlight="note">Ishmael</mark>.
 *     ),
 *   )
 *   Effect.runSync(program)
 * }
 * ```
 *
 * @since 0.11.0
 * @category constructors
 */
export const makeHighlighter = (highlights?: HighlightsLike): Highlighter["Service"] =>
  Highlighter.of({
    native: highlights !== undefined,
    highlight: (name, ranges, options) =>
      highlights === undefined
        ? Effect.asVoid(
            Effect.acquireRelease(
              Effect.sync(() => wrap(name, ranges, options)),
              (marks) => Effect.sync(() => unwrap(marks)),
            ),
          )
        : Effect.acquireRelease(
            Effect.sync(() => highlights.set(name, ranges)),
            () => Effect.sync(() => highlights.delete(name)),
          ),
  });

/**
 * The `Highlighter` over the agent's Custom Highlight API, or the wrapping
 * one where the agent has none (Firefox before 140, a server render).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TextSelection } from "@thomasfosterau/effect-platform-browser"
 *
 * const native = Effect.gen(function* () {
 *   const highlighter = yield* TextSelection.Highlighter
 *   return highlighter.native
 * })
 * Effect.runPromise(Effect.provide(native, TextSelection.layerHighlighter)).then(console.log) // false in Node
 * ```
 *
 * @since 0.11.0
 * @category layers
 */
export const layerHighlighter: Layer.Layer<Highlighter> = Layer.sync(Highlighter, () =>
  makeHighlighter(Option.getOrUndefined(ambientHighlights())),
);
