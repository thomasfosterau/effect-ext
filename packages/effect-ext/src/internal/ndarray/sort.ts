/** A stable merge sort of indices by a float key, for `argsort` and `sort`. @internal */

/** Whether `left` sorts before `right`: NaN sorts last, as in NumPy. */
const before = (left: number, right: number): boolean =>
  left < right || (right !== right && left === left);

/** Insertion-sorts `index[lo..hi]` by key. */
const insertionSort = (keys: Float64Array, index: Uint32Array, lo: number, hi: number): void => {
  for (let sum = lo + 1; sum < hi; sum++) {
    const indexEntry = index[sum];
    const key = keys[indexEntry];
    let difference = sum - 1;
    while (difference >= lo && before(key, keys[index[difference]])) {
      index[difference + 1] = index[difference]!;
      difference--;
    }
    index[difference + 1] = indexEntry;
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
  let firstCurrentLo = lo;
  let currentMid = mid;
  let secondCurrentLo = lo;
  while (firstCurrentLo < mid && currentMid < hi) {
    // Take from the right only when strictly before: stability.
    if (before(keys[from[currentMid]], keys[from[firstCurrentLo]]))
      to[secondCurrentLo++] = from[currentMid++]!;
    else to[secondCurrentLo++] = from[firstCurrentLo++]!;
  }
  while (firstCurrentLo < mid) to[secondCurrentLo++] = from[firstCurrentLo++]!;
  while (currentMid < hi) to[secondCurrentLo++] = from[currentMid++]!;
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
  const count = index.length;
  for (let position = 0; position < count; position++) index[position] = position;
  for (let lo = 0; lo < count; lo += RUN) insertionSort(keys, index, lo, Math.min(lo + RUN, count));
  let from = index;
  let to = scratch;
  for (let width = RUN; width < count; width *= 2) {
    for (let lo = 0; lo < count; lo += 2 * width) {
      merge(keys, from, to, lo, Math.min(lo + width, count), Math.min(lo + 2 * width, count));
    }
    const currentFrom = from;
    from = to;
    to = currentFrom;
  }
  if (from !== index) index.set(from);
};
