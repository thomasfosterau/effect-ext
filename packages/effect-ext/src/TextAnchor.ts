/**
 * [Web Annotation](https://www.w3.org/TR/annotation-model/#selectors)
 * selectors, and describing and re-anchoring a passage of plain text with
 * them.
 *
 * - The selector schemas decode and encode the JSON-LD form the Web
 *   Annotation Data Model writes, `refinedBy` included.
 * - {@link describe} turns a range of a text into a `TextQuoteSelector` and
 *   a `TextPositionSelector`.
 * - {@link anchor} finds the passage again: the position if it still holds
 *   the quote, then the exact quote, then an approximate match scored on
 *   the quote, its context and its distance from the old position. A
 *   passage that is gone is an {@link AnchorError}, so a caller can list
 *   the annotation as orphaned.
 *
 * Offsets are Unicode code points, as the specification counts them, not
 * UTF-16 code units and not UTF-8 bytes; {@link stringIndex} and
 * {@link codePointOffset} convert. How a page or a document becomes the
 * plain text is the adapter's business (effect-platform-browser's
 * `TextSelection`, effect-richtext's annotations).
 *
 * The approximate matching follows Hypothesis's anchoring (BSD-2-Clause).
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * const before = "The quick brown fox jumps over the lazy dog."
 * const { quote, position } = TextAnchor.describe(before, { start: 10, end: 19 })
 * console.log(quote.exact)
 * // → brown fox
 *
 * const after = "Look: the quick brown fox leaps over the lazy dog."
 * const found = Result.getOrThrow(TextAnchor.anchor(after, [quote, position]))
 * console.log(after.slice(found.start, found.end), found.method)
 * // → brown fox quote
 * ```
 *
 * @since 0.11.0
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { bestApproximate, bestExact, type QuoteMatch } from "./internal/text-anchor/match.ts";
import {
  codePointLength,
  codePointOfIndex,
  indexOfCodePoint,
} from "./internal/text-anchor/offsets.ts";
import { IndexOutOfBoundsError, InvalidArgumentError } from "./Panic.ts";

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

/**
 * A passage by its text and the text around it (§4.2.4).
 *
 * @since 0.11.0
 * @category models
 */
export interface TextQuoteSelector {
  readonly type: "TextQuoteSelector";
  readonly exact: string;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly refinedBy?: Selector;
}

/**
 * A passage by its start (inclusive) and end (exclusive), in code points
 * (§4.2.5).
 *
 * @since 0.11.0
 * @category models
 */
export interface TextPositionSelector {
  readonly type: "TextPositionSelector";
  readonly start: number;
  readonly end: number;
  readonly refinedBy?: Selector;
}

/**
 * A span of bytes by its start and end (§4.2.6).
 *
 * @since 0.11.0
 * @category models
 */
export interface DataPositionSelector {
  readonly type: "DataPositionSelector";
  readonly start: number;
  readonly end: number;
  readonly refinedBy?: Selector;
}

/**
 * A fragment identifier, with the specification it conforms to (§4.2.1):
 * a media fragment, a PDF page, an HTML id.
 *
 * @since 0.11.0
 * @category models
 */
export interface FragmentSelector {
  readonly type: "FragmentSelector";
  readonly value: string;
  readonly conformsTo?: string;
  readonly refinedBy?: Selector;
}

/**
 * An element by a CSS selector (§4.2.2).
 *
 * @since 0.11.0
 * @category models
 */
export interface CssSelector {
  readonly type: "CssSelector";
  readonly value: string;
  readonly refinedBy?: Selector;
}

/**
 * An element by an XPath (§4.2.3).
 *
 * @since 0.11.0
 * @category models
 */
export interface XPathSelector {
  readonly type: "XPathSelector";
  readonly value: string;
  readonly refinedBy?: Selector;
}

/**
 * An area of an image or video by an SVG shape, embedded as `value` or
 * referenced by `id` (§4.2.7).
 *
 * @since 0.11.0
 * @category models
 */
export interface SvgSelector {
  readonly type: "SvgSelector";
  readonly id?: string;
  readonly value?: string;
  readonly refinedBy?: Selector;
}

/**
 * A range from the start of one selection up to, not including, the start of
 * another (§4.2.9).
 *
 * @since 0.11.0
 * @category models
 */
export interface RangeSelector {
  readonly type: "RangeSelector";
  readonly startSelector: Selector;
  readonly endSelector: Selector;
  readonly refinedBy?: Selector;
}

/**
 * Any Web Annotation selector.
 *
 * @since 0.11.0
 * @category models
 */
export type Selector =
  | TextQuoteSelector
  | TextPositionSelector
  | DataPositionSelector
  | FragmentSelector
  | CssSelector
  | XPathSelector
  | SvgSelector
  | RangeSelector;

const refinedBy = Schema.optionalKey(Schema.suspend((): Schema.Codec<Selector> => Selector));
const Offset = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/**
 * The schema of a {@link TextQuoteSelector}.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * const selector = Schema.decodeUnknownSync(TextAnchor.TextQuoteSelector)({
 *   type: "TextQuoteSelector",
 *   exact: "anotation",
 *   prefix: "this is an ",
 *   suffix: " that has some"
 * })
 * console.log(selector.exact)
 * // → anotation
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const TextQuoteSelector: Schema.Codec<TextQuoteSelector> = Schema.Struct({
  type: Schema.Literal("TextQuoteSelector"),
  exact: Schema.String,
  prefix: Schema.optionalKey(Schema.String),
  suffix: Schema.optionalKey(Schema.String),
  refinedBy,
});

/**
 * The schema of a {@link TextPositionSelector}: non-negative integers.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * console.log(Schema.is(TextAnchor.TextPositionSelector)({ type: "TextPositionSelector", start: 412, end: 795 }))
 * // → true
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const TextPositionSelector: Schema.Codec<TextPositionSelector> = Schema.Struct({
  type: Schema.Literal("TextPositionSelector"),
  start: Offset,
  end: Offset,
  refinedBy,
});

/**
 * The schema of a {@link DataPositionSelector}.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * console.log(Schema.is(TextAnchor.DataPositionSelector)({ type: "DataPositionSelector", start: 4096, end: 4104 }))
 * // → true
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const DataPositionSelector: Schema.Codec<DataPositionSelector> = Schema.Struct({
  type: Schema.Literal("DataPositionSelector"),
  start: Offset,
  end: Offset,
  refinedBy,
});

/**
 * The schema of a {@link FragmentSelector}.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * const selector = Schema.decodeUnknownSync(TextAnchor.FragmentSelector)({
 *   type: "FragmentSelector",
 *   conformsTo: "http://www.w3.org/TR/media-frags/",
 *   value: "xywh=50,50,640,480"
 * })
 * console.log(selector.value)
 * // → xywh=50,50,640,480
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const FragmentSelector: Schema.Codec<FragmentSelector> = Schema.Struct({
  type: Schema.Literal("FragmentSelector"),
  value: Schema.String,
  conformsTo: Schema.optionalKey(Schema.String),
  refinedBy,
});

/**
 * The schema of a {@link CssSelector}.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * console.log(Schema.is(TextAnchor.CssSelector)({ type: "CssSelector", value: "#elemid > .elemclass + p" }))
 * // → true
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const CssSelector: Schema.Codec<CssSelector> = Schema.Struct({
  type: Schema.Literal("CssSelector"),
  value: Schema.String,
  refinedBy,
});

/**
 * The schema of an {@link XPathSelector}.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * console.log(Schema.is(TextAnchor.XPathSelector)({ type: "XPathSelector", value: "/html/body/p[2]" }))
 * // → true
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const XPathSelector: Schema.Codec<XPathSelector> = Schema.Struct({
  type: Schema.Literal("XPathSelector"),
  value: Schema.String,
  refinedBy,
});

/**
 * The schema of an {@link SvgSelector}.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * console.log(Schema.is(TextAnchor.SvgSelector)({ type: "SvgSelector", id: "http://example.org/svg1" }))
 * // → true
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const SvgSelector: Schema.Codec<SvgSelector> = Schema.Struct({
  type: Schema.Literal("SvgSelector"),
  id: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.String),
  refinedBy,
});

/**
 * The schema of a {@link RangeSelector}.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * const selector = Schema.decodeUnknownSync(TextAnchor.RangeSelector)({
 *   type: "RangeSelector",
 *   startSelector: { type: "XPathSelector", value: "//table[1]/tr[1]/td[2]" },
 *   endSelector: { type: "XPathSelector", value: "//table[1]/tr[1]/td[4]" }
 * })
 * console.log(selector.endSelector.type)
 * // → XPathSelector
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const RangeSelector: Schema.Codec<RangeSelector> = Schema.Struct({
  type: Schema.Literal("RangeSelector"),
  startSelector: Schema.suspend((): Schema.Codec<Selector> => Selector),
  endSelector: Schema.suspend((): Schema.Codec<Selector> => Selector),
  refinedBy,
});

/**
 * The schema of any {@link Selector}, told apart by `type`.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * const json = {
 *   type: "FragmentSelector",
 *   value: "para5",
 *   refinedBy: { type: "TextQuoteSelector", exact: "Selected Text", prefix: "text before the ", suffix: " and text after it" }
 * }
 * const selector = Schema.decodeUnknownSync(TextAnchor.Selector)(json)
 * console.log(JSON.stringify(Schema.encodeSync(TextAnchor.Selector)(selector)) === JSON.stringify(json))
 * // → true
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const Selector: Schema.Codec<Selector> = Schema.Union([
  TextQuoteSelector,
  TextPositionSelector,
  DataPositionSelector,
  FragmentSelector,
  CssSelector,
  XPathSelector,
  SvgSelector,
  RangeSelector,
]);

// ---------------------------------------------------------------------------
// Offsets
// ---------------------------------------------------------------------------

/**
 * A passage of a text, `start` inclusive and `end` exclusive, in code
 * points.
 *
 * @since 0.11.0
 * @category models
 */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/**
 * The JavaScript string index (UTF-16 code unit) of a code-point offset, or
 * `None` past the end of the text.
 *
 * @example
 * ```ts
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * console.log(TextAnchor.stringIndex("🎉 party", 2))
 * // → { _id: 'Option', _tag: 'Some', value: 3 }
 * ```
 *
 * @since 0.11.0
 * @category offsets
 */
export const stringIndex = (text: string, offset: number): Option.Option<number> => {
  if (!Number.isInteger(offset) || offset < 0) return Option.none();
  const index = indexOfCodePoint(text, offset);
  return index < 0 ? Option.none() : Option.some(index);
};

/**
 * The code-point offset of a JavaScript string index, clamped to the text.
 *
 * @example
 * ```ts
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * console.log(TextAnchor.codePointOffset("🎉 party", 3))
 * // → 2
 * ```
 *
 * @since 0.11.0
 * @category offsets
 */
export const codePointOffset = (text: string, index: number): number =>
  codePointOfIndex(text, Math.max(0, index));

// ---------------------------------------------------------------------------
// Describe
// ---------------------------------------------------------------------------

/**
 * Options for {@link describe}.
 *
 * @since 0.11.0
 * @category models
 */
export interface DescribeOptions {
  /** Code points of context kept in `prefix` and `suffix`. Default 32. */
  readonly context?: number;
}

/**
 * The selectors {@link describe} builds for one passage.
 *
 * @since 0.11.0
 * @category models
 */
export interface Description {
  readonly quote: TextQuoteSelector;
  readonly position: TextPositionSelector;
}

/**
 * Describes a passage of `text` as a quote selector, with up to `context`
 * code points either side, and a position selector. A range outside the
 * text, or with its end before its start, throws a
 * `Panic.IndexOutOfBoundsError`.
 *
 * @example
 * ```ts
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * const { quote, position } = TextAnchor.describe("one two three", { start: 4, end: 7 }, { context: 4 })
 * console.log(quote, position)
 * // → { type: 'TextQuoteSelector', exact: 'two', prefix: 'one ', suffix: ' thr' } { type: 'TextPositionSelector', start: 4, end: 7 }
 * ```
 *
 * @since 0.11.0
 * @category describing
 */
export const describe = (
  text: string,
  range: TextRange,
  options?: DescribeOptions,
): Description => {
  const length = codePointLength(text);
  const bad = (index: number) =>
    new IndexOutOfBoundsError({ type: "TextAnchor.describe", index, length });
  if (!Number.isInteger(range.start) || range.start < 0 || range.start > length)
    throw bad(range.start);
  if (!Number.isInteger(range.end) || range.end < range.start || range.end > length)
    throw bad(range.end);
  const context = options?.context ?? 32;
  if (!Number.isInteger(context) || context < 0) {
    throw new InvalidArgumentError({
      operation: "TextAnchor.describe",
      reason: "context must be a non-negative integer",
    });
  }
  const at = (offset: number) => indexOfCodePoint(text, offset);
  const start = at(range.start);
  const end = at(range.end);
  return {
    quote: {
      type: "TextQuoteSelector",
      exact: text.slice(start, end),
      prefix: text.slice(at(Math.max(0, range.start - context)), start),
      suffix: text.slice(end, at(Math.min(length, range.end + context))),
    },
    position: { type: "TextPositionSelector", start: range.start, end: range.end },
  };
};

// ---------------------------------------------------------------------------
// Anchor
// ---------------------------------------------------------------------------

/**
 * Why {@link anchor} found nothing: `NotFound` when no candidate was good
 * enough, `NoTextSelector` when none of the selectors describes plain text
 * (a `CssSelector` alone, say, which only a DOM adapter can follow).
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * const result = TextAnchor.anchor("nothing to see", { type: "TextQuoteSelector", exact: "a missing passage" })
 * console.log(Result.isFailure(result) && result.failure.reason)
 * // → NotFound
 * ```
 *
 * @since 0.11.0
 * @category errors
 */
export class AnchorError extends Schema.TaggedError<
  AnchorError,
  { readonly brand: unique symbol }
>()("AnchorError", { reason: Schema.Literals(["NotFound", "NoTextSelector"]) }) {
  override get message(): string {
    return this.reason === "NotFound"
      ? "The passage could not be found in the text"
      : "No selector describes a passage of plain text";
  }
}

/**
 * Options for {@link anchor}.
 *
 * @since 0.11.0
 * @category models
 */
export interface AnchorOptions {
  /** The most edits an approximate match may need, as a share of the quote's length. Default 0.5. */
  readonly maxErrorRate?: number;
  /**
   * The least score, from 0 to 1, an approximate match needs: half its
   * weight is the quote, the rest its prefix, suffix and position. Default
   * 0.6. Exact quotes are always accepted.
   */
  readonly minScore?: number;
}

/**
 * Where {@link anchor} found a passage, in code points, and how: `position`
 * when the position selector still held the quote, `quote` for an exact
 * quote, `fuzzy` for an approximate one. `score` is 1 for a position and
 * the match's score otherwise.
 *
 * @since 0.11.0
 * @category models
 */
export interface Anchored extends TextRange {
  readonly method: "position" | "quote" | "fuzzy";
  readonly score: number;
}

type IndexMatch = {
  readonly start: number;
  readonly end: number;
  readonly method: Anchored["method"];
  readonly score: number;
};

const notFound = Result.fail(new AnchorError({ reason: "NotFound" }));
const noTextSelector = Result.fail(new AnchorError({ reason: "NoTextSelector" }));

const isTextSelector = (selector: Selector): boolean =>
  selector.type === "TextQuoteSelector" ||
  selector.type === "TextPositionSelector" ||
  (selector.type === "RangeSelector" &&
    isTextSelector(selector.startSelector) &&
    isTextSelector(selector.endSelector));

const positionRange = (
  text: string,
  selector: TextPositionSelector,
): Option.Option<{ readonly start: number; readonly end: number }> => {
  if (selector.end < selector.start) return Option.none();
  return Option.flatMap(stringIndex(text, selector.start), (start) =>
    Option.map(stringIndex(text, selector.end), (end) => ({ start, end })),
  );
};

const fromQuote = (match: QuoteMatch): IndexMatch => ({
  start: match.start,
  end: match.end,
  method: match.exact ? "quote" : "fuzzy",
  score: match.score,
});

const anchorQuoteAndPosition = (
  text: string,
  quote: Option.Option<TextQuoteSelector>,
  position: Option.Option<TextPositionSelector>,
  options: Required<AnchorOptions>,
): Result.Result<IndexMatch, AnchorError> => {
  const held = Option.flatMap(position, (textPositionSelector) =>
    positionRange(text, textPositionSelector),
  );
  if (Option.isNone(quote)) {
    return Option.match(held, {
      onNone: () => notFound,
      onSome: (range) => Result.succeed({ ...range, method: "position", score: 1 }),
    });
  }
  const value = quote.value;
  if (Option.isSome(held) && text.slice(held.value.start, held.value.end) === value.exact) {
    return Result.succeed({ ...held.value, method: "position", score: 1 });
  }
  const input = {
    exact: value.exact,
    prefix: value.prefix ?? "",
    suffix: value.suffix ?? "",
    hint: Option.match(held, { onNone: () => -1, onSome: (range) => range.start }),
  };
  if (String.isEmpty(value.exact)) return notFound;
  return Option.match(bestExact(text, input), {
    onSome: (exact) => Result.succeed(fromQuote(exact)),
    onNone: () =>
      Option.match(
        Option.filter(
          bestApproximate(text, input, options.maxErrorRate),
          (fuzzy) => fuzzy.score >= options.minScore,
        ),
        { onNone: () => notFound, onSome: (fuzzy) => Result.succeed(fromQuote(fuzzy)) },
      ),
  });
};

const weakest = (left: IndexMatch, right: IndexMatch): Pick<IndexMatch, "method" | "score"> => ({
  method:
    left.method === "fuzzy" || right.method === "fuzzy"
      ? "fuzzy"
      : left.method === "quote" || right.method === "quote"
        ? "quote"
        : "position",
  score: Math.min(left.score, right.score),
});

const anchorIn = (
  text: string,
  selectors: ReadonlyArray<Selector>,
  options: Required<AnchorOptions>,
): Result.Result<IndexMatch, AnchorError> => {
  const quote = Array.findFirst(
    selectors,
    (selector): selector is TextQuoteSelector => selector.type === "TextQuoteSelector",
  );
  const position = Array.findFirst(
    selectors,
    (selector): selector is TextPositionSelector => selector.type === "TextPositionSelector",
  );
  const range = Array.findFirst(
    selectors,
    (selector): selector is RangeSelector =>
      selector.type === "RangeSelector" && isTextSelector(selector),
  );
  const primary: Option.Option<Selector> = Option.orElse(
    Option.orElse(quote, () => position),
    () => range,
  );
  if (Option.isNone(primary)) return noTextSelector;
  const found: Result.Result<IndexMatch, AnchorError> =
    Option.isSome(quote) || Option.isSome(position)
      ? anchorQuoteAndPosition(text, quote, position, options)
      : Option.match(range, {
          onNone: () => noTextSelector,
          onSome: (selector) => anchorRange(text, selector, options),
        });
  return Result.flatMap(found, (match) =>
    refine(text, match, Option.fromUndefinedOr(primary.value.refinedBy), options),
  );
};

const anchorRange = (
  text: string,
  selector: RangeSelector,
  options: Required<AnchorOptions>,
): Result.Result<IndexMatch, AnchorError> =>
  Result.flatMap(anchorIn(text, [selector.startSelector], options), (from) =>
    Result.flatMap(anchorIn(text, [selector.endSelector], options), (to) =>
      from.start <= to.start
        ? Result.succeed({ start: from.start, end: to.start, ...weakest(from, to) })
        : notFound,
    ),
  );

const refine = (
  text: string,
  match: IndexMatch,
  refinement: Option.Option<Selector>,
  options: Required<AnchorOptions>,
): Result.Result<IndexMatch, AnchorError> =>
  Option.match(Option.filter(refinement, isTextSelector), {
    onNone: () => Result.succeed(match),
    onSome: (selector) =>
      Result.map(anchorIn(text.slice(match.start, match.end), [selector], options), (inner) => ({
        start: match.start + inner.start,
        end: match.start + inner.end,
        ...weakest(match, inner),
      })),
  });

/**
 * Finds the passage that `selectors` describe in `text`. The selectors are
 * alternatives for one passage, as a Web Annotation target lists them: a
 * position that still holds the quote wins, then the best-scoring exact
 * quote, then the best approximate one above `minScore`. A `RangeSelector`
 * of text selectors runs from the start of its start selector's passage to
 * the start of its end selector's, as the specification has it, and a text `refinedBy` is
 * anchored inside its parent's passage. Selectors that only a DOM or a
 * document can follow are ignored.
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import * as TextAnchor from "@thomasfosterau/effect-ext/TextAnchor"
 *
 * const text = "It was the best of times, it was the worst of times."
 * const quote = { type: "TextQuoteSelector", exact: "worst of tmes", prefix: "it was the " } as const
 * const found = Result.getOrThrow(TextAnchor.anchor(text, quote))
 * console.log(text.slice(found.start, found.end), found.method)
 * // → worst of times fuzzy
 * ```
 *
 * @since 0.11.0
 * @category anchoring
 */
export const anchor = (
  text: string,
  selectors: Selector | ReadonlyArray<Selector>,
  options?: AnchorOptions,
): Result.Result<Anchored, AnchorError> =>
  Result.map(
    anchorIn(text, Array.ensure(selectors), {
      maxErrorRate: options?.maxErrorRate ?? 0.5,
      minScore: options?.minScore ?? 0.6,
    }),
    (match) => ({
      start: codePointOfIndex(text, match.start),
      end: codePointOfIndex(text, match.end),
      method: match.method,
      score: match.score,
    }),
  );
