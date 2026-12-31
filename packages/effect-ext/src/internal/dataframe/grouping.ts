/** Sort comparators and group ids shared by `DataFrame` and its window functions. */
import * as Array from "effect/Array";
import * as Predicate from "effect/Predicate";
import type * as Column from "../../Column.ts";
import * as Bitmap from "./bitmap.ts";
import * as Kernels from "./kernels.ts";

/** Compares two rows by index. */
export type Compare = (i: number, j: number) => number;

/** A column's row order: nulls first or last, NaN after numbers, categories in category order. */
export const comparator = (
  column: Column.Column,
  descending: boolean,
  nullsFirst: boolean,
): Compare => {
  const sign = descending ? -1 : 1;
  const { bits, all } = Bitmap.read(column.validity);
  const values = Predicate.isTagged(column, "Categorical") ? column.codes : column.values;
  return (index, right) => Kernels.compareAt(values, bits, all, sign, nullsFirst, index, right);
};

/** Dense codes for a column's values, `-1` for a null. */
export const codesOf = (
  column: Column.Column,
): { readonly codes: Int32Array; readonly cardinality: number } => {
  const { bits, all } = Bitmap.read(column.validity);
  return Predicate.isTagged(column, "Categorical")
    ? {
        codes: Kernels.categoricalCodes(column.codes, bits, all, column.length),
        cardinality: column.categories.length,
      }
    : Kernels.factorizeValues(
        column.values,
        bits,
        all,
        column.length,
        column.dtype.kind !== "float",
      );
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
    count,
    first: firstOf,
  } = Kernels.combine(Array.map(columns, codesOf), length, dropNulls);
  const sorted = Kernels.order(
    Array.map(columns, (column) => comparator(column, false, false)),
    firstOf,
  );
  const rank = new Int32Array(count);
  sorted.forEach((row, index) => {
    rank[ids[row] ?? 0] = index;
  });
  return { groups: Kernels.relabel(ids, rank), count, firstRows: sorted };
};
