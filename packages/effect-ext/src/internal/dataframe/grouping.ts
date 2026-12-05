/** Sort comparators and group ids shared by `DataFrame` and its window functions. */
import * as Arr from "effect/Array";
import * as P from "effect/Predicate";
import type * as Column from "../../Column.ts";
import * as Bitmap from "./bitmap.ts";
import * as Kernels from "./kernels.ts";

/** Compares two rows by index. */
export type Compare = (i: number, j: number) => number;

/** A column's row order: nulls first or last, NaN after numbers, categories in category order. */
export const comparator = (c: Column.Column, descending: boolean, nullsFirst: boolean): Compare => {
  const sign = descending ? -1 : 1;
  const { bits, all } = Bitmap.read(c.validity);
  const values = P.isTagged(c, "Categorical") ? c.codes : c.values;
  return (i, j) => Kernels.compareAt(values, bits, all, sign, nullsFirst, i, j);
};

/** Dense codes for a column's values, `-1` for a null. */
export const codesOf = (
  c: Column.Column,
): { readonly codes: Int32Array; readonly cardinality: number } => {
  const { bits, all } = Bitmap.read(c.validity);
  return P.isTagged(c, "Categorical")
    ? {
        codes: Kernels.categoricalCodes(c.codes, bits, all, c.length),
        cardinality: c.categories.length,
      }
    : Kernels.factorizeValues(c.values, bits, all, c.length, c.dtype.kind !== "float");
};

/** Each row's group, numbered in key order, `-1` for a dropped null key. */
export interface Groups {
  readonly groups: Int32Array;
  readonly count: number;
  /** The first row of each group, in key order. */
  readonly firstRows: Int32Array;
}

/** The groups of rows sharing a value in every one of `columns`. */
export const groups = (
  columns: ReadonlyArray<Column.Column>,
  length: number,
  dropNulls: boolean,
): Groups => {
  const {
    groups: ids,
    count: n,
    first: firstOf,
  } = Kernels.combine(Arr.map(columns, codesOf), length, dropNulls);
  const sorted = Kernels.order(
    Arr.map(columns, (c) => comparator(c, false, false)),
    firstOf,
  );
  const rank = new Int32Array(n);
  sorted.forEach((row, k) => {
    rank[ids[row] ?? 0] = k;
  });
  return { groups: Kernels.relabel(ids, rank), count: n, firstRows: sorted };
};
