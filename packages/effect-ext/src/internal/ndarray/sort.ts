/** A stable merge sort of indices by a float key, for `argsort` and `sort`. @internal */

/** Whether `x` sorts before `y`: NaN sorts last, as in NumPy. */
const before = (x: number, y: number): boolean => x < y || (y !== y && x === x);

/** Insertion-sorts `index[lo..hi]` by key. */
const insertionSort = (keys: Float64Array, index: Uint32Array, lo: number, hi: number): void => {
  for (let i = lo + 1; i < hi; i++) {
    const v = index[i];
    const key = keys[v];
    let j = i - 1;
    while (j >= lo && before(key, keys[index[j]])) {
      index[j + 1] = index[j]!;
      j--;
    }
    index[j + 1] = v;
  }
};

/** Merges the sorted runs `from[lo..mid]` and `from[mid..hi]` into `to[lo..hi]`. */
const merge = (
  keys: Float64Array,
  from: Uint32Array,
  to: Uint32Array,
  lo: number,
  mid: number,
  hi: number,
): void => {
  let i = lo;
  let j = mid;
  let o = lo;
  while (i < mid && j < hi) {
    // Take from the right only when strictly before: stability.
    if (before(keys[from[j]], keys[from[i]])) to[o++] = from[j++]!;
    else to[o++] = from[i++]!;
  }
  while (i < mid) to[o++] = from[i++]!;
  while (j < hi) to[o++] = from[j++]!;
};

const RUN = 16;

/**
 * Sorts `index` (positions `0..n`) so that `keys[index[i]]` ascends, keeping
 * equal keys in their original order. `scratch` must be as long as `index`.
 * Insertion sort runs of 16, then bottom-up merges.
 *
 * @internal
 */
export const argsortInto = (keys: Float64Array, index: Uint32Array, scratch: Uint32Array): void => {
  const n = index.length;
  for (let i = 0; i < n; i++) index[i] = i;
  for (let lo = 0; lo < n; lo += RUN) insertionSort(keys, index, lo, Math.min(lo + RUN, n));
  let from = index;
  let to = scratch;
  for (let width = RUN; width < n; width *= 2) {
    for (let lo = 0; lo < n; lo += 2 * width) {
      merge(keys, from, to, lo, Math.min(lo + width, n), Math.min(lo + 2 * width, n));
    }
    const t = from;
    from = to;
    to = t;
  }
  if (from !== index) index.set(from);
};
