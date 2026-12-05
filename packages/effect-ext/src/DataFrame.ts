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
import * as Arr from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Column from "./Column.ts";
import * as DType from "./DType.ts";
import * as Bitmap from "./internal/dataframe/bitmap.ts";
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
  fromEntries(R.toEntries(columns));

const fromEntries = (entries: ReadonlyArray<readonly [string, Column.Column]>): DataFrame => {
  const length = Option.match(Arr.head(entries), { onNone: () => 0, onSome: ([, c]) => c.length });
  const uneven = Arr.findFirst(entries, ([, c]) => c.length !== length);
  if (Option.isSome(uneven)) {
    throw panic(
      "make",
      `column ${uneven.value[0]} has ${uneven.value[1].length} rows, not ${length}`,
    );
  }
  const names = Arr.map(entries, ([name]) => name);
  if (Arr.dedupe(names).length !== names.length)
    throw panic("make", "column names must be distinct");
  return { names, columns: R.fromEntries(entries), length };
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
  Option.getOrThrowWith(R.get(self.columns, name), () =>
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
  fromEntries(Arr.map(names, (name) => [name, column(self, name)] as const));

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
    R.has(self.columns, name)
      ? Arr.map(self.names, (n) => [n, n === name ? added : column(self, n)] as const)
      : Arr.append(entriesOf(self), [name, added] as const),
  );

const entriesOf = (self: DataFrame): Array<readonly [string, Column.Column]> =>
  Arr.map(self.names, (name) => [name, column(self, name)] as const);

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
  Arr.match(self.names, {
    onEmpty: () => ({ ...self, length: indices.length }),
    onNonEmpty: () =>
      fromEntries(
        Arr.map(entriesOf(self), ([name, c]) => [name, Column.take(c, indices)] as const),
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
  const m = P.isString(mask) ? column(self, mask) : mask;
  if (!P.isTagged(m, "Numeric") || m.dtype.name !== "bool" || m.length !== self.length) {
    throw panic("filter", `the mask must be a bool column of ${self.length} rows`);
  }
  const { bits, all } = Bitmap.read(m.validity);
  return take(self, Kernels.maskIndices(m.values, bits, all, self.length));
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

type Compare = (i: number, j: number) => number;

const comparator = (c: Column.Column, descending: boolean, nullsFirst: boolean): Compare => {
  const sign = descending ? -1 : 1;
  const { bits, all } = Bitmap.read(c.validity);
  const values = P.isTagged(c, "Categorical") ? c.codes : c.values;
  return (i, j) => Kernels.compareAt(values, bits, all, sign, nullsFirst, i, j);
};

const order = Kernels.order;

const toKey = (key: string | SortKey): SortKey => (P.isString(key) ? { column: key } : key);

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
  const keys = Arr.map(by, toKey);
  const compares = Arr.map(keys, (key) =>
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

const codesOf = (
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

interface Groups {
  readonly groups: Int32Array;
  readonly count: number;
  /** The first row of each group, in key order. */
  readonly firstRows: Int32Array;
}

const grouping = (self: DataFrame, keys: ReadonlyArray<string>, dropNulls: boolean): Groups => {
  const columns = Arr.map(keys, (key) => column(self, key));
  const {
    groups,
    count: n,
    first: firstOf,
  } = Kernels.combine(Arr.map(columns, codesOf), self.length, dropNulls);
  const sorted = order(
    Arr.map(columns, (c) => comparator(c, false, false)),
    firstOf,
  );
  const rank = new Int32Array(n);
  sorted.forEach((row, k) => {
    rank[groups[row] ?? 0] = k;
  });
  return { groups: Kernels.relabel(groups, rank), count: n, firstRows: sorted };
};

const floats = (
  n: number,
  value: (g: number) => number,
  valid: (g: number) => boolean,
): Column.Numeric<"f64"> => {
  const values = new Float64Array(n);
  const validity = Bitmap.make(n);
  Kernels.iota(n).forEach((g) => {
    if (valid(g)) {
      values[g] = value(g);
      Bitmap.set(validity, g);
    }
  });
  return Column.fromArray(DType.f64, values, { validity });
};

const momentsOf = (
  source: Column.Column,
  groups: Int32Array,
  n: number,
  spread: boolean,
): Kernels.Moments => {
  const { bits, all } = Bitmap.read(source.validity);
  const values = P.isTagged(source, "Categorical") ? source.codes : source.values;
  return Kernels.moments(values, bits, all, groups, n, spread);
};

const aggregate = (
  self: DataFrame,
  { groups, count: n }: Groups,
  name: string,
  spec: Aggregation,
  moments: Readonly<Record<string, Kernels.Moments>>,
): Column.Column => {
  if (spec.op === "size") return Column.fromArray(DType.u32, Kernels.sizes(groups, n));
  const from = Option.getOrThrowWith(spec.column, () =>
    panic("groupBy", `${name}: ${spec.op} needs a column`),
  );
  const source = column(self, from);
  const m = Option.getOrElse(R.get(moments, from), () => momentsOf(source, groups, n, false));
  if (spec.op === "count") return Column.fromArray(DType.u32, m.count);
  if (spec.op === "first") return Column.take(source, m.first);
  if (spec.op === "last") return Column.take(source, m.last);
  if (P.isTagged(source, "Categorical")) {
    throw panic("groupBy", `${name}: ${spec.op} needs a numeric column`);
  }
  return numeric(spec.op, source, groups, m);
};

const numeric = (
  op: "sum" | "mean" | "min" | "max" | "var" | "std",
  source: Column.Numeric,
  groups: Int32Array,
  m: Kernels.Moments,
): Column.Column => {
  const n = m.count.length;
  const spread = (g: number) => (m.m2[g] ?? 0) / ((m.count[g] ?? 0) - 1);
  const several = (g: number) => (m.count[g] ?? 0) > 1;
  return Match.value(op).pipe(
    Match.when("sum", () =>
      floats(
        n,
        (g) => m.sum[g] ?? 0,
        () => true,
      ),
    ),
    Match.when("mean", () =>
      floats(
        n,
        (g) => m.mean[g] ?? 0,
        (g) => (m.count[g] ?? 0) > 0,
      ),
    ),
    Match.when("var", () => floats(n, spread, several)),
    Match.when("std", () => floats(n, (g) => Math.sqrt(spread(g)), several)),
    Match.when("min", () => Column.take(source, extremeRows(source, groups, n, m.min))),
    Match.when("max", () => Column.take(source, extremeRows(source, groups, n, m.max))),
    Match.exhaustive,
  );
};

/** A row holding each group's extreme, so `min` and `max` keep the column's type. */
const extremeRows = (
  source: Column.Numeric,
  groups: Int32Array,
  n: number,
  extreme: Float64Array,
): Int32Array => {
  const rows = new Int32Array(n).fill(-1);
  const { bits, all } = Bitmap.read(source.validity);
  groups.forEach((g, i) => {
    if (g >= 0 && rows[g] < 0 && (all || Bitmap.get(bits, i)) && source.values[i] === extreme[g]) {
      rows[g] = i;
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
  const g = grouping(self, keys, options?.nullKeys !== "keep");
  const specs = R.values(aggregations);
  const spread = Arr.some(specs, (spec) => spec.op === "var" || spec.op === "std");
  // Each column's statistics once, however many aggregations read them.
  const moments = R.fromEntries(
    Arr.map(
      Arr.dedupe(Arr.getSomes(Arr.map(specs, (spec) => spec.column))),
      (name) => [name, momentsOf(column(self, name), g.groups, g.count, spread)] as const,
    ),
  );
  return fromEntries(
    Arr.appendAll(
      Arr.map(keys, (key) => [key, Column.take(column(self, key), g.firstRows)] as const),
      Arr.map(
        R.toEntries(aggregations),
        ([name, spec]) => [name, aggregate(self, g, name, spec, moments)] as const,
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
  const keys = Arr.map(options.on, (key) => {
    const a = column(self, key);
    const b = column(right, key);
    if (
      a._tag !== b._tag ||
      (P.isTagged(a, "Numeric") && P.isTagged(b, "Numeric") && a.dtype.name !== b.dtype.name)
    ) {
      throw panic("join", `key ${key} has a different type on each side`);
    }
    return [key, Column.concat(a, b)] as const;
  });
  const { groups, count: n } = Kernels.combine(
    Arr.map(keys, ([, c]) => codesOf(c)),
    self.length + right.length,
    true,
  );
  const pairs = Kernels.joinPairs(
    groups.subarray(0, self.length),
    groups.subarray(self.length),
    n,
    how,
  );
  const keyRows = pairs.left.map((l, k) => (l >= 0 ? l : self.length + pairs.right[k]));
  const rest = (frame: DataFrame) => Arr.filter(frame.names, (name) => !options.on.includes(name));
  return fromEntries([
    ...Arr.map(keys, ([key, c]) => [key, Column.take(c, keyRows)] as const),
    ...Arr.map(rest(self), (name) => [name, Column.take(column(self, name), pairs.left)] as const),
    ...Arr.map(
      rest(right),
      (name) =>
        [
          R.has(self.columns, name) ? `${name}${suffix}` : name,
          Column.take(column(right, name), pairs.right),
        ] as const,
    ),
  ]);
};

const label = (v: Option.Option<Column.Value>): string =>
  Option.getOrElse(Option.map(v, String), () => "");

const levels = (c: Column.Column): Column.Column => {
  if (P.isTagged(c, "Categorical")) {
    return Column.fromCodes(c.categories, Kernels.iota(c.categories.length));
  }
  const { codes, cardinality } = codesOf(c);
  const firstRows = new Int32Array(cardinality).fill(-1);
  codes.forEach((code, i) => {
    if (code >= 0 && firstRows[code] < 0) firstRows[code] = i;
  });
  return Column.take(c, order([comparator(c, false, false)], firstRows));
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
  const each = Arr.map(R.toEntries(columns), ([name, c]) => [name, levels(c)] as const);
  const span = (from: number) => Arr.reduce(Arr.drop(each, from), 1, (n, [, l]) => n * l.length);
  const total = span(0);
  return fromEntries(
    Arr.map(each, ([name, l], k) => {
      const stride = span(k + 1);
      const indices = Kernels.iota(total).map((row) => Math.floor(row / stride) % l.length);
      return [name, Column.take(l, indices)] as const;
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
  const names = Arr.map(Column.toArray(levels(across)), label);
  const position = R.fromEntries(Arr.map(names, (name, k) => [name, k] as const));
  const cells = Arr.map(names, () => new Int32Array(rows.count).fill(-1));
  Column.toArray(across).forEach((v, i) => {
    const k = Option.getOrElse(R.get(position, label(v)), () => 0);
    cells[k][rows.groups[i]] = i;
  });
  const value = column(long, "value");
  return fromEntries([
    ...Arr.map(
      options.index,
      (key) => [key, Column.take(column(long, key), rows.firstRows)] as const,
    ),
    ...Arr.map(names, (name, k) => [name, Column.take(value, cells[k])] as const),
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
  const columns = Arr.map(entriesOf(self), ([name, c]) => [name, Column.toArray(c)] as const);
  return Arr.map(Arr.fromIterable(Kernels.iota(self.length)), (i) =>
    R.fromEntries(Arr.map(columns, ([name, values]) => [name, values[i]] as const)),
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
    R.fromEntries(Arr.map(entriesOf(self), ([name, c]) => [name, Column.schema(c)] as const)),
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
  const all = Arr.fromIterable(rows);
  return make(
    R.map(types, (type, name) => {
      const values = Arr.map(all, (row) => Option.flatten(R.get(row, name)));
      if (type === "categorical") {
        return Column.categorical(Arr.map(values, (v) => Option.filter(v, P.isString)));
      }
      return Column.fromOptions(
        type,
        Arr.map(values, (v) => Option.filter(v, (x): x is number | boolean => !P.isString(x))),
      );
    }),
  );
};
