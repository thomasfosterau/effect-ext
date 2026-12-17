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
  const m = pattern.length;
  const out: Array<Occurrence> = [];
  if (m === 0 || maxErrors >= m) return out;
  const column: Column = {
    cost: Int32Array.from({ length: m + 1 }, (_, i) => i),
    start: new Int32Array(m + 1),
  };
  let last = maxErrors;
  for (let j = 1; j <= text.length; j++) {
    last = advance(column, pattern, text.charCodeAt(j - 1), j, last, maxErrors);
    if (last === m) out.push({ start: column.start[m], end: j, errors: column.cost[m] });
  }
  return out;
};

/** One column of the table: each row's cost and the start of its alignment. */
interface Column {
  readonly cost: Int32Array;
  readonly start: Int32Array;
}

/**
 * Moves `column` on by one text character `c` ending at `j`, computing rows
 * up to one past `last` (the deepest row within `k` before), and returns
 * the deepest row within `k` now.
 */
const advance = (
  column: Column,
  pattern: string,
  c: number,
  j: number,
  last: number,
  k: number,
): number => {
  const { cost, start } = column;
  let diagCost = cost[0];
  let diagStart = start[0];
  cost[0] = 0;
  start[0] = j;
  const rows = Math.min(last + 1, pattern.length);
  for (let i = 1; i <= rows; i++) {
    const upCost = i > last ? k + 1 : cost[i];
    const upStart = start[i];
    const substitute = diagCost + (pattern.charCodeAt(i - 1) === c ? 0 : 1);
    const skipPattern = cost[i - 1] + 1;
    const skipText = upCost + 1;
    const best = Math.min(substitute, skipPattern, skipText);
    start[i] = best === substitute ? diagStart : best === skipPattern ? start[i - 1] : upStart;
    cost[i] = best;
    diagCost = upCost;
    diagStart = upStart;
  }
  let deepest = rows;
  while (deepest > 0 && cost[deepest] > k) deepest--;
  return deepest;
};

/** The fewest edits that turn `pattern` into some substring of `text`. */
export const minErrors = (text: string, pattern: string): number => {
  const m = pattern.length;
  if (m === 0) return 0;
  const cost = new Int32Array(m + 1);
  for (let i = 0; i <= m; i++) cost[i] = i;
  let best = m;
  for (let j = 1; j <= text.length; j++) {
    const c = text.charCodeAt(j - 1);
    let diag = cost[0];
    for (let i = 1; i <= m; i++) {
      const up = cost[i];
      cost[i] = Math.min(diag + (pattern.charCodeAt(i - 1) === c ? 0 : 1), cost[i - 1] + 1, up + 1);
      diag = up;
    }
    if (cost[m] < best) best = cost[m];
  }
  return best;
};
