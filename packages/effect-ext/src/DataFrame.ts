/**
 * A columnar table for results, poll and census data: named `Column`s of one
 * length, with filter, sort, split-apply-combine group-by, hash joins,
 * crossing (every combination of categories, for post-stratification cells)
 * and pivot. Operations return new frames that share the columns they leave
 * unchanged. Nulls follow pandas, except in joins, which follow Polars: a
 * null key matches nothing.
 *
 * **Experimental**: a prototype, whose API will change once it has been used,
 * and which may move to effect-statistics.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const booths = DataFrame.make({
 *   division: Column.categorical(["Kooyong", "Kooyong", "Higgins"]),
 *   formal: Column.fromIterable(DType.u32, [1200, 800, 950]),
 * })
 * const totals = DataFrame.groupBy(booths, ["division"], { formal: DataFrame.sum("formal") })
 * console.log(DataFrame.toRows(totals).map((row) => [row.division, row.formal]))
 * ```
 *
 * @since 0.6.0
 */
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Column from "./Column.ts";
import * as DType from "./DType.ts";
import * as Bitmap from "./internal/dataframe/bitmap.ts";
import * as Grouping from "./internal/dataframe/grouping.ts";
import * as Kernels from "./internal/dataframe/kernels.ts";
import { InvalidArgumentError } from "./Panic.ts";

/**
 * A table: columns of one `length`, in `names` order.
 *
 * @category models
 * @since 0.6.0
 */
export interface DataFrame {
  readonly names: ReadonlyArray<string>;
  readonly columns: Readonly<Record<string, Column.Column>>;
  readonly length: number;
}

/**
 * A row: each column's element, `None` where null.
 *
 * @category models
 * @since 0.6.0
 */
export type Row = Readonly<Record<string, Option.Option<Column.Value>>>;

const panic = (operation: string, reason: string) =>
  new InvalidArgumentError({ operation: `DataFrame.${operation}`, reason });

/**
 * A frame of `columns`, which must all have one length.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1, 2]) })
 * console.log(df.names, df.length)
 * // → [ 'x' ] 2
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const make = (columns: Readonly<Record<string, Column.Column>>): DataFrame =>
  fromEntries(Record.toEntries(columns));

const fromEntries = (entries: ReadonlyArray<readonly [string, Column.Column]>): DataFrame => {
  const length = Option.match(Array.head(entries), {
    onNone: () => 0,
    onSome: ([, current]) => current.length,
  });
  const uneven = Array.findFirst(entries, ([, current]) => current.length !== length);
  if (Option.isSome(uneven)) {
    throw panic(
      "make",
      `column ${uneven.value[0]} has ${uneven.value[1].length} rows, not ${length}`,
    );
  }
  const names = Array.map(entries, ([name]) => name);
  if (Array.dedupe(names).length !== names.length)
    throw panic("make", "column names must be distinct");
  return { names, columns: Record.fromEntries(entries), length };
};

/**
 * The column named `name`.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1, 2]) })
 * console.log(DataFrame.column(df, "x").length)
 * // → 2
 * ```
 *
 * @category getters
 * @since 0.6.0
 */
export const column = (self: DataFrame, name: string): Column.Column =>
  Option.getOrThrowWith(Record.get(self.columns, name), () =>
    panic("column", `no column ${name}; the columns are ${self.names.join(", ")}`),
  );

/**
 * The columns named, in that order.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1]), y: Column.fromIterable(DType.f64, [2]) })
 * console.log(DataFrame.select(df, ["y"]).names)
 * // → [ 'y' ]
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const select = (self: DataFrame, names: ReadonlyArray<string>): DataFrame =>
  fromEntries(Array.map(names, (name) => [name, column(self, name)] as const));

/**
 * `self` with `column` added as `name`, or in place of the column of that
 * name.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1]) })
 * console.log(DataFrame.withColumn(df, "y", Column.fromIterable(DType.bool, [true])).names)
 * // → [ 'x', 'y' ]
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const withColumn = (self: DataFrame, name: string, added: Column.Column): DataFrame =>
  fromEntries(
    Record.has(self.columns, name)
      ? Array.map(self.names, (text) => [text, text === name ? added : column(self, text)] as const)
      : Array.append(entriesOf(self), [name, added] as const),
  );

const entriesOf = (self: DataFrame): Array<readonly [string, Column.Column]> =>
  Array.map(self.names, (name) => [name, column(self, name)] as const);

/**
 * The rows at `indices`, in that order; an index of `-1` gives a row of nulls.
 *
 * @example
 * ```ts
 * import { Array } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1, 2, 3]) })
 * console.log(Array.getSomes(Column.toArray(DataFrame.column(DataFrame.take(df, Int32Array.of(2, 0)), "x"))))
 * // → [ 3, 1 ]
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const take = (self: DataFrame, indices: Int32Array): DataFrame =>
  Array.match(self.names, {
    onEmpty: () => ({ ...self, length: indices.length }),
    onNonEmpty: () =>
      fromEntries(
        Array.map(
          entriesOf(self),
          ([name, current]) => [name, Column.take(current, indices)] as const,
        ),
      ),
  });

/**
 * The rows where `mask`, a `bool` column or the name of one, is true; a null
 * drops the row.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1, 2, 3]) })
 * const big = DataFrame.filter(df, Column.fromIterable(DType.bool, [false, true, true]))
 * console.log(big.length)
 * // → 2
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const filter = (self: DataFrame, mask: Column.Column | string): DataFrame => {
  const currentMask = Predicate.isString(mask) ? column(self, mask) : mask;
  if (
    !Predicate.isTagged(currentMask, "Numeric") ||
    currentMask.dtype.name !== "bool" ||
    currentMask.length !== self.length
  ) {
    throw panic("filter", `the mask must be a bool column of ${self.length} rows`);
  }
  const { bits, all } = Bitmap.read(currentMask.validity);
  return take(self, Kernels.maskIndices(currentMask.values, bits, all, self.length));
};

/**
 * A sort key: a column, descending or not, and where its nulls go (last by
 * default, as in pandas).
 *
 * @category models
 * @since 0.6.0
 */
export interface SortKey {
  readonly column: string;
  readonly descending?: boolean;
  readonly nulls?: "first" | "last";
}

const comparator = Grouping.comparator;
const order = Kernels.order;
const codesOf = Grouping.codesOf;

const toKey = (key: string | SortKey): SortKey => (Predicate.isString(key) ? { column: key } : key);

/**
 * The rows sorted by the keys in `by`, the first deciding most, stably: categories in category order, NaN after
 * every other number.
 *
 * @example
 * ```ts
 * import { Array } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [2, 3, 1]) })
 * const sorted = DataFrame.sortBy(df, [{ column: "x", descending: true }])
 * console.log(Array.getSomes(Column.toArray(DataFrame.column(sorted, "x"))))
 * // → [ 3, 2, 1 ]
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const sortBy = (self: DataFrame, by: ReadonlyArray<string | SortKey>): DataFrame => {
  const keys = Array.map(by, toKey);
  const compares = Array.map(keys, (key) =>
    comparator(column(self, key.column), key.descending ?? false, key.nulls === "first"),
  );
  return take(self, order(compares, Kernels.iota(self.length)));
};

/**
 * An aggregation: `count` (non-null values), `size` (rows), `sum`, `mean`,
 * `min`, `max`, `first` and `last` (the first and last non-null value),
 * `var` and `std` (with one degree of freedom, as pandas). Nulls are
 * skipped; `sum` of none is 0, and the rest of none are null.
 *
 * @category models
 * @since 0.6.0
 */
export interface Aggregation {
  readonly op: "count" | "size" | "sum" | "mean" | "min" | "max" | "first" | "last" | "var" | "std";
  readonly column: Option.Option<string>;
}

const aggregation =
  (op: Exclude<Aggregation["op"], "size">) =>
  (name: string): Aggregation => ({ op, column: Option.some(name) });

/**
 * Non-null values per group.
 *
 * @example
 * ```ts
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 *
 * console.log(DataFrame.count("votes").op)
 * // → count
 * ```
 *
 * @category aggregations
 * @since 0.6.0
 */
export const count: (name: string) => Aggregation = aggregation("count");

/**
 * Rows per group, nulls included.
 *
 * @example
 * ```ts
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 *
 * console.log(DataFrame.size().op)
 * // → size
 * ```
 *
 * @category aggregations
 * @since 0.6.0
 */
export const size = (): Aggregation => ({ op: "size", column: Option.none() });

/**
 * The sum per group, as `f64`; 0 where a group has no values.
 *
 * @example
 * ```ts
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 *
 * console.log(DataFrame.sum("votes").op)
 * // → sum
 * ```
 *
 * @category aggregations
 * @since 0.6.0
 */
export const sum: (name: string) => Aggregation = aggregation("sum");

/**
 * The mean per group, as `f64`.
 *
 * @example
 * ```ts
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 *
 * console.log(DataFrame.mean("age").op)
 * // → mean
 * ```
 *
 * @category aggregations
 * @since 0.6.0
 */
export const mean: (name: string) => Aggregation = aggregation("mean");

/**
 * The least value per group, in the column's type.
 *
 * @example
 * ```ts
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 *
 * console.log(DataFrame.min("age").op)
 * // → min
 * ```
 *
 * @category aggregations
 * @since 0.6.0
 */
export const min: (name: string) => Aggregation = aggregation("min");

/**
 * The greatest value per group, in the column's type.
 *
 * @example
 * ```ts
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 *
 * console.log(DataFrame.max("age").op)
 * // → max
 * ```
 *
 * @category aggregations
 * @since 0.6.0
 */
export const max: (name: string) => Aggregation = aggregation("max");

/**
 * The first non-null value per group, in the column's type (categories too).
 *
 * @example
 * ```ts
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 *
 * console.log(DataFrame.first("party").op)
 * // → first
 * ```
 *
 * @category aggregations
 * @since 0.6.0
 */
export const first: (name: string) => Aggregation = aggregation("first");

/**
 * The last non-null value per group, in the column's type (categories too).
 *
 * @example
 * ```ts
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 *
 * console.log(DataFrame.last("party").op)
 * // → last
 * ```
 *
 * @category aggregations
 * @since 0.6.0
 */
export const last: (name: string) => Aggregation = aggregation("last");

/**
 * The sample variance per group (one degree of freedom), as `f64`.
 *
 * @example
 * ```ts
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 *
 * console.log(DataFrame.variance("age").op)
 * // → var
 * ```
 *
 * @category aggregations
 * @since 0.6.0
 */
export const variance: (name: string) => Aggregation = aggregation("var");

/**
 * The sample standard deviation per group (one degree of freedom), as `f64`.
 *
 * @example
 * ```ts
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 *
 * console.log(DataFrame.std("age").op)
 * // → std
 * ```
 *
 * @category aggregations
 * @since 0.6.0
 */
export const std: (name: string) => Aggregation = aggregation("std");

type Groups = Grouping.Groups;

const grouping = (self: DataFrame, keys: ReadonlyArray<string>, dropNulls: boolean): Groups =>
  Grouping.groups(
    Array.map(keys, (key) => column(self, key)),
    self.length,
    dropNulls,
  );

const floats = (
  total: number,
  value: (g: number) => number,
  valid: (g: number) => boolean,
): Column.Numeric<"f64"> => {
  const values = new Float64Array(total);
  const validity = Bitmap.make(total);
  Kernels.iota(total).forEach((group) => {
    if (valid(group)) {
      values[group] = value(group);
      Bitmap.set(validity, group);
    }
  });
  return Column.fromArray(DType.f64, values, { validity });
};

const momentsOf = (
  source: Column.Column,
  groups: Int32Array,
  total: number,
  spread: boolean,
): Kernels.Moments => {
  const { bits, all } = Bitmap.read(source.validity);
  const values = Predicate.isTagged(source, "Categorical") ? source.codes : source.values;
  return Kernels.moments(values, bits, all, groups, total, spread);
};

const aggregate = (
  self: DataFrame,
  { groups, count: total }: Groups,
  name: string,
  spec: Aggregation,
  moments: Readonly<Record<string, Kernels.Moments>>,
): Column.Column => {
  if (spec.op === "size") return Column.fromArray(DType.u32, Kernels.sizes(groups, total));
  const from = Option.getOrThrowWith(spec.column, () =>
    panic("groupBy", `${name}: ${spec.op} needs a column`),
  );
  const source = column(self, from);
  const orElse = Option.getOrElse(Record.get(moments, from), () =>
    momentsOf(source, groups, total, false),
  );
  if (spec.op === "count") return Column.fromArray(DType.u32, orElse.count);
  if (spec.op === "first") return Column.take(source, orElse.first);
  if (spec.op === "last") return Column.take(source, orElse.last);
  if (Predicate.isTagged(source, "Categorical")) {
    throw panic("groupBy", `${name}: ${spec.op} needs a numeric column`);
  }
  return numeric(spec.op, source, groups, orElse);
};

const numeric = (
  op: "sum" | "mean" | "min" | "max" | "var" | "std",
  source: Column.Numeric,
  groups: Int32Array,
  moments: Kernels.Moments,
): Column.Column => {
  const countLength = moments.count.length;
  const spread = (group: number) => (moments.m2[group] ?? 0) / ((moments.count[group] ?? 0) - 1);
  const several = (group: number) => (moments.count[group] ?? 0) > 1;
  return Match.value(op).pipe(
    Match.when("sum", () =>
      floats(
        countLength,
        (group) => moments.sum[group] ?? 0,
        () => true,
      ),
    ),
    Match.when("mean", () =>
      floats(
        countLength,
        (group) => moments.mean[group] ?? 0,
        (group) => (moments.count[group] ?? 0) > 0,
      ),
    ),
    Match.when("var", () => floats(countLength, spread, several)),
    Match.when("std", () => floats(countLength, (group) => Math.sqrt(spread(group)), several)),
    Match.when("min", () =>
      Column.take(source, extremeRows(source, groups, countLength, moments.min)),
    ),
    Match.when("max", () =>
      Column.take(source, extremeRows(source, groups, countLength, moments.max)),
    ),
    Match.exhaustive,
  );
};

/** A row holding each group's extreme, so `min` and `max` keep the column's type. */
const extremeRows = (
  source: Column.Numeric,
  groups: Int32Array,
  total: number,
  extreme: Float64Array,
): Int32Array => {
  const rows = new Int32Array(total).fill(-1);
  const { bits, all } = Bitmap.read(source.validity);
  groups.forEach((group, index) => {
    if (
      group >= 0 &&
      rows[group] < 0 &&
      (all || Bitmap.get(bits, index)) &&
      source.values[index] === extreme[group]
    ) {
      rows[group] = index;
    }
  });
  return rows;
};

/**
 * Splits the rows by the values of `keys`, applies each aggregation to every
 * group, and combines the results into a frame of the keys and one column per
 * aggregation, in key order (nulls last), as pandas' `groupby(sort=True)`.
 * Rows with a null key are dropped unless `nullKeys` is `"keep"`. With no
 * keys, the whole frame is one group.
 *
 * @example
 * ```ts
 * import { Array } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({
 *   party: Column.categorical(["LIB", "ALP", "LIB"]),
 *   votes: Column.fromIterable(DType.u32, [10, 20, 30]),
 * })
 * const out = DataFrame.groupBy(df, ["party"], { votes: DataFrame.sum("votes"), booths: DataFrame.size() })
 * console.log(Array.getSomes(Column.toArray(DataFrame.column(out, "votes"))))
 * // → [ 20, 40 ]
 * ```
 *
 * @category grouping
 * @since 0.6.0
 */
export const groupBy = (
  self: DataFrame,
  keys: ReadonlyArray<string>,
  aggregations: Readonly<Record<string, Aggregation>>,
  options?: { readonly nullKeys?: "drop" | "keep" },
): DataFrame => {
  const groups = grouping(self, keys, options?.nullKeys !== "keep");
  const specs = Record.values(aggregations);
  const spread = Array.some(specs, (spec) => spec.op === "var" || spec.op === "std");
  // Each column's statistics once, however many aggregations read them.
  const moments = Record.fromEntries(
    Array.map(
      Array.dedupe(Array.getSomes(Array.map(specs, (spec) => spec.column))),
      (name) => [name, momentsOf(column(self, name), groups.groups, groups.count, spread)] as const,
    ),
  );
  return fromEntries(
    Array.appendAll(
      Array.map(keys, (key) => [key, Column.take(column(self, key), groups.firstRows)] as const),
      Array.map(
        Record.toEntries(aggregations),
        ([name, spec]) => [name, aggregate(self, groups, name, spec, moments)] as const,
      ),
    ),
  );
};

/**
 * Joins `right` to `self` on the columns named in `on`, which must have one
 * type on both sides, by hashing. `inner` keeps matches; `left` also keeps
 * `self`'s unmatched rows; `full` also keeps `right`'s, after them, with the
 * keys coalesced. Rows come in `self`'s order, each row's matches in
 * `right`'s, as Polars' `maintain_order="left_right"`, and a null key
 * matches nothing. A clashing column of `right` takes `suffix` (`_right`).
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const votes = DataFrame.make({ seat: Column.categorical(["A", "B"]), votes: Column.fromIterable(DType.u32, [5, 7]) })
 * const seats = DataFrame.make({ seat: Column.categorical(["B"]), state: Column.categorical(["VIC"]) })
 * console.log(DataFrame.join(votes, seats, { on: ["seat"], how: "left" }).names)
 * // → [ 'seat', 'votes', 'state' ]
 * ```
 *
 * @category combining
 * @since 0.6.0
 */
export const join = (
  self: DataFrame,
  right: DataFrame,
  options: {
    readonly on: ReadonlyArray<string>;
    readonly how?: "inner" | "left" | "full";
    readonly suffix?: string;
  },
): DataFrame => {
  const how = options.how ?? "inner";
  const suffix = options.suffix ?? "_right";
  const keys = Array.map(options.on, (key) => {
    const columnResult = column(self, key);
    const second = column(right, key);
    if (
      columnResult._tag !== second._tag ||
      (Predicate.isTagged(columnResult, "Numeric") &&
        Predicate.isTagged(second, "Numeric") &&
        columnResult.dtype.name !== second.dtype.name)
    ) {
      throw panic("join", `key ${key} has a different type on each side`);
    }
    return [key, Column.concat(columnResult, second)] as const;
  });
  const { groups, count: total } = Kernels.combine(
    Array.map(keys, ([, current]) => codesOf(current)),
    self.length + right.length,
    true,
  );
  const pairs = Kernels.joinPairs(
    groups.subarray(0, self.length),
    groups.subarray(self.length),
    total,
    how,
  );
  const keyRows = pairs.left.map((leftEntry, index) =>
    leftEntry >= 0 ? leftEntry : self.length + pairs.right[index],
  );
  const rest = (frame: DataFrame) =>
    Array.filter(frame.names, (name) => !options.on.includes(name));
  return fromEntries([
    ...Array.map(keys, ([key, current]) => [key, Column.take(current, keyRows)] as const),
    ...Array.map(
      rest(self),
      (name) => [name, Column.take(column(self, name), pairs.left)] as const,
    ),
    ...Array.map(
      rest(right),
      (name) =>
        [
          Record.has(self.columns, name) ? `${name}${suffix}` : name,
          Column.take(column(right, name), pairs.right),
        ] as const,
    ),
  ]);
};

const label = (option: Option.Option<Column.Value>): string =>
  Option.getOrElse(Option.map(option, String), () => "");

const levels = (current: Column.Column): Column.Column => {
  if (Predicate.isTagged(current, "Categorical")) {
    return Column.fromCodes(current.categories, Kernels.iota(current.categories.length));
  }
  const { codes, cardinality } = codesOf(current);
  const firstRows = new Int32Array(cardinality).fill(-1);
  codes.forEach((code, index) => {
    if (code >= 0 && firstRows[code] < 0) firstRows[code] = index;
  });
  return Column.take(current, order([comparator(current, false, false)], firstRows));
};

/**
 * Every combination of the columns' levels, the first column varying
 * slowest: all of a categorical column's categories, observed or not, and a
 * numeric column's distinct values in order. The cells of a
 * post-stratification table.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 *
 * const cells = DataFrame.crossing({
 *   age: Column.categorical([], { categories: ["18-34", "35-64", "65+"] }),
 *   sex: Column.categorical(["F", "M"]),
 * })
 * console.log(cells.length)
 * // → 6
 * ```
 *
 * @category combining
 * @since 0.6.0
 */
export const crossing = (columns: Readonly<Record<string, Column.Column>>): DataFrame => {
  const each = Array.map(
    Record.toEntries(columns),
    ([name, current]) => [name, levels(current)] as const,
  );
  const span = (from: number) =>
    Array.reduce(Array.drop(each, from), 1, (result, [, left]) => result * left.length);
  const total = span(0);
  return fromEntries(
    Array.map(each, ([name, left], index) => {
      const stride = span(index + 1);
      const indices = Kernels.iota(total).map((row) => Math.floor(row / stride) % left.length);
      return [name, Column.take(left, indices)] as const;
    }),
  );
};

/**
 * A wide table: one row per combination of `index`, one column per value of
 * `columns` (named by it), holding `aggregate` (`first` by default) of
 * `values`; null where a combination has no rows. As pandas' `pivot_table`.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const long = DataFrame.make({
 *   seat: Column.categorical(["A", "A", "B"]),
 *   party: Column.categorical(["ALP", "LIB", "ALP"]),
 *   votes: Column.fromIterable(DType.u32, [5, 7, 9]),
 * })
 * const wide = DataFrame.pivot(long, { index: ["seat"], columns: "party", values: "votes" })
 * console.log(wide.names)
 * // → [ 'seat', 'ALP', 'LIB' ]
 * ```
 *
 * @category reshaping
 * @since 0.6.0
 */
export const pivot = (
  self: DataFrame,
  options: {
    readonly index: ReadonlyArray<string>;
    readonly columns: string;
    readonly values: string;
    readonly aggregate?: Aggregation["op"];
  },
): DataFrame => {
  const spec: Aggregation = {
    op: options.aggregate ?? "first",
    column: Option.some(options.values),
  };
  const long = groupBy(self, [...options.index, options.columns], { value: spec });
  const rows = grouping(long, options.index, true);
  const across = column(long, options.columns);
  const names = Array.map(Column.toArray(levels(across)), label);
  const position = Record.fromEntries(Array.map(names, (name, index) => [name, index] as const));
  const cells = Array.map(names, () => new Int32Array(rows.count).fill(-1));
  Column.toArray(across).forEach((option, index) => {
    const orElse = Option.getOrElse(Record.get(position, label(option)), () => 0);
    cells[orElse][rows.groups[index]] = index;
  });
  const value = column(long, "value");
  return fromEntries([
    ...Array.map(
      options.index,
      (key) => [key, Column.take(column(long, key), rows.firstRows)] as const,
    ),
    ...Array.map(names, (name, index) => [name, Column.take(value, cells[index])] as const),
  ]);
};

/**
 * Every row.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.i32, [4]) })
 * console.log(DataFrame.toRows(df))
 * // → [ { x: { _id: 'Option', _tag: 'Some', value: 4 } } ]
 * ```
 *
 * @category getters
 * @since 0.6.0
 */
export const toRows = (self: DataFrame): Array<Row> => {
  const columns = Array.map(
    entriesOf(self),
    ([name, current]) => [name, Column.toArray(current)] as const,
  );
  return Array.map(Array.fromIterable(Kernels.iota(self.length)), (index) =>
    Record.fromEntries(Array.map(columns, ([name, values]) => [name, values[index]] as const)),
  );
};

/**
 * The `Schema` of a row: a struct of each column's `Column.schema`.
 *
 * @example
 * ```ts
 * import { Option, Schema } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 *
 * const df = DataFrame.make({ party: Column.categorical(["ALP"]) })
 * console.log(Schema.is(DataFrame.rowSchema(df))({ party: Option.some("ALP") }))
 * // → true
 * ```
 *
 * @category schemas
 * @since 0.6.0
 */
export const rowSchema = (
  self: DataFrame,
): Schema.Struct<Record<string, Schema.Option<Schema.Top>>> =>
  Schema.Struct(
    Record.fromEntries(
      Array.map(entriesOf(self), ([name, current]) => [name, Column.schema(current)] as const),
    ),
  );

/**
 * A frame from rows, each column of the given `DType` or `"categorical"`; a
 * missing or `None` element is null.
 *
 * @example
 * ```ts
 * import { Option } from "effect"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.fromRows({ seat: "categorical", votes: DType.u32 }, [
 *   { seat: Option.some("A"), votes: Option.some(5) },
 *   { seat: Option.some("B"), votes: Option.none() },
 * ])
 * console.log(df.length)
 * // → 2
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const fromRows = (
  types: Readonly<Record<string, DType.DType | "categorical">>,
  rows: Iterable<Row>,
): DataFrame => {
  const all = Array.fromIterable(rows);
  return make(
    Record.map(types, (type, name) => {
      const values = Array.map(all, (row) => Option.flatten(Record.get(row, name)));
      if (type === "categorical") {
        return Column.categorical(
          Array.map(values, (value) => Option.filter(value, Predicate.isString)),
        );
      }
      return Column.fromOptions(
        type,
        Array.map(values, (value) =>
          Option.filter(value, (item): item is number | boolean => !Predicate.isString(item)),
        ),
      );
    }),
  );
};
