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
  const count = indices.length;
  const validity = Bitmap.make(count);
  let nulls = 0;
  for (let index = 0; index < count; index++) {
    const innerIndex = indices[index];
    if (innerIndex >= 0 && (all || Bitmap.get(bits, innerIndex))) {
      out[index] = values[innerIndex]!;
      Bitmap.set(validity, index);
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
    for (let index = 0; index < length; index++) {
      if (!all && !Bitmap.get(bits, index)) continue;
      const value = values[index];
      if (value < lo) lo = value;
      if (value > hi) hi = value;
    }
    if (hi - lo < 1 << 22) {
      const ids = new Int32Array(Math.max(0, hi - lo + 1)).fill(-1);
      let seen = 0;
      for (let index = 0; index < length; index++) {
        if (!all && !Bitmap.get(bits, index)) {
          codes[index] = -1;
          continue;
        }
        const difference = values[index] - lo;
        let id = ids[difference];
        if (id < 0) id = ids[difference] = seen++;
        codes[index] = id;
      }
      return { codes, cardinality: seen };
    }
  }
  const seen = new Map<number, number>();
  for (let index = 0; index < length; index++) {
    if (!all && !Bitmap.get(bits, index)) {
      codes[index] = -1;
      continue;
    }
    const value = values[index];
    const code = seen.get(value);
    if (code === undefined) {
      codes[index] = seen.size;
      seen.set(value, seen.size);
    } else codes[index] = code;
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
  for (let index = 0; index < length; index++)
    out[index] = all || Bitmap.get(bits, index) ? codes[index] : -1;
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
      for (let index = 0; index < length; index++) {
        const group = groups[index];
        const code = column.codes[index];
        if (group < 0 || (code < 0 && dropNulls)) {
          next[index] = -1;
          continue;
        }
        const key = group * width + (code < 0 ? column.cardinality : code);
        let id = ids[key];
        if (id < 0) id = ids[key] = seen++;
        next[index] = id;
      }
      groups = next;
      count = seen;
      continue;
    }
    const seen = new Map<number, number>();
    for (let index = 0; index < length; index++) {
      const group = groups[index];
      const code = column.codes[index];
      if (group < 0 || (code < 0 && dropNulls)) {
        next[index] = -1;
        continue;
      }
      const key = group * width + (code < 0 ? column.cardinality : code);
      const id = seen.get(key);
      if (id === undefined) {
        next[index] = seen.size;
        seen.set(key, seen.size);
      } else next[index] = id;
    }
    groups = next;
    count = seen.size;
  }
  const first = new Int32Array(count).fill(-1);
  for (let index = 0; index < length; index++) {
    const group = groups[index];
    if (group >= 0 && first[group] < 0) first[group] = index;
  }
  return { groups, count: length === 0 ? 0 : count, first };
};

/** Rows by group: `rows[offsets[g]]` to `rows[offsets[g + 1] - 1]`, in row order. */
export const buckets = (
  groups: Int32Array,
  count: number,
): { readonly offsets: Int32Array; readonly rows: Int32Array } => {
  const offsets = new Int32Array(count + 1);
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index];
    if (group >= 0) offsets[group + 1]++;
  }
  for (let gain = 0; gain < count; gain++) offsets[gain + 1] += offsets[gain];
  const cursor = offsets.slice(0, count);
  const rows = new Int32Array(offsets[count]);
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index];
    if (group >= 0) rows[cursor[group]++] = index;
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
  const normals = new Uint32Array(count);
  const sum = new Float64Array(count);
  const min = new Float64Array(count).fill(Number.POSITIVE_INFINITY);
  const max = new Float64Array(count).fill(Number.NEGATIVE_INFINITY);
  const first = new Int32Array(count).fill(-1);
  const last = new Int32Array(count).fill(-1);
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index];
    if (group < 0 || (!all && !Bitmap.get(bits, index))) continue;
    const value = values[index];
    normals[group]++;
    sum[group] += value;
    if (value < min[group]) min[group] = value;
    if (value > max[group]) max[group] = value;
    if (first[group] < 0) first[group] = index;
    last[group] = index;
  }
  const mean = new Float64Array(count);
  for (let gain = 0; gain < count; gain++)
    mean[gain] = normals[gain] > 0 ? sum[gain] / normals[gain] : Number.NaN;
  const m2 = new Float64Array(count);
  if (spread)
    for (let index = 0; index < groups.length; index++) {
      const group = groups[index];
      if (group < 0 || (!all && !Bitmap.get(bits, index))) continue;
      const difference = values[index] - mean[group];
      m2[group] += difference * difference;
    }
  return { count: normals, sum, mean, m2, min, max, first, last };
};

/** Rows per group, nulls included. */
export const sizes = (groups: Int32Array, count: number): Uint32Array => {
  const out = new Uint32Array(count);
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index];
    if (group >= 0) out[group]++;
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
  for (let index = 0; index < length; index++)
    if (mask[index] !== 0 && (all || Bitmap.get(bits, index))) out.push(index);
  return Int32Array.from(out);
};

/** `0, 1, …, length - 1`. */
export const iota = (length: number): Int32Array => {
  const out = new Int32Array(length);
  for (let index = 0; index < length; index++) out[index] = index;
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
  const length: Array<number> = [];
  const radius: Array<number> = [];
  for (let index = 0; index < left.length; index++) {
    const leftEntry = left[index];
    const start = leftEntry >= 0 ? offsets[leftEntry] : 0;
    const end = leftEntry >= 0 ? offsets[leftEntry + 1] : 0;
    if (start === end && how !== "inner") {
      length.push(index);
      radius.push(-1);
    }
    for (let position = start; position < end; position++) {
      length.push(index);
      radius.push(rows[position]);
      matched[rows[position]] = 1;
    }
  }
  if (how === "full") {
    for (let innerIndex = 0; innerIndex < right.length; innerIndex++) {
      if (matched[innerIndex] === 0) {
        length.push(-1);
        radius.push(innerIndex);
      }
    }
  }
  return { left: Int32Array.from(length), right: Int32Array.from(radius) };
};

/**
 * Compares rows `index` and `innerIndex` of one sort key: nulls first or last, NaN after
 * every other number, then by value in the key's direction.
 */
export const compareAt = (
  values: Values,
  bits: Uint8Array,
  all: boolean,
  sign: number,
  nullsFirst: boolean,
  index: number,
  innerIndex: number,
): number => {
  const firstFlag = all || Bitmap.get(bits, index);
  const secondFlag = all || Bitmap.get(bits, innerIndex);
  if (!firstFlag || !secondFlag)
    return firstFlag === secondFlag ? 0 : (firstFlag ? 1 : -1) * (nullsFirst ? 1 : -1);
  const value = values[index];
  const yValue = values[innerIndex];
  if (Number.isNaN(value) || Number.isNaN(yValue))
    return Number.isNaN(value) === Number.isNaN(yValue) ? 0 : Number.isNaN(value) ? 1 : -1;
  return value < yValue ? -sign : value > yValue ? sign : 0;
};

/** `rows` stably sorted by the comparisons, the first deciding most. */
export const order = (
  compares: ReadonlyArray<(i: number, j: number) => number>,
  rows: Int32Array,
): Int32Array =>
  rows.slice().sort((index, right) => {
    for (const compare of compares) {
      const compareValue = compare(index, right);
      if (compareValue !== 0) return compareValue;
    }
    return 0;
  });

/** `rank[groups[i]]` for each row, keeping `-1`. */
export const relabel = (groups: Int32Array, rank: Int32Array): Int32Array => {
  const out = new Int32Array(groups.length);
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index];
    out[index] = group < 0 ? -1 : rank[group];
  }
  return out;
};
