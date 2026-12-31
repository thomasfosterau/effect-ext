/**
 * Window functions over a `DataFrame`'s rows, each returning a column
 * aligned with the frame: rolling, expanding and exponentially weighted
 * aggregations, ranks and shifts. With `by`, each runs within the groups of
 * those key columns (a row with a null key gets a null), in row order, as
 * pandas' `groupby(...).rolling`, `.rank` and `.shift`. Missing values (nulls
 * and NaN) are skipped, as pandas skips NaN.
 *
 * **Experimental**: a prototype, whose API will change once it has been used.
 *
 * @example
 * ```ts
 * import { Array } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameWindow from "@thomasfosterau/effect-ext/DataFrameWindow"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const polls = DataFrame.make({
 *   pollster: Column.categorical(["A", "B", "A", "B", "A"]),
 *   alp: Column.fromIterable(DType.f64, [52, 50, 54, 51, 53]),
 * })
 * const average = DataFrameWindow.rolling(polls, "alp", "mean", { window: 2, by: ["pollster"], minPeriods: 1 })
 * console.log(Array.getSomes(Column.toArray(average)))
 * // → [ 52, 50, 53, 50.5, 53.5 ]
 * ```
 *
 * @since 0.6.0
 */
import * as Array from "effect/Array";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Column from "./Column.ts";
import * as DataFrame from "./DataFrame.ts";
import * as DType from "./DType.ts";
import * as Bitmap from "./internal/dataframe/bitmap.ts";
import * as Grouping from "./internal/dataframe/grouping.ts";
import * as Kernels from "./internal/dataframe/kernels.ts";
import * as Window from "./internal/dataframe/window.ts";
import { InvalidArgumentError } from "./Panic.ts";

/**
 * A rolling or expanding aggregation: `count` (observations), `sum`,
 * `mean`, `min`, `max`, and `var` and `std` with one degree of freedom.
 *
 * @category models
 * @since 0.6.0
 */
export type Aggregation = Window.Op;

/**
 * The key columns a window function runs within.
 *
 * @category models
 * @since 0.6.0
 */
export interface Over {
  readonly by?: ReadonlyArray<string>;
}

const panic = (operation: string, reason: string) =>
  new InvalidArgumentError({ operation: `DataFrameWindow.${operation}`, reason });

interface Partition {
  /** Each group's rows, in row order: `rows[offsets[g]]` to `rows[offsets[g + 1] - 1]`. */
  readonly rows: Int32Array;
  readonly offsets: Int32Array;
}

const partition = (self: DataFrame.DataFrame, over?: Over): Partition =>
  Array.match(over?.by ?? [], {
    onEmpty: () => ({ rows: Kernels.iota(self.length), offsets: Int32Array.of(0, self.length) }),
    onNonEmpty: (by) => {
      const { groups, count } = Grouping.groups(
        Array.map(by, (key) => DataFrame.column(self, key)),
        self.length,
        true,
      );
      return Kernels.buckets(groups, count);
    },
  });

/** A column's values as floats, NaN where null; a categorical's are its codes. */
const floatsOf = (column: Column.Column): Float64Array => {
  const { bits, all } = Bitmap.read(column.validity);
  return Window.floats(
    Predicate.isTagged(column, "Categorical") ? column.codes : column.values,
    bits,
    all,
    column.length,
  );
};

const numbers = (self: DataFrame.DataFrame, name: string, operation: string): Float64Array => {
  const column = DataFrame.column(self, name);
  if (Predicate.isTagged(column, "Categorical"))
    throw panic(operation, `${name} is categorical, not numeric`);
  return floatsOf(column);
};

const result = (out: Float64Array): Column.Numeric<"f64"> => {
  const validity = Bitmap.make(out.length);
  out.forEach((value, index) => {
    if (!Number.isNaN(value)) Bitmap.set(validity, index);
  });
  return Column.fromArray(DType.f64, out, { validity });
};

const nans = (length: number): Float64Array => new Float64Array(length).fill(Number.NaN);

const atLeast = (count: number, least: number, operation: string, what: string): number => {
  if (!Number.isInteger(count) || count < least) {
    throw panic(operation, `${what} must be an integer of at least ${least}, not ${count}`);
  }
  return count;
};

const run = (
  self: DataFrame.DataFrame,
  name: string,
  op: Aggregation,
  frame: (size: number) => Window.Frame,
  operation: string,
  over?: Over,
): Column.Numeric<"f64"> => {
  const numbersResult = numbers(self, name, operation);
  const partitionResult = partition(self, over);
  const out = nans(self.length);
  Window.byGroup(partitionResult.offsets, (from, to) =>
    Window.rolling(numbersResult, partitionResult.rows, from, to, frame(to - from), op, out),
  );
  return result(out);
};

/**
 * An aggregation over a sliding window of `window` rows ending at each row,
 * or centred on it (`center`: the row and `floor(window / 2)` before it).
 * A window yields a result once it holds `minPeriods` observations
 * (default `window`); `count` compares rows, not observations, as pandas.
 *
 * @example
 * ```ts
 * import { Array } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameWindow from "@thomasfosterau/effect-ext/DataFrameWindow"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1, 2, 3, 4]) })
 * console.log(Column.toArray(DataFrameWindow.rolling(df, "x", "sum", { window: 2 })).map(String))
 * // → [ 'Option.none()', 'Option.some(3)', 'Option.some(5)', 'Option.some(7)' ]
 * console.log(Array.getSomes(Column.toArray(DataFrameWindow.rolling(df, "x", "max", { window: 3, center: true, minPeriods: 1 }))))
 * // → [ 2, 3, 4, 4 ]
 * ```
 *
 * @category windows
 * @since 0.6.0
 */
export const rolling = (
  self: DataFrame.DataFrame,
  name: string,
  op: Aggregation,
  options: Over & {
    readonly window: number;
    readonly minPeriods?: number;
    readonly center?: boolean;
  },
): Column.Numeric<"f64"> => {
  const width = atLeast(options.window, 1, "rolling", "window");
  const minPeriods = atLeast(options.minPeriods ?? width, 0, "rolling", "minPeriods");
  const offset = options.center === true ? Math.floor(width / 2) : width - 1;
  return run(self, name, op, () => ({ width, offset, minPeriods }), "rolling", options);
};

/**
 * An aggregation over every row up to and including each row, once there
 * are `minPeriods` observations (default 1).
 *
 * @example
 * ```ts
 * import { Array } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameWindow from "@thomasfosterau/effect-ext/DataFrameWindow"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1, 2, 3]) })
 * console.log(Array.getSomes(Column.toArray(DataFrameWindow.expanding(df, "x", "sum"))))
 * // → [ 1, 3, 6 ]
 * ```
 *
 * @category windows
 * @since 0.6.0
 */
export const expanding = (
  self: DataFrame.DataFrame,
  name: string,
  op: Aggregation,
  options?: Over & { readonly minPeriods?: number },
): Column.Numeric<"f64"> => {
  const minPeriods = atLeast(options?.minPeriods ?? 1, 0, "expanding", "minPeriods");
  return run(
    self,
    name,
    op,
    (size) => ({ width: size, offset: size - 1, minPeriods }),
    "expanding",
    options,
  );
};

/**
 * How fast an exponentially weighted mean forgets, as one of pandas'
 * parameters: `alpha` in `(0, 1]`, or a `span` (`alpha = 2 / (span + 1)`),
 * `centerOfMass` (`alpha = 1 / (1 + centerOfMass)`) or `halfLife` in rows.
 *
 * @category models
 * @since 0.6.0
 */
export type Decay =
  | { readonly alpha: number }
  | { readonly span: number }
  | { readonly centerOfMass: number }
  | { readonly halfLife: number };

/** Each `Decay` parameter as `alpha`, or NaN outside its domain. */
const toAlpha = {
  alpha: (alpha: number) => alpha,
  span: (span: number) => (span >= 1 ? 2 / (span + 1) : Number.NaN),
  centerOfMass: (com: number) => (com >= 0 ? 1 / (1 + com) : Number.NaN),
  halfLife: (halfLife: number) => (halfLife > 0 ? 1 - Math.exp(-Math.LN2 / halfLife) : Number.NaN),
} as const;

const alphaOf = (decay: Decay): number => {
  const record: Readonly<Record<string, number>> = decay;
  const given = Array.filter(Record.keys(toAlpha), (key) => key in record);
  if (!Array.isReadonlyArrayNonEmpty(given) || given.length > 1) {
    throw panic("ewmMean", "give exactly one of alpha, span, centerOfMass and halfLife");
  }
  const key = Array.headNonEmpty(given);
  const alpha = toAlpha[key](record[key] ?? Number.NaN);
  if (!(alpha > 0 && alpha <= 1)) throw panic("ewmMean", `${key} is out of range`);
  return alpha;
};

/**
 * The exponentially weighted mean, as pandas' `ewm(...).mean()`. With
 * `adjust` (the default) each value's weight is `(1 - alpha)^age` over the
 * sum of weights; without, the mean is the recurrence
 * `y = (1 - alpha) y + alpha x`. A missing value still ages the weights
 * unless `ignoreNulls`. Rows before `minPeriods` observations are null.
 *
 * @example
 * ```ts
 * import { Array } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameWindow from "@thomasfosterau/effect-ext/DataFrameWindow"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [0, 10]) })
 * console.log(Array.getSomes(Column.toArray(DataFrameWindow.ewmMean(df, "x", { alpha: 0.5, adjust: false }))))
 * // → [ 0, 5 ]
 * ```
 *
 * @category windows
 * @since 0.6.0
 */
export const ewmMean = (
  self: DataFrame.DataFrame,
  name: string,
  options: Decay &
    Over & {
      readonly adjust?: boolean;
      readonly ignoreNulls?: boolean;
      readonly minPeriods?: number;
    },
): Column.Numeric<"f64"> => {
  const { by: _, adjust, ignoreNulls, minPeriods, ...decay } = options;
  const alpha = alphaOf(decay);
  const least = atLeast(minPeriods ?? 0, 0, "ewmMean", "minPeriods");
  const numbersResult = numbers(self, name, "ewmMean");
  const partitionResult = partition(self, options);
  const out = nans(self.length);
  Window.byGroup(partitionResult.offsets, (from, to) =>
    Window.ewmMean(
      numbersResult,
      partitionResult.rows,
      from,
      to,
      alpha,
      adjust ?? true,
      ignoreNulls ?? false,
      least,
      out,
    ),
  );
  return result(out);
};

/**
 * Each row's rank from 1 among the observed values (of its group), ties
 * resolved as pandas' `method`: `average` (the default), `min`, `max`,
 * `first` (in row order) or `dense`. A missing value's rank is null. A
 * categorical column ranks in category order.
 *
 * @example
 * ```ts
 * import { Array } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameWindow from "@thomasfosterau/effect-ext/DataFrameWindow"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [20, 10, 20]) })
 * console.log(Array.getSomes(Column.toArray(DataFrameWindow.rank(df, "x"))))
 * // → [ 2.5, 1, 2.5 ]
 * ```
 *
 * @category windows
 * @since 0.6.0
 */
export const rank = (
  self: DataFrame.DataFrame,
  name: string,
  options?: Over & { readonly method?: Window.Method; readonly descending?: boolean },
): Column.Numeric<"f64"> => {
  const floatsOfResult = floatsOf(DataFrame.column(self, name));
  const partitionResult = partition(self, options);
  const out = nans(self.length);
  Window.rankAll(
    floatsOfResult,
    partitionResult.rows,
    partitionResult.offsets,
    options?.method ?? "average",
    options?.descending === true,
    out,
  );
  return result(out);
};

/**
 * The column moved `periods` rows later (earlier when negative) within each
 * group, null where nothing moves in. The column keeps its type.
 *
 * @example
 * ```ts
 * import { Array } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameWindow from "@thomasfosterau/effect-ext/DataFrameWindow"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.i32, [1, 2, 3]) })
 * console.log(Column.toArray(DataFrameWindow.shift(df, "x", 1)).map(String))
 * // → [ 'Option.none()', 'Option.some(1)', 'Option.some(2)' ]
 * ```
 *
 * @category windows
 * @since 0.6.0
 */
export const shift = (
  self: DataFrame.DataFrame,
  name: string,
  periods: number,
  options?: Over,
): Column.Column => {
  if (!Number.isInteger(periods)) {
    throw panic("shift", `periods must be an integer, not ${periods}`);
  }
  const partitionResult = partition(self, options);
  return Column.take(
    DataFrame.column(self, name),
    Window.shiftIndices(partitionResult.rows, partitionResult.offsets, periods, self.length),
  );
};
