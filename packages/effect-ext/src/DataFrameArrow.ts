/**
 * Apache Arrow IPC in and out of a `DataFrame`, the format pyarrow, Polars,
 * DuckDB and arrow-js share. `encode` writes the streaming format: a
 * schema, a dictionary per categorical column, and one record batch.
 * `decode` reads the streaming or the file format, any number of batches,
 * with these column types: 8- to 32-bit integers, `float` and `double`,
 * `bool`, strings (as a categorical) and dictionary-encoded strings. A
 * 64-bit integer column reads as `f64` when every value is exact in one.
 *
 * **Experimental**: a prototype, whose API will change once it has been used.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameArrow from "@thomasfosterau/effect-ext/DataFrameArrow"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({
 *   party: Column.categorical(["ALP", "LIB"]),
 *   votes: Column.fromIterable(DType.u32, [120, 95]),
 * })
 * const bytes = DataFrameArrow.encode(df)
 * const back = Effect.runSync(DataFrameArrow.decode(bytes))
 * console.log(back.names, back.length)
 * // → [ 'party', 'votes' ] 2
 * ```
 *
 * @since 0.6.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Column from "./Column.ts";
import * as DataFrame from "./DataFrame.ts";
import * as DType from "./DType.ts";
import * as Arrow from "./internal/dataframe/arrow.ts";
import * as Internal from "./internal/dataframe/column.ts";
import { InvalidArgumentError } from "./Panic.ts";

/**
 * The input is not Arrow IPC this module reads: malformed, truncated, or
 * holding a column type it does not support.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DataFrameArrow from "@thomasfosterau/effect-ext/DataFrameArrow"
 *
 * const error = Effect.runSync(Effect.flip(DataFrameArrow.decode(new Uint8Array(3))))
 * console.log(error.message)
 * // → Not Arrow IPC this decoder reads: the input has no schema
 * ```
 *
 * @category errors
 * @since 0.6.0
 */
export class ArrowError extends Schema.TaggedError<ArrowError, { readonly brand: unique symbol }>()(
  "ArrowError",
  { reason: Schema.String },
) {
  override get message(): string {
    return `Not Arrow IPC this decoder reads: ${this.reason}`;
  }
}

/**
 * A frame as an Arrow IPC stream: a categorical column is a dictionary of
 * `utf8` with `int32` indices, a `bool` column is bit-packed, and every
 * field is nullable.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameArrow from "@thomasfosterau/effect-ext/DataFrameArrow"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const bytes = DataFrameArrow.encode(DataFrame.make({ x: Column.fromIterable(DType.f64, [1, 2]) }))
 * console.log(bytes.length % 8)
 * // → 0
 * ```
 *
 * @category encoding
 * @since 0.6.0
 */
export const encode = (self: DataFrame.DataFrame): Uint8Array =>
  Arrow.encode(
    Array.map(self.names, (name) => {
      const column = DataFrame.column(self, name);
      return [name, column, Option.getOrUndefined(column.validity)] as const;
    }),
    self.length,
  );

const dtypeOf = (type: Arrow.FieldType): DType.DType => {
  if (type.kind === "bool") return DType.bool;
  if (type.kind === "float") return type.bits === 32 ? DType.f32 : DType.f64;
  if (type.kind !== "int" || type.bits === 64) return DType.f64;
  if (type.bits === 8) return type.signed ? DType.i8 : DType.u8;
  if (type.bits === 16) return type.signed ? DType.i16 : DType.u16;
  return type.signed ? DType.i32 : DType.u32;
};

const piece = (
  field: Arrow.Field,
  data: Arrow.Data,
  categories: Option.Option<ReadonlyArray<string>>,
): Column.Column => {
  if (data.kind === "strings") {
    return Column.categorical(Array.map(data.values, (value) => Option.fromUndefinedOr(value)));
  }
  const validity = data.validity === undefined ? {} : { validity: data.validity };
  return Option.match(categories, {
    onSome: (given) => Column.fromCodes(given, Int32Array.from(data.values), validity),
    onNone: () => {
      const dtype = dtypeOf(data.type);
      const values = Internal.allocate(dtype, data.values.length);
      values.set(data.values);
      return Column.fromArray(dtype, values, validity);
    },
  });
};

const empty = (
  field: Arrow.Field,
  categories: Option.Option<ReadonlyArray<string>>,
): Column.Column =>
  Option.match(categories, {
    onSome: (given) => Column.fromCodes(given, new Int32Array(0)),
    onNone: () =>
      field.type.kind === "utf8"
        ? Column.categorical([])
        : Column.fromArray(dtypeOf(field.type), Internal.allocate(dtypeOf(field.type), 0)),
  });

const dictionaryOf = (
  decoded: Arrow.Decoded,
  field: Arrow.Field,
): Option.Option<ReadonlyArray<string>> =>
  Option.map(Option.fromUndefinedOr(field.dictionary), ({ id }) => {
    const values = decoded.dictionaries.get(id) ?? [];
    const strings = Array.filter(values, Predicate.isString);
    if (strings.length !== values.length)
      throw new Arrow.Malformed(`${field.name}: the dictionary holds a null`);
    if (Array.dedupe(strings).length !== strings.length) {
      throw new Arrow.Malformed(`${field.name}: the dictionary repeats a value`);
    }
    return strings;
  });

const build = (decoded: Arrow.Decoded): DataFrame.DataFrame =>
  DataFrame.make(
    Record.fromEntries(
      Array.map(decoded.fields, (field, index) => {
        const categories = dictionaryOf(decoded, field);
        const pieces = Array.map(decoded.batches, (batch) => {
          const data = batch[index];
          if (data === undefined)
            throw new Arrow.Malformed(`${field.name}: missing from a record batch`);
          return piece(field, data, categories);
        });
        return [
          field.name,
          Array.match(pieces, {
            onEmpty: () => empty(field, categories),
            onNonEmpty: (all) =>
              Array.reduce(
                Array.tailNonEmpty(all),
                Array.headNonEmpty(all),
                (accumulated, column) => Column.concat(accumulated, column),
              ),
          }),
        ] as const;
      }),
    ),
  );

/**
 * A frame from an Arrow IPC stream or file, its record batches
 * concatenated.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameArrow from "@thomasfosterau/effect-ext/DataFrameArrow"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const bytes = DataFrameArrow.encode(DataFrame.make({ won: Column.fromIterable(DType.bool, [true, false, true]) }))
 * const df = Effect.runSync(DataFrameArrow.decode(bytes))
 * console.log(DataFrame.toRows(df).map((row) => row.won))
 * ```
 *
 * @category decoding
 * @since 0.6.0
 */
export const decode = (bytes: Uint8Array): Effect.Effect<DataFrame.DataFrame, ArrowError> =>
  Effect.try({
    try: () => build(Arrow.decode(bytes)),
    catch: (error) =>
      new ArrowError({
        reason:
          error instanceof Arrow.Malformed || error instanceof InvalidArgumentError
            ? error.message
            : `the input is truncated or malformed (${String(error)})`,
      }),
  });
