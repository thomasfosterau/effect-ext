/**
 * `levenshtein` — normalised edit-distance similarity between a case's
 * `output` and its golden's `expected` (autoevals' `Levenshtein`).
 * Implemented in-package (a single-row Wagner–Fischer DP, ~20 lines) rather
 * than pulling in a dependency for it.
 *
 * @module scorers/Levenshtein
 *
 * @copyright Thomas Foster
 *
 * @since 0.1.0
 */

import * as Array from "effect/Array";
import * as String from "effect/String";
import * as Effect from "effect/Effect";
import * as Scorer from "../Scorer.ts";
import type { StringCase } from "./StringCase.ts";

/**
 * The classic edit-distance DP, single-row-optimised: `O(a.length * b.length)`
 * time, `O(min(a,b).length)` space — the row is sized to the *shorter*
 * string, so the two inputs are swapped first when `first` is longer than `right`.
 */
const levenshteinDistance = (first: string, right: string): number => {
  if (first === right) return 0;
  if (String.isEmpty(first)) return right.length;
  if (String.isEmpty(right)) return first.length;
  if (first.length < right.length) [first, right] = [right, first];

  const longer = first;
  const shorter = right;
  const firstRow = Array.range(0, shorter.length);
  const shorterChars = String.split(shorter, "");
  const lastRow = Array.reduce(
    String.split(longer, ""),
    firstRow,
    (previousRow: Array.NonEmptyReadonlyArray<number>, longerChar, index) =>
      // Each cell is the minimum of the cell above (deletion), the cell to
      // the left (insertion, the scan's accumulator) and the diagonal
      // (substitution, free when the characters match).
      Array.scan(
        Array.zip(shorterChars, Array.zip(previousRow, Array.drop(previousRow, 1))),
        index + 1,
        (left, [shorterChar, [diagonal, above]]) =>
          Math.min(above + 1, left + 1, diagonal + (longerChar === shorterChar ? 0 : 1)),
      ),
  );

  return Array.lastNonEmpty(lastRow);
};

/**
 * Edit distance normalised to a `[0, 1]` similarity: `1` for identical strings, `0` for maximally different ones.
 *
 * @since 0.1.0
 */
export const levenshteinSimilarity = (left: string, right: string): number => {
  const maxLength = Math.max(left.length, right.length);
  return maxLength === 0 ? 1 : 1 - levenshteinDistance(left, right) / maxLength;
};

/**
 * Normalised Levenshtein similarity between `evalCase.output` and `evalCase.golden.expected`.
 *
 * @since 0.1.0
 */
export const levenshtein: Scorer.Scorer<StringCase> = Scorer.makeScorer({
  name: "levenshtein",
  evaluate: (evalCase) =>
    Effect.sync(() => {
      const { expected } = evalCase.golden;
      if (expected === undefined) {
        return { score: 0, reason: "golden.expected is undefined" };
      }
      return { score: levenshteinSimilarity(expected, evalCase.output) };
    }),
});
