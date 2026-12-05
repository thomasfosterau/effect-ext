/**
 * The columns of a `DataFrame`: numbers or booleans over a typed array of a
 * `DType`, or categories dictionary-encoded as `Int32Array` codes, each with
 * an optional validity bitmap in Apache Arrow's layout. Columns are
 * immutable values: operations return new ones.
 *
 * **Experimental**: a prototype, whose API will change once it has been used.
 *
 * @example
 * ```ts
 * import { Option } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const turnout = Column.fromOptions(DType.f64, [Option.some(0.91), Option.none(), Option.some(0.88)])
 * const state = Column.categorical(["VIC", "NSW", "VIC"])
 * console.log(Column.nullCount(turnout), state.categories, Column.toArray(state))
 * // → 1 [ 'NSW', 'VIC' ] [ { _id: 'Option', _tag: 'Some', value: 'VIC' }, … ]
 * ```
 *
 * @since 0.6.0
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type * as DType from "./DType.ts";
import * as Bitmap from "./internal/dataframe/bitmap.ts";
import * as Internal from "./internal/dataframe/column.ts";
import * as Kernels from "./internal/dataframe/kernels.ts";
import { InvalidArgumentError } from "./Panic.ts";

/**
 * Numbers or booleans of one `DType`. Where `validity` is `Some`, a clear bit
 * marks a null, and the value under it is unspecified.
 *
 * @category models
 * @since 0.6.0
 */
export interface Numeric<N extends DType.Name = DType.Name> {
  readonly _tag: "Numeric";
  readonly dtype: DType.DType<N>;
  readonly values: DType.ArrayOf<N>;
  readonly validity: Option.Option<Uint8Array>;
  readonly length: number;
}

/**
 * Strings from a fixed list of `categories`, stored as indices into it.
 * Category order is the column's sort order.
 *
 * @category models
 * @since 0.6.0
 */
export interface Categorical {
  readonly _tag: "Categorical";
  readonly categories: ReadonlyArray<string>;
  readonly codes: Int32Array;
  readonly validity: Option.Option<Uint8Array>;
  readonly length: number;
}

/**
 * A column.
 *
 * @category models
 * @since 0.6.0
 */
export type Column = Numeric | Categorical;

/**
 * One element of a column: a number, a boolean (`bool` columns) or a
 * category.
 *
 * @category models
 * @since 0.6.0
 */
export type Value = number | boolean | string;

const panic = (operation: string, reason: string) =>
  new InvalidArgumentError({ operation: `Column.${operation}`, reason });

/**
 * A column over `values`, every element valid unless a `validity` bitmap
 * (Arrow's layout: bit `i % 8` of byte `i >> 3` set where element `i` is
 * valid) says otherwise. The column takes the array and bitmap as they are,
 * without copying them.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const votes = Column.fromArray(DType.u32, Uint32Array.of(120, 95, 0), { validity: Uint8Array.of(0b011) })
 * console.log(Column.nullCount(votes))
 * // → 1
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const fromArray = <N extends DType.Name>(
  dtype: DType.DType<N>,
  values: DType.ArrayOf<N>,
  options?: { readonly validity?: Uint8Array },
): Numeric<N> => {
  const length = values.length;
  const validity = Option.fromUndefinedOr(options?.validity);
  if (Option.isSome(validity) && validity.value.length < Bitmap.bytes(length)) {
    throw panic(
      "fromArray",
      `a validity bitmap for ${length} elements needs ${Bitmap.bytes(length)} bytes`,
    );
  }
  return {
    _tag: "Numeric",
    dtype,
    values,
    validity: Option.flatMap(validity, (bits) => Bitmap.normalise(bits, length)),
    length,
  };
};

/**
 * A column of `dtype` holding `values`, none null.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * console.log(Column.fromIterable(DType.bool, [true, false]).values)
 * // → Uint8Array(2) [ 1, 0 ]
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const fromIterable = <N extends DType.Name>(
  dtype: DType.DType<N>,
  values: Iterable<DType.Value<N>>,
): Numeric<N> => fromOptions(dtype, Arr.map(Arr.fromIterable(values), Option.some));

/**
 * A column of `dtype` holding `values`, `None` being a null.
 *
 * @example
 * ```ts
 * import { Option } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const age = Column.fromOptions(DType.i32, [Option.some(34), Option.none()])
 * console.log(Column.get(age, 1))
 * // → { _id: 'Option', _tag: 'None' }
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const fromOptions = <N extends DType.Name>(
  dtype: DType.DType<N>,
  values: Iterable<Option.Option<DType.Value<N>>>,
): Numeric<N> => {
  const options = Arr.fromIterable(values);
  const out = Internal.allocate(dtype, options.length);
  const validity = Bitmap.make(options.length);
  options.forEach((value, i) => {
    if (Option.isSome(value)) {
      out[i] = P.isBoolean(value.value) ? Number(value.value) : value.value;
      Bitmap.set(validity, i);
    }
  });
  return fromArray(dtype, out, { validity });
};

/**
 * A categorical column. The categories default to the distinct values in
 * code-point order; a value outside given `categories` is a null, as in
 * pandas.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 *
 * const party = Column.categorical(["ALP", "LIB", "GRN", "ALP"], { categories: ["ALP", "LIB"] })
 * console.log(party.codes, Column.nullCount(party))
 * // → Int32Array(4) [ 0, 1, 0, 0 ] 1
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const categorical = (
  values: Iterable<string | Option.Option<string>>,
  options?: { readonly categories?: ReadonlyArray<string> },
): Categorical => {
  const given = Arr.map(Arr.fromIterable(values), (v) => (P.isString(v) ? Option.some(v) : v));
  const categories = Option.getOrElse(Option.fromUndefinedOr(options?.categories), () =>
    Arr.sort(Arr.dedupe(Arr.getSomes(given)), Str.Order),
  );
  const index = R.fromEntries(Arr.map(categories, (c, i) => [c, i] as const));
  if (Arr.dedupe(categories).length !== categories.length) {
    throw panic("categorical", "categories must be distinct");
  }
  const codes = new Int32Array(given.length);
  const validity = Bitmap.make(given.length);
  given.forEach((value, i) => {
    const code = Option.flatMap(value, (v) => R.get(index, v));
    if (Option.isSome(code)) {
      codes[i] = code.value;
      Bitmap.set(validity, i);
    }
  });
  return fromCodes(categories, codes, { validity });
};

/**
 * A categorical column over existing codes into `categories`.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 *
 * const sex = Column.fromCodes(["F", "M"], Int32Array.of(1, 0, 0))
 * console.log(Column.toArray(sex).map((v) => v._tag === "Some" && v.value))
 * // → [ 'M', 'F', 'F' ]
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const fromCodes = (
  categories: ReadonlyArray<string>,
  codes: Int32Array,
  options?: { readonly validity?: Uint8Array },
): Categorical => {
  const length = codes.length;
  const validity = Option.flatMap(Option.fromUndefinedOr(options?.validity), (bits) =>
    Bitmap.normalise(bits, length),
  );
  const { bits, all } = Bitmap.read(validity);
  const bad = Arr.findFirstIndex(
    Arr.fromIterable(codes),
    (code, i) => (all || Bitmap.get(bits, i)) && (code < 0 || code >= categories.length),
  );
  if (Option.isSome(bad)) {
    throw panic("fromCodes", `code ${codes[bad.value]} at ${bad.value} has no category`);
  }
  return { _tag: "Categorical", categories, codes, validity, length };
};

/**
 * Whether element `i` is null.
 *
 * @example
 * ```ts
 * import { Option } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * console.log(Column.isNull(Column.fromOptions(DType.f64, [Option.none()]), 0))
 * // → true
 * ```
 *
 * @category getters
 * @since 0.6.0
 */
export const isNull = (self: Column, i: number): boolean =>
  Option.exists(self.validity, (bits) => !Bitmap.get(bits, i));

/**
 * How many elements are null.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * console.log(Column.nullCount(Column.fromIterable(DType.f64, [1, 2])))
 * // → 0
 * ```
 *
 * @category getters
 * @since 0.6.0
 */
export const nullCount = (self: Column): number =>
  Option.match(self.validity, {
    onNone: () => 0,
    onSome: (bits) => Bitmap.countNulls(bits, self.length),
  });

/**
 * Element `i`, or `None` where it is null.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * console.log(Column.get(Column.fromIterable(DType.bool, [true]), 0))
 * // → { _id: 'Option', _tag: 'Some', value: true }
 * ```
 *
 * @category getters
 * @since 0.6.0
 */
export const get = (self: Column, i: number): Option.Option<Value> => {
  if (!Number.isInteger(i) || i < 0 || i >= self.length) {
    throw panic("get", `index ${i} is outside 0 to ${self.length - 1}`);
  }
  if (isNull(self, i)) return Option.none();
  if (P.isTagged(self, "Categorical")) return Option.some(self.categories[self.codes[i]]);
  const value = self.values[i];
  return Option.some(self.dtype.name === "bool" ? value !== 0 : value);
};

/**
 * Every element, `None` where null.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * console.log(Column.toArray(Column.fromIterable(DType.i32, [7])))
 * // → [ { _id: 'Option', _tag: 'Some', value: 7 } ]
 * ```
 *
 * @category getters
 * @since 0.6.0
 */
export const toArray = (self: Column): Array<Option.Option<Value>> =>
  Arr.map(Arr.fromIterable(Kernels.iota(self.length)), (i) => get(self, i));

/**
 * The elements at `indices`, in that order; an index of `-1` gives a null.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const xs = Column.take(Column.fromIterable(DType.f64, [10, 20, 30]), Int32Array.of(2, -1, 0))
 * console.log(xs.values, Column.nullCount(xs))
 * // → Float64Array(3) [ 30, 0, 10 ] 1
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const take = <C extends Column>(self: C, indices: Int32Array): C => {
  const bad = Arr.findFirst(Arr.fromIterable(indices), (j) => j < -1 || j >= self.length);
  if (Option.isSome(bad)) {
    throw panic("take", `index ${bad.value} is outside -1 to ${self.length - 1}`);
  }
  return Internal.take(self, indices);
};

/**
 * `self`'s elements, then `that`'s. Both must be numeric of one `DType`, or
 * both categorical; categories are `self`'s, then those only `that` has.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 *
 * const both = Column.concat(Column.categorical(["b", "a"]), Column.categorical(["c", "a"]))
 * console.log(both.categories)
 * // → [ 'a', 'b', 'c' ]
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const concat = <C extends Column>(self: C, that: Column): C => {
  if (P.isTagged(self, "Categorical")) {
    if (!P.isTagged(that, "Categorical")) {
      throw panic("concat", "a categorical column needs a categorical one");
    }
    const categories = Arr.appendAll(
      self.categories,
      Arr.filter(that.categories, (c) => !self.categories.includes(c)),
    );
    const index = R.fromEntries(Arr.map(categories, (c, i) => [c, i] as const));
    const remap = Int32Array.from(that.categories, (c) =>
      Option.getOrElse(R.get(index, c), () => 0),
    );
    return Internal.concat({ ...self, categories }, that, remap);
  }
  if (!P.isTagged(that, "Numeric") || that.dtype.name !== self.dtype.name) {
    throw panic("concat", `a ${self.dtype.name} column needs another`);
  }
  return Internal.concat(self, that, new Int32Array(0));
};

/**
 * The `Schema` of one element: an `Option` of a finite number, an integer, a
 * boolean, or one of the categories.
 *
 * @example
 * ```ts
 * import { Option, Schema } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 *
 * const party = Column.schema(Column.categorical(["ALP", "LIB"]))
 * console.log(Schema.is(party)(Option.some("GRN")))
 * // → false
 * ```
 *
 * @category schemas
 * @since 0.6.0
 */
export const schema = (self: Column): Schema.Option<Schema.Top> => Schema.Option(valueSchema(self));

const valueSchema = (self: Column): Schema.Top => {
  if (P.isTagged(self, "Categorical")) {
    return Arr.isReadonlyArrayNonEmpty(self.categories)
      ? Schema.Literals(self.categories)
      : Schema.Never;
  }
  if (self.dtype.name === "bool") return Schema.Boolean;
  return self.dtype.kind === "float" ? Schema.Number : Schema.Int;
};
