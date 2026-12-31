/**
 * Quote matching behind `TextAnchor.anchor`, after Hypothesis's
 * `match-quote.ts` (BSD-2-Clause, Copyright (c) 2013-2019 Hypothes.is
 * Project and contributors): candidates within an edit budget, scored on
 * the quote, its context and its distance from the old position. UTF-16
 * indices throughout.
 */
import * as Option from "effect/Option";
import * as String from "effect/String";
import { minErrors, search } from "./approx.ts";
import { ceilBoundary, floorBoundary } from "./offsets.ts";

export interface QuoteInput {
  readonly exact: string;
  readonly prefix: string;
  readonly suffix: string;
  /** Where the passage was, as a UTF-16 index, or `-1`. */
  readonly hint: number;
}

export interface QuoteMatch {
  readonly start: number;
  readonly end: number;
  readonly score: number;
  readonly exact: boolean;
}

const QUOTE_WEIGHT = 50;
const PREFIX_WEIGHT = 20;
const SUFFIX_WEIGHT = 20;
const POSITION_WEIGHT = 2;
const TOTAL_WEIGHT = QUOTE_WEIGHT + PREFIX_WEIGHT + SUFFIX_WEIGHT + POSITION_WEIGHT;

const similarity = (text: string, pattern: string): number =>
  String.isEmpty(pattern) ? 1 : 1 - minErrors(text, pattern) / pattern.length;

const score = (
  text: string,
  quote: QuoteInput,
  start: number,
  end: number,
  errors: number,
): number => {
  const quoteScore = 1 - errors / quote.exact.length;
  const prefixScore = similarity(
    text.slice(Math.max(0, start - quote.prefix.length), start),
    quote.prefix,
  );
  const suffixScore = similarity(text.slice(end, end + quote.suffix.length), quote.suffix);
  const positionScore =
    quote.hint < 0 || String.isEmpty(text) ? 1 : 1 - Math.abs(start - quote.hint) / text.length;
  return (
    (QUOTE_WEIGHT * quoteScore +
      PREFIX_WEIGHT * prefixScore +
      SUFFIX_WEIGHT * suffixScore +
      POSITION_WEIGHT * positionScore) /
    TOTAL_WEIGHT
  );
};

const better = (
  option: Option.Option<QuoteMatch>,
  quoteMatch: QuoteMatch,
): Option.Option<QuoteMatch> =>
  Option.isSome(option) && option.value.score >= quoteMatch.score
    ? option
    : Option.some(quoteMatch);

/** The best-scoring exact occurrence of the quote. */
export const bestExact = (text: string, quote: QuoteInput): Option.Option<QuoteMatch> => {
  let best = Option.none<QuoteMatch>();
  let from = text.indexOf(quote.exact);
  while (from !== -1) {
    const end = from + quote.exact.length;
    best = better(best, { start: from, end, score: score(text, quote, from, end, 0), exact: true });
    from = text.indexOf(quote.exact, from + 1);
  }
  return best;
};

/** The best approximate occurrence within `maxErrorRate` of the quote's length. */
export const bestApproximate = (
  text: string,
  quote: QuoteInput,
  maxErrorRate: number,
): Option.Option<QuoteMatch> => {
  const maxErrors = Math.min(256, Math.floor(quote.exact.length * maxErrorRate));
  if (maxErrors <= 0 || maxErrors >= quote.exact.length) return Option.none();
  let best = Option.none<QuoteMatch>();
  for (const occurrence of search(text, quote.exact, maxErrors)) {
    const start = floorBoundary(text, occurrence.start);
    const end = ceilBoundary(text, occurrence.end);
    best = better(best, {
      start,
      end,
      score: score(text, quote, start, end, occurrence.errors),
      exact: false,
    });
  }
  return best;
};
