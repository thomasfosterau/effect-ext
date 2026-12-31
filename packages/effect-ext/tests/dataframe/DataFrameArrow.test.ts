import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Column from "@thomasfosterau/effect-ext/Column";
import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame";
import * as DataFrameArrow from "@thomasfosterau/effect-ext/DataFrameArrow";
import * as DType from "@thomasfosterau/effect-ext/DType";
import { frames } from "./fixtures.ts";

const some = Option.some;
const none = Option.none();

const bytes = (base64: string) => Result.getOrElse(Base64.decode(base64), () => new Uint8Array(0));

const columnsOf = (frame: DataFrame.DataFrame) =>
  Array.map(frame.names, (name) => [name, Column.toArray(DataFrame.column(frame, name))] as const);

const dtypes = (frame: DataFrame.DataFrame) =>
  Array.map(frame.names, (name) => {
    const column = DataFrame.column(frame, name);
    return Predicate.isTagged(column, "Categorical") ? "categorical" : column.dtype.name;
  });

const frame = DataFrame.make({
  party: Column.categorical([some("ALP"), none, some("LIB"), some("")]),
  votes: Column.fromOptions(DType.u32, [some(1), some(2), none, some(4_000_000_000)]),
  share: Column.fromIterable(DType.f64, [0.5, Number.NaN, 0.25, -0]),
  won: Column.fromOptions(DType.bool, [some(true), none, some(false), some(true)]),
  small: Column.fromIterable(DType.i8, [-128, 0, 1, 127]),
  half: Column.fromIterable(DType.f32, [1.5, 2, 3, 4]),
  wide: Column.fromIterable(DType.i16, [-1, 2, -3, 4]),
  narrow: Column.fromIterable(DType.u16, [65535, 0, 1, 2]),
  count: Column.fromIterable(DType.i32, [-(2 ** 31), 0, 1, 2]),
  byte: Column.fromIterable(DType.u8, [255, 0, 1, 2]),
});

const reason = (input: Uint8Array) =>
  Effect.map(Effect.flip(DataFrameArrow.decode(input)), (error) => error.reason);

describe("DataFrameArrow", () => {
  it.effect("decodes pyarrow's stream and file formats", () =>
    Effect.gen(function* () {
      const stream = yield* DataFrameArrow.decode(bytes(frames.arrow.stream));
      expect(columnsOf(stream)).toEqual(frames.arrow.columns);
      expect(dtypes(stream)).toEqual([
        "f64",
        "f32",
        "i32",
        "u8",
        "i16",
        "bool",
        "categorical",
        "categorical",
        "f64",
      ]);
      const file = yield* DataFrameArrow.decode(bytes(frames.arrow.file));
      expect(columnsOf(file)).toEqual(frames.arrow.columns);
    }),
  );

  it.effect("decodes Polars' categoricals (large strings, u32 indices) and Int64", () =>
    Effect.gen(function* () {
      const polars = yield* DataFrameArrow.decode(bytes(frames.arrow.polars));
      expect(columnsOf(polars)).toEqual(frames.arrow.polarsColumns);
      expect(dtypes(polars)).toEqual(["categorical", "f64", "f64"]);
    }),
  );

  it.effect("round-trips every column type, nulls, NaN and -0 included", () =>
    Effect.gen(function* () {
      const encoded = DataFrameArrow.encode(frame);
      expect(encoded.length % 8).toBe(0);
      const back = yield* DataFrameArrow.decode(encoded);
      expect(columnsOf(back)).toEqual(columnsOf(frame));
      expect(dtypes(back)).toEqual(dtypes(frame));
      const party = DataFrame.column(back, "party");
      expect(Predicate.isTagged(party, "Categorical") && party.categories).toEqual([
        "",
        "ALP",
        "LIB",
      ]);
      const empty = yield* DataFrameArrow.decode(
        DataFrameArrow.encode(DataFrame.take(frame, new Int32Array(0))),
      );
      expect([empty.names, empty.length]).toEqual([frame.names, 0]);
    }),
  );

  it.effect("rejects what it cannot read, with the reason", () =>
    Effect.gen(function* () {
      const { rejected } = frames.arrow;
      expect(yield* reason(bytes(rejected.inexact))).toBe(
        "big: the 64-bit integer 9007199254740993 is beyond 2^53, so not exact as a float",
      );
      expect(yield* reason(bytes(rejected.timestamp))).toBe(
        "at: Arrow Timestamp columns are not supported",
      );
      expect(yield* reason(bytes(rejected.nested))).toBe("xs: nested columns are not supported");
      expect(yield* reason(bytes(rejected.compressed))).toBe(
        "compressed record batches are not supported",
      );
      expect(yield* reason(new Uint8Array(0))).toBe("the input has no schema");
      const encoded = DataFrameArrow.encode(frame);
      expect(yield* reason(encoded.subarray(0, encoded.length - 100))).toMatch(
        /runs past the end of the input|truncated or malformed/,
      );
    }),
  );
});
