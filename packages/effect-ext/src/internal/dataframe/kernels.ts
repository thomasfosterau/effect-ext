// fallow-ignore-file code-duplication
// fallow-ignore-file complexity
/**
 * The DataFrame prototype's loops: gathering rows, factorising keys into
 * dense codes, and per-group aggregation. Plain loops over typed arrays,
 * since a closure per row would cost more than the row's work; the table
 * and map paths repeat their loop bodies for the same reason.
 */
import * as Bitmap from "./bitmap.ts";

/** Any typed array a column holds its values or codes in. */
export type Values =
  | Float64Array
  | Float32Array
  | Int32Array
  | Uint32Array
  | Int16Array
  | Uint16Array
  | Int8Array
  | Uint8Array;

/**
 * Gathers `values[indices[i]]` into `out`, and the validity with it; an index
 * of -1 gathers a null. Returns the new bitmap, or `undefined` when every
 * gathered element is valid.
 */
export const gather = (
  values: Values,
  bits: Uint8Array,
  all: boolean,
  indices: Int32Array,
  out: Values,
): Uint8Array | undefined => {
  const n = indices.length;
  const validity = Bitmap.make(n);
  let nulls = 0;
  for (let i = 0; i < n; i++) {
    const j = indices[i];
    if (j >= 0 && (all || Bitmap.get(bits, j))) {
      out[i] = values[j]!;
      Bitmap.set(validity, i);
    } else nulls++;
  }
  return nulls === 0 ? undefined : validity;
};

/**
 * Dense codes for a numeric column's values in first-appearance order, with
 * `-1` for a null. Returns the codes and how many distinct values there are.
 */
export const factorizeValues = (
  values: Values,
  bits: Uint8Array,
  all: boolean,
  length: number,
  integral: boolean,
): { readonly codes: Int32Array; readonly cardinality: number } => {
  const codes = new Int32Array(length);
  if (integral) {
    // Small-range integers: a table indexed by value, not a map.
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < length; i++) {
      if (!all && !Bitmap.get(bits, i)) continue;
      const v = values[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (hi - lo < 1 << 22) {
      const ids = new Int32Array(Math.max(0, hi - lo + 1)).fill(-1);
      let seen = 0;
      for (let i = 0; i < length; i++) {
        if (!all && !Bitmap.get(bits, i)) {
          codes[i] = -1;
          continue;
        }
        const k = values[i] - lo;
        let id = ids[k];
        if (id < 0) id = ids[k] = seen++;
        codes[i] = id;
      }
      return { codes, cardinality: seen };
    }
  }
  const seen = new Map<number, number>();
  for (let i = 0; i < length; i++) {
    if (!all && !Bitmap.get(bits, i)) {
      codes[i] = -1;
      continue;
    }
    const v = values[i];
    const code = seen.get(v);
    if (code === undefined) {
      codes[i] = seen.size;
      seen.set(v, seen.size);
    } else codes[i] = code;
  }
  return { codes, cardinality: seen.size };
};

/** A categorical column's codes, with `-1` for a null. */
export const categoricalCodes = (
  codes: Int32Array,
  bits: Uint8Array,
  all: boolean,
  length: number,
): Int32Array => {
  const out = new Int32Array(length);
  for (let i = 0; i < length; i++) out[i] = all || Bitmap.get(bits, i) ? codes[i] : -1;
  return out;
};

/**
 * Combines per-column codes into one dense group id per row, in order of
 * first appearance. A row with a null key gets `-1` when `dropNulls`;
 * otherwise a null is a key of its own. Ids are made dense after each
 * column, so any number of key columns stays within exact integers.
 */
export const combine = (
  columns: ReadonlyArray<{ readonly codes: Int32Array; readonly cardinality: number }>,
  length: number,
  dropNulls: boolean,
): { readonly groups: Int32Array; readonly count: number; readonly first: Int32Array } => {
  let groups = new Int32Array(length);
  let count = 1;
  for (const column of columns) {
    const next = new Int32Array(length);
    const width = column.cardinality + 1;
    const keys = count * width;
    // A table indexed by key where it is small enough, otherwise a map.
    if (keys <= 1 << 22) {
      const ids = new Int32Array(keys).fill(-1);
      let seen = 0;
      for (let i = 0; i < length; i++) {
        const g = groups[i];
        const code = column.codes[i];
        if (g < 0 || (code < 0 && dropNulls)) {
          next[i] = -1;
          continue;
        }
        const key = g * width + (code < 0 ? column.cardinality : code);
        let id = ids[key];
        if (id < 0) id = ids[key] = seen++;
        next[i] = id;
      }
      groups = next;
      count = seen;
      continue;
    }
    const seen = new Map<number, number>();
    for (let i = 0; i < length; i++) {
      const g = groups[i];
      const code = column.codes[i];
      if (g < 0 || (code < 0 && dropNulls)) {
        next[i] = -1;
        continue;
      }
      const key = g * width + (code < 0 ? column.cardinality : code);
      const id = seen.get(key);
      if (id === undefined) {
        next[i] = seen.size;
        seen.set(key, seen.size);
      } else next[i] = id;
    }
    groups = next;
    count = seen.size;
  }
  const first = new Int32Array(count).fill(-1);
  for (let i = 0; i < length; i++) {
    const g = groups[i];
    if (g >= 0 && first[g] < 0) first[g] = i;
  }
  return { groups, count: length === 0 ? 0 : count, first };
};

/** Rows by group: `rows[offsets[g]]` to `rows[offsets[g + 1] - 1]`, in row order. */
export const buckets = (
  groups: Int32Array,
  count: number,
): { readonly offsets: Int32Array; readonly rows: Int32Array } => {
  const offsets = new Int32Array(count + 1);
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g >= 0) offsets[g + 1]++;
  }
  for (let g = 0; g < count; g++) offsets[g + 1] += offsets[g];
  const cursor = offsets.slice(0, count);
  const rows = new Int32Array(offsets[count]);
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g >= 0) rows[cursor[g]++] = i;
  }
  return { offsets, rows };
};

/** Per-group statistics of a numeric column over the non-null rows of each group. */
export interface Moments {
  readonly count: Uint32Array;
  readonly sum: Float64Array;
  readonly mean: Float64Array;
  /** Sum of squared deviations from the group's mean. */
  readonly m2: Float64Array;
  readonly min: Float64Array;
  readonly max: Float64Array;
  /** The first and last non-null row of each group, or -1. */
  readonly first: Int32Array;
  readonly last: Int32Array;
}

/** One pass for counts, sums, extremes and ends; a second for squared deviations. */
export const moments = (
  values: Values,
  bits: Uint8Array,
  all: boolean,
  groups: Int32Array,
  count: number,
  spread: boolean,
): Moments => {
  const n = new Uint32Array(count);
  const sum = new Float64Array(count);
  const min = new Float64Array(count).fill(Number.POSITIVE_INFINITY);
  const max = new Float64Array(count).fill(Number.NEGATIVE_INFINITY);
  const first = new Int32Array(count).fill(-1);
  const last = new Int32Array(count).fill(-1);
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g < 0 || (!all && !Bitmap.get(bits, i))) continue;
    const v = values[i];
    n[g]++;
    sum[g] += v;
    if (v < min[g]) min[g] = v;
    if (v > max[g]) max[g] = v;
    if (first[g] < 0) first[g] = i;
    last[g] = i;
  }
  const mean = new Float64Array(count);
  for (let g = 0; g < count; g++) mean[g] = n[g] > 0 ? sum[g] / n[g] : Number.NaN;
  const m2 = new Float64Array(count);
  if (spread)
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (g < 0 || (!all && !Bitmap.get(bits, i))) continue;
      const d = values[i] - mean[g];
      m2[g] += d * d;
    }
  return { count: n, sum, mean, m2, min, max, first, last };
};

/** Rows per group, nulls included. */
export const sizes = (groups: Int32Array, count: number): Uint32Array => {
  const out = new Uint32Array(count);
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g >= 0) out[g]++;
  }
  return out;
};

/** The rows where a boolean mask is valid and true. */
export const maskIndices = (
  mask: Values,
  bits: Uint8Array,
  all: boolean,
  length: number,
): Int32Array => {
  const out: Array<number> = [];
  for (let i = 0; i < length; i++) if (mask[i] !== 0 && (all || Bitmap.get(bits, i))) out.push(i);
  return Int32Array.from(out);
};

/** `0, 1, …, length - 1`. */
export const iota = (length: number): Int32Array => {
  const out = new Int32Array(length);
  for (let i = 0; i < length; i++) out[i] = i;
  return out;
};

/** The pairs of row indices a hash join emits, `-1` for a missing side. */
export const joinPairs = (
  left: Int32Array,
  right: Int32Array,
  count: number,
  how: "inner" | "left" | "full",
): { readonly left: Int32Array; readonly right: Int32Array } => {
  const { offsets, rows } = buckets(right, count);
  const matched = new Uint8Array(right.length);
  const l: Array<number> = [];
  const r: Array<number> = [];
  for (let i = 0; i < left.length; i++) {
    const g = left[i];
    const start = g >= 0 ? offsets[g] : 0;
    const end = g >= 0 ? offsets[g + 1] : 0;
    if (start === end && how !== "inner") {
      l.push(i);
      r.push(-1);
    }
    for (let k = start; k < end; k++) {
      l.push(i);
      r.push(rows[k]);
      matched[rows[k]] = 1;
    }
  }
  if (how === "full") {
    for (let j = 0; j < right.length; j++) {
      if (matched[j] === 0) {
        l.push(-1);
        r.push(j);
      }
    }
  }
  return { left: Int32Array.from(l), right: Int32Array.from(r) };
};

/**
 * Compares rows `i` and `j` of one sort key: nulls first or last, NaN after
 * every other number, then by value in the key's direction.
 */
export const compareAt = (
  values: Values,
  bits: Uint8Array,
  all: boolean,
  sign: number,
  nullsFirst: boolean,
  i: number,
  j: number,
): number => {
  const a = all || Bitmap.get(bits, i);
  const b = all || Bitmap.get(bits, j);
  if (!a || !b) return a === b ? 0 : (a ? 1 : -1) * (nullsFirst ? 1 : -1);
  const x = values[i];
  const y = values[j];
  if (Number.isNaN(x) || Number.isNaN(y))
    return Number.isNaN(x) === Number.isNaN(y) ? 0 : Number.isNaN(x) ? 1 : -1;
  return x < y ? -sign : x > y ? sign : 0;
};

/** `rows` stably sorted by the comparisons, the first deciding most. */
export const order = (
  compares: ReadonlyArray<(i: number, j: number) => number>,
  rows: Int32Array,
): Int32Array =>
  rows.slice().sort((i, j) => {
    for (const compare of compares) {
      const c = compare(i, j);
      if (c !== 0) return c;
    }
    return 0;
  });

/** `rank[groups[i]]` for each row, keeping `-1`. */
export const relabel = (groups: Int32Array, rank: Int32Array): Int32Array => {
  const out = new Int32Array(groups.length);
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    out[i] = g < 0 ? -1 : rank[g];
  }
  return out;
};
