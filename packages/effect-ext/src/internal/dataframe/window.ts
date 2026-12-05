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
  x: Float64Array,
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
  for (let k = from; k < to; k++) {
    const start = Math.max(from, k - frame.offset);
    const end = Math.min(to, k - frame.offset + frame.width);
    for (; hi < end; hi++) {
      const v = x[rows[hi]];
      if (Number.isNaN(v)) continue;
      nobs++;
      while (tail > head && (max ? x[rows[deque[tail - 1]]] <= v : x[rows[deque[tail - 1]]] >= v))
        tail--;
      deque[tail++] = hi;
    }
    for (; lo < start; lo++) if (!Number.isNaN(x[rows[lo]])) nobs--;
    while (tail > head && deque[head] < start) head++;
    out[rows[k]] = nobs >= frame.minPeriods && tail > head ? x[rows[deque[head]]] : Number.NaN;
  }
};

/** A rolling or expanding aggregation of one group into `out`. */
export const rolling = (
  x: Float64Array,
  rows: Int32Array,
  from: number,
  to: number,
  frame: Frame,
  op: Op,
  out: Float64Array,
): void => {
  if (op === "min" || op === "max") {
    extreme(x, rows, from, to, frame, out, op === "max");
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
  const add = (v: number): void => {
    nobs++;
    const y = v - addComp;
    const t = sum + y;
    addComp = t - sum - y;
    sum = t;
    const delta = v - mean;
    mean += delta / nobs;
    ssqdm += ((nobs - 1) * delta * delta) / nobs;
  };
  const remove = (v: number): void => {
    nobs--;
    const y = -v - removeComp;
    const t = sum + y;
    removeComp = t - sum - y;
    sum = t;
    if (nobs === 0) {
      mean = 0;
      ssqdm = 0;
      return;
    }
    const delta = v - mean;
    mean -= delta / nobs;
    ssqdm -= ((nobs + 1) * delta * delta) / nobs;
  };
  for (let k = from; k < to; k++) {
    const start = Math.max(from, k - frame.offset);
    const end = Math.min(to, k - frame.offset + frame.width);
    for (; hi < end; hi++) {
      const v = x[rows[hi]];
      if (!Number.isNaN(v)) add(v);
    }
    for (; lo < start; lo++) {
      const v = x[rows[lo]];
      if (!Number.isNaN(v)) remove(v);
    }
    if (op === "count") {
      out[rows[k]] = end - start >= frame.minPeriods ? nobs : Number.NaN;
      continue;
    }
    if (nobs < frame.minPeriods || nobs === 0) {
      out[rows[k]] = Number.NaN;
      continue;
    }
    if (op === "sum") out[rows[k]] = sum;
    else if (op === "mean") out[rows[k]] = sum / nobs;
    else {
      const variance = nobs > 1 ? Math.max(0, ssqdm / (nobs - 1)) : Number.NaN;
      out[rows[k]] = op === "var" ? variance : Math.sqrt(variance);
    }
  }
};

/** pandas' `ewm(...).mean()` of one group. */
export const ewmMean = (
  x: Float64Array,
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
  for (let k = from; k < to; k++) {
    const v = x[rows[k]];
    const observed = !Number.isNaN(v);
    if (observed) nobs++;
    if (k === from) weighted = v;
    else if (!Number.isNaN(weighted)) {
      if (observed || !ignoreNulls) {
        oldWeight *= oldFactor;
        if (observed) {
          if (weighted !== v) {
            weighted = (oldWeight * weighted + newWeight * v) / (oldWeight + newWeight);
          }
          oldWeight = adjust ? oldWeight + newWeight : 1;
        }
      }
    } else if (observed) weighted = v;
    out[rows[k]] = nobs >= minp ? weighted : Number.NaN;
  }
};

/** A rank method, as pandas'. */
export type Method = "average" | "min" | "max" | "first" | "dense";

/**
 * Ranks of one group's observed values from 1, ties resolved by `method`;
 * `sorted` is the group's observed positions, stably sorted by value.
 */
const rank = (
  x: Float64Array,
  rows: Int32Array,
  sorted: Int32Array,
  method: Method,
  out: Float64Array,
): void => {
  let dense = 0;
  let i = 0;
  while (i < sorted.length) {
    let j = i + 1;
    const v = x[rows[sorted[i]]];
    while (j < sorted.length && x[rows[sorted[j]]] === v) j++;
    dense++;
    for (let k = i; k < j; k++) {
      const r =
        method === "average"
          ? (i + j + 1) / 2
          : method === "min"
            ? i + 1
            : method === "max"
              ? j
              : method === "first"
                ? k + 1
                : dense;
      out[rows[sorted[k]]] = r;
    }
    i = j;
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
  for (let i = 0; i < length; i++) out[i] = all || Bitmap.get(bits, i) ? values[i] : Number.NaN;
  return out;
};

/** Calls `f` with each group's `[from, to)` range of positions. */
export const byGroup = (offsets: Int32Array, f: (from: number, to: number) => void): void => {
  for (let g = 0; g + 1 < offsets.length; g++) f(offsets[g], offsets[g + 1]);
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
    for (let k = from; k < to; k++) {
      const source = k - periods;
      if (source >= from && source < to) out[rows[k]] = rows[source];
    }
  });
  return out;
};

/** Ranks within every group. */
export const rankAll = (
  x: Float64Array,
  rows: Int32Array,
  offsets: Int32Array,
  method: Method,
  descending: boolean,
  out: Float64Array,
): void => {
  const sign = descending ? -1 : 1;
  byGroup(offsets, (from, to) => {
    const observed: Array<number> = [];
    for (let k = from; k < to; k++) if (!Number.isNaN(x[rows[k]])) observed.push(k);
    const sorted = Int32Array.from(observed).sort(
      (a, b) => sign * (x[rows[a]] - x[rows[b]]) || a - b,
    );
    rank(x, rows, sorted, method, out);
  });
};
