// fallow-ignore-file complexity
// fallow-ignore-file code-duplication
/**
 * Window kernels over one group's rows: `x[rows[k]]` for `k` in
 * `[from, to)`, NaN for a missing value, writing NaN for a null result.
 * The sliding sums, Welford updates and EWM recurrence are pandas' own
 * (`pandas/_libs/window/aggregations.pyx`).
 */
import * as Bitmap from "./bitmap.ts";

/** A rolling or expanding aggregation. */
export type Op = "sum" | "mean" | "min" | "max" | "var" | "std" | "count";

/**
 * A sliding window: row `k` sees `[k - offset, k - offset + width)`, clipped
 * to the group. A window yields a result once it holds `minPeriods`
 * observations (`count`: rows).
 */
export interface Frame {
  readonly width: number;
  readonly offset: number;
  readonly minPeriods: number;
}

const extreme = (
  inputs: Float64Array,
  rows: Int32Array,
  from: number,
  to: number,
  frame: Frame,
  out: Float64Array,
  max: boolean,
): void => {
  // A monotonic deque of positions, its front the window's extreme.
  const deque = new Int32Array(to - from);
  let head = 0;
  let tail = 0;
  let hi = from;
  let nobs = 0;
  let lo = from;
  for (let position = from; position < to; position++) {
    const start = Math.max(from, position - frame.offset);
    const end = Math.min(to, position - frame.offset + frame.width);
    for (; hi < end; hi++) {
      const value = inputs[rows[hi]];
      if (Number.isNaN(value)) continue;
      nobs++;
      while (
        tail > head &&
        (max ? inputs[rows[deque[tail - 1]]] <= value : inputs[rows[deque[tail - 1]]] >= value)
      )
        tail--;
      deque[tail++] = hi;
    }
    for (; lo < start; lo++) if (!Number.isNaN(inputs[rows[lo]])) nobs--;
    while (tail > head && deque[head] < start) head++;
    out[rows[position]] =
      nobs >= frame.minPeriods && tail > head ? inputs[rows[deque[head]]] : Number.NaN;
  }
};

/** A rolling or expanding aggregation of one group into `out`. */
export const rolling = (
  inputs: Float64Array,
  rows: Int32Array,
  from: number,
  to: number,
  frame: Frame,
  op: Op,
  out: Float64Array,
): void => {
  if (op === "min" || op === "max") {
    extreme(inputs, rows, from, to, frame, out, op === "max");
    return;
  }
  let nobs = 0;
  let sum = 0;
  let addComp = 0;
  let removeComp = 0;
  let mean = 0;
  let ssqdm = 0;
  let lo = from;
  let hi = from;
  const add = (value: number): void => {
    nobs++;
    const difference = value - addComp;
    const target = sum + difference;
    addComp = target - sum - difference;
    sum = target;
    const delta = value - mean;
    mean += delta / nobs;
    ssqdm += ((nobs - 1) * delta * delta) / nobs;
  };
  const remove = (value: number): void => {
    nobs--;
    const difference = -value - removeComp;
    const target = sum + difference;
    removeComp = target - sum - difference;
    sum = target;
    if (nobs === 0) {
      mean = 0;
      ssqdm = 0;
      return;
    }
    const delta = value - mean;
    mean -= delta / nobs;
    ssqdm -= ((nobs + 1) * delta * delta) / nobs;
  };
  for (let position = from; position < to; position++) {
    const start = Math.max(from, position - frame.offset);
    const end = Math.min(to, position - frame.offset + frame.width);
    for (; hi < end; hi++) {
      const value = inputs[rows[hi]];
      if (!Number.isNaN(value)) add(value);
    }
    for (; lo < start; lo++) {
      const value = inputs[rows[lo]];
      if (!Number.isNaN(value)) remove(value);
    }
    if (op === "count") {
      out[rows[position]] = end - start >= frame.minPeriods ? nobs : Number.NaN;
      continue;
    }
    if (nobs < frame.minPeriods || nobs === 0) {
      out[rows[position]] = Number.NaN;
      continue;
    }
    if (op === "sum") out[rows[position]] = sum;
    else if (op === "mean") out[rows[position]] = sum / nobs;
    else {
      const variance = nobs > 1 ? Math.max(0, ssqdm / (nobs - 1)) : Number.NaN;
      out[rows[position]] = op === "var" ? variance : Math.sqrt(variance);
    }
  }
};

/** pandas' `ewm(...).mean()` of one group. */
export const ewmMean = (
  inputs: Float64Array,
  rows: Int32Array,
  from: number,
  to: number,
  alpha: number,
  adjust: boolean,
  ignoreNulls: boolean,
  minPeriods: number,
  out: Float64Array,
): void => {
  const minp = Math.max(minPeriods, 1);
  const oldFactor = 1 - alpha;
  const newWeight = adjust ? 1 : alpha;
  let weighted = Number.NaN;
  let oldWeight = 1;
  let nobs = 0;
  for (let position = from; position < to; position++) {
    const value = inputs[rows[position]];
    const observed = !Number.isNaN(value);
    if (observed) nobs++;
    if (position === from) weighted = value;
    else if (!Number.isNaN(weighted)) {
      if (observed || !ignoreNulls) {
        oldWeight *= oldFactor;
        if (observed) {
          if (weighted !== value) {
            weighted = (oldWeight * weighted + newWeight * value) / (oldWeight + newWeight);
          }
          oldWeight = adjust ? oldWeight + newWeight : 1;
        }
      }
    } else if (observed) weighted = value;
    out[rows[position]] = nobs >= minp ? weighted : Number.NaN;
  }
};

/** A rank method, as pandas'. */
export type Method = "average" | "min" | "max" | "first" | "dense";

/**
 * Ranks of one group's observed values from 1, ties resolved by `method`;
 * `sorted` is the group's observed positions, stably sorted by value.
 */
const rank = (
  inputs: Float64Array,
  rows: Int32Array,
  sorted: Int32Array,
  method: Method,
  out: Float64Array,
): void => {
  let dense = 0;
  let index = 0;
  while (index < sorted.length) {
    let sum = index + 1;
    const value = inputs[rows[sorted[index]]];
    while (sum < sorted.length && inputs[rows[sorted[sum]]] === value) sum++;
    dense++;
    for (let position = index; position < sum; position++) {
      const quotient =
        method === "average"
          ? (index + sum + 1) / 2
          : method === "min"
            ? index + 1
            : method === "max"
              ? sum
              : method === "first"
                ? position + 1
                : dense;
      out[rows[sorted[position]]] = quotient;
    }
    index = sum;
  }
};

/** Values as floats, NaN where `bits` marks a null. */
export const floats = (
  values: ArrayLike<number>,
  bits: Uint8Array,
  all: boolean,
  length: number,
): Float64Array => {
  const out = new Float64Array(length);
  for (let index = 0; index < length; index++)
    out[index] = all || Bitmap.get(bits, index) ? values[index] : Number.NaN;
  return out;
};

/** Calls `f` with each group's `[from, to)` range of positions. */
export const byGroup = (
  offsets: Int32Array,
  transform: (from: number, to: number) => void,
): void => {
  for (let group = 0; group + 1 < offsets.length; group++)
    transform(offsets[group], offsets[group + 1]);
};

/** For each row, the row `periods` before it in its group, or `-1`. */
export const shiftIndices = (
  rows: Int32Array,
  offsets: Int32Array,
  periods: number,
  length: number,
): Int32Array => {
  const out = new Int32Array(length).fill(-1);
  byGroup(offsets, (from, to) => {
    for (let position = from; position < to; position++) {
      const source = position - periods;
      if (source >= from && source < to) out[rows[position]] = rows[source];
    }
  });
  return out;
};

/** Ranks within every group. */
export const rankAll = (
  inputs: Float64Array,
  rows: Int32Array,
  offsets: Int32Array,
  method: Method,
  descending: boolean,
  out: Float64Array,
): void => {
  const sign = descending ? -1 : 1;
  byGroup(offsets, (from, to) => {
    const observed: Array<number> = [];
    for (let position = from; position < to; position++)
      if (!Number.isNaN(inputs[rows[position]])) observed.push(position);
    const sorted = Int32Array.from(observed).sort(
      (left, right) => sign * (inputs[rows[left]] - inputs[rows[right]]) || left - right,
    );
    rank(inputs, rows, sorted, method, out);
  });
};
