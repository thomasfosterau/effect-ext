/**
 * Moving a `DataFrame` between wide and long forms, as pandas: `melt`
 * (column by column) and `stack` (row by row) turn value columns into
 * `variable` and `value` columns, and `unstack` turns them back. Value
 * columns of different numeric types are promoted to one, as `DType.promote`.
 *
 * **Experimental**: a prototype, whose API will change once it has been used.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameStack from "@thomasfosterau/effect-ext/DataFrameStack"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const wide = DataFrame.make({
 *   division: Column.categorical(["Kooyong", "Higgins"]),
 *   alp: Column.fromIterable(DType.f64, [10, 30]),
 *   lib: Column.fromIterable(DType.f64, [40, 35]),
 * })
 * const long = DataFrameStack.stack(wide, { index: ["division"], variable: "party", value: "share" })
 * console.log(DataFrame.toRows(long).map((row) => [row.division, row.party, row.share].map(String).join(" ")))
 * ```
 *
 * @since 0.6.0
 */
import * as Arr from "effect/Array";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Column from "./Column.ts";
import * as DataFrame from "./DataFrame.ts";
import * as DType from "./DType.ts";
import * as Internal from "./internal/dataframe/column.ts";
import * as Grouping from "./internal/dataframe/grouping.ts";
import { InvalidArgumentError } from "./Panic.ts";

const panic = (operation: string, reason: string) =>
  new InvalidArgumentError({ operation: `DataFrameStack.${operation}`, reason });

/**
 * Which columns identify a row and which hold values, and what to call the
 * long form's columns (`variable` and `value` by default).
 *
 * @category models
 * @since 0.6.0
 */
export interface Long {
  /** The columns repeated on every long row. */
  readonly index: ReadonlyArray<string>;
  /** The value columns, by default every column not in `index`. */
  readonly columns?: ReadonlyArray<string>;
  readonly variable?: string;
  readonly value?: string;
}

/** The value columns, promoted to one type when numeric. */
const valueColumns = (
  self: DataFrame.DataFrame,
  names: Arr.NonEmptyReadonlyArray<string>,
  operation: string,
): Arr.NonEmptyArray<Column.Column> => {
  const columns = Arr.map(names, (name) => DataFrame.column(self, name));
  if (Arr.every(columns, (c) => P.isTagged(c, "Categorical"))) return columns;
  const dtypes = Arr.map(columns, (c) => {
    if (P.isTagged(c, "Categorical")) {
      throw panic(operation, "the value columns must be all numeric or all categorical");
    }
    return c.dtype;
  });
  const dtype = Arr.reduce(Arr.tailNonEmpty(dtypes), Arr.headNonEmpty(dtypes), (a, b) =>
    DType.promote(a, b),
  );
  return Arr.map(columns, (c) =>
    P.isTagged(c, "Numeric") && c.dtype !== dtype ? Internal.cast(c, dtype) : c,
  );
};

const long = (
  self: DataFrame.DataFrame,
  options: Long,
  operation: string,
  byColumn: boolean,
): DataFrame.DataFrame => {
  const names = options.columns ?? Arr.filter(self.names, (name) => !options.index.includes(name));
  if (!Arr.isReadonlyArrayNonEmpty(names)) throw panic(operation, "there are no value columns");
  const values = valueColumns(self, names, operation);
  const n = self.length;
  const k = names.length;
  // Long row r is row `row(r)` of value column `which(r)`.
  const row = (r: number) => (byColumn ? r % n : Math.floor(r / k));
  const which = (r: number) => (byColumn ? Math.floor(r / n) : r % k);
  const rows = Int32Array.from({ length: n * k }, (_, r) => row(r));
  const stacked = Arr.reduce(Arr.tailNonEmpty(values), Arr.headNonEmpty(values), (a, c) =>
    Column.concat(a, c),
  );
  return DataFrame.make({
    ...R.fromEntries(
      Arr.map(
        options.index,
        (name) => [name, Column.take(DataFrame.column(self, name), rows)] as const,
      ),
    ),
    [options.variable ?? "variable"]: Column.fromCodes(
      names,
      Int32Array.from({ length: n * k }, (_, r) => which(r)),
    ),
    [options.value ?? "value"]: Column.take(
      stacked,
      Int32Array.from({ length: n * k }, (_, r) => which(r) * n + row(r)),
    ),
  });
};

/**
 * The long form, value column by value column: every row of the first
 * value column, then every row of the next, as pandas' `melt`.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameStack from "@thomasfosterau/effect-ext/DataFrameStack"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const wide = DataFrame.make({
 *   id: Column.fromIterable(DType.i32, [1, 2]),
 *   a: Column.fromIterable(DType.i32, [10, 20]),
 *   b: Column.fromIterable(DType.f32, [0.5, 1.5]),
 * })
 * const long = DataFrameStack.melt(wide, { index: ["id"] })
 * console.log(long.length, DataFrame.column(long, "value")._tag)
 * // → 4 Numeric
 * ```
 *
 * @category reshaping
 * @since 0.6.0
 */
export const melt = (self: DataFrame.DataFrame, options: Long): DataFrame.DataFrame =>
  long(self, options, "melt", true);

/**
 * The long form, row by row: each row's value columns in turn, as pandas'
 * `set_index(index).stack()` (which keeps nulls since pandas 3).
 *
 * @example
 * ```ts
 * import { Array } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameStack from "@thomasfosterau/effect-ext/DataFrameStack"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const wide = DataFrame.make({
 *   id: Column.fromIterable(DType.i32, [1, 2]),
 *   a: Column.fromIterable(DType.i32, [10, 20]),
 *   b: Column.fromIterable(DType.i32, [11, 21]),
 * })
 * const long = DataFrameStack.stack(wide, { index: ["id"] })
 * console.log(Array.getSomes(Column.toArray(DataFrame.column(long, "value"))))
 * // → [ 10, 11, 20, 21 ]
 * ```
 *
 * @category reshaping
 * @since 0.6.0
 */
export const stack = (self: DataFrame.DataFrame, options: Long): DataFrame.DataFrame =>
  long(self, options, "stack", false);

/**
 * The wide form of a long frame: a row per distinct `index`, a column per
 * category of `columns` holding `values`, as pandas' `unstack`. Rows and
 * columns are in key order: a categorical's in category order, where pandas
 * sorts the labels of a column of strings. Each
 * combination of `index` and `columns` may appear once; for an aggregate
 * over repeats use `DataFrame.pivot`.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameStack from "@thomasfosterau/effect-ext/DataFrameStack"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const long = DataFrame.make({
 *   id: Column.fromIterable(DType.i32, [1, 1, 2]),
 *   party: Column.categorical(["a", "b", "a"]),
 *   share: Column.fromIterable(DType.f64, [0.4, 0.6, 0.5]),
 * })
 * console.log(DataFrameStack.unstack(long, { index: ["id"], columns: "party", values: "share" }).names)
 * // → [ 'id', 'a', 'b' ]
 * ```
 *
 * @category reshaping
 * @since 0.6.0
 */
export const unstack = (
  self: DataFrame.DataFrame,
  options: {
    readonly index: ReadonlyArray<string>;
    readonly columns: string;
    readonly values: string;
  },
): DataFrame.DataFrame => {
  const keys = [...options.index, options.columns];
  const { groups, count } = Grouping.groups(
    Arr.map(keys, (key) => DataFrame.column(self, key)),
    self.length,
    true,
  );
  if (count !== groups.filter((g) => g >= 0).length) {
    throw panic("unstack", `${keys.join(", ")} repeat; use DataFrame.pivot to aggregate`);
  }
  return DataFrame.pivot(self, { ...options, aggregate: "first" });
};
