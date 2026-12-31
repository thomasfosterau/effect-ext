/**
 * Approximate substring search behind `TextAnchor`: Sellers' edit-distance
 * recurrence with Ukkonen's cut-off, so a column costs O(k) cells on
 * average. Each cell carries the start of its cheapest alignment, so a
 * match reports where it begins as well as where it ends. Offsets are
 * UTF-16 code units; `TextAnchor` converts them.
 */

/** One approximate occurrence: `text.slice(start, end)` is within `errors` edits of the pattern. */
export interface Occurrence {
  readonly start: number;
  readonly end: number;
  readonly errors: number;
}

/**
 * Every end position where `pattern` occurs in `text` with at most
 * `maxErrors` edits (insertions, deletions, substitutions), with the start
 * of the cheapest alignment ending there. `maxErrors` must be below
 * `pattern.length`.
 */
export const search = (text: string, pattern: string, maxErrors: number): Array<Occurrence> => {
  const count = pattern.length;
  const out: Array<Occurrence> = [];
  if (count === 0 || maxErrors >= count) return out;
  const column: Column = {
    cost: Int32Array.from({ length: count + 1 }, (_, index) => index),
    start: new Int32Array(count + 1),
  };
  let last = maxErrors;
  for (let innerIndex = 1; innerIndex <= text.length; innerIndex++) {
    last = advance(column, pattern, text.charCodeAt(innerIndex - 1), innerIndex, last, maxErrors);
    if (last === count)
      out.push({ start: column.start[count], end: innerIndex, errors: column.cost[count] });
  }
  return out;
};

/** One column of the table: each row's cost and the start of its alignment. */
interface Column {
  readonly cost: Int32Array;
  readonly start: Int32Array;
}

/**
 * Moves `column` on by one text character `code` ending at `innerIndex`, computing rows
 * up to one past `last` (the deepest row within `position` before), and returns
 * the deepest row within `position` now.
 */
const advance = (
  column: Column,
  pattern: string,
  code: number,
  innerIndex: number,
  last: number,
  position: number,
): number => {
  const { cost, start } = column;
  let diagCost = cost[0];
  let diagStart = start[0];
  cost[0] = 0;
  start[0] = innerIndex;
  const rows = Math.min(last + 1, pattern.length);
  for (let index = 1; index <= rows; index++) {
    const upCost = index > last ? position + 1 : cost[index];
    const upStart = start[index];
    const substitute = diagCost + (pattern.charCodeAt(index - 1) === code ? 0 : 1);
    const skipPattern = cost[index - 1] + 1;
    const skipText = upCost + 1;
    const best = Math.min(substitute, skipPattern, skipText);
    start[index] =
      best === substitute ? diagStart : best === skipPattern ? start[index - 1] : upStart;
    cost[index] = best;
    diagCost = upCost;
    diagStart = upStart;
  }
  let deepest = rows;
  while (deepest > 0 && cost[deepest] > position) deepest--;
  return deepest;
};

/** The fewest edits that turn `pattern` into some substring of `text`. */
export const minErrors = (text: string, pattern: string): number => {
  const count = pattern.length;
  if (count === 0) return 0;
  const cost = new Int32Array(count + 1);
  for (let index = 0; index <= count; index++) cost[index] = index;
  let best = count;
  for (let innerIndex = 1; innerIndex <= text.length; innerIndex++) {
    const code = text.charCodeAt(innerIndex - 1);
    let diag = cost[0];
    for (let index = 1; index <= count; index++) {
      const up = cost[index];
      cost[index] = Math.min(
        diag + (pattern.charCodeAt(index - 1) === code ? 0 : 1),
        cost[index - 1] + 1,
        up + 1,
      );
      diag = up;
    }
    if (cost[count] < best) best = cost[count];
  }
  return best;
};
