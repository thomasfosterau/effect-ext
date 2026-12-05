import { describe, expect, it } from "vite-plus/test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Column from "@thomasfosterau/effect-ext/Column";
import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame";
import * as DataFrameStack from "@thomasfosterau/effect-ext/DataFrameStack";
import * as DType from "@thomasfosterau/effect-ext/DType";
import { frames } from "./fixtures.ts";

const fixture = R.fromEntries(frames.wide);
const column = (name: string) => fixture[name] ?? [];

const wide = DataFrame.make({
  division: Column.categorical(column("division").map((v) => Option.filter(v, P.isString))),
  year: Column.fromOptions(
    DType.i32,
    column("year").map((v) => Option.filter(v, P.isNumber)),
  ),
  alp: Column.fromOptions(
    DType.f64,
    column("alp").map((v) => Option.filter(v, P.isNumber)),
  ),
  lib: Column.fromOptions(
    DType.f64,
    column("lib").map((v) => Option.filter(v, P.isNumber)),
  ),
  grn: Column.fromOptions(
    DType.f64,
    column("grn").map((v) => Option.filter(v, P.isNumber)),
  ),
});

const columnsOf = (frame: DataFrame.DataFrame) =>
  Arr.map(frame.names, (name) => [name, Column.toArray(DataFrame.column(frame, name))] as const);

const long = { index: ["division", "year"], variable: "party", value: "share" } as const;

describe("DataFrameStack", () => {
  it("melts column by column, as pandas", () => {
    expect(columnsOf(DataFrameStack.melt(wide, long))).toEqual(frames.melt);
  });

  it("stacks row by row, keeping nulls, as pandas 3", () => {
    expect(columnsOf(DataFrameStack.stack(wide, long))).toEqual(frames.stack);
  });

  it("unstacks the long form, as pandas, with columns in category order", () => {
    const melted = DataFrameStack.melt(DataFrame.select(wide, ["division", "alp", "lib", "grn"]), {
      index: ["division"],
      variable: "party",
      value: "share",
    });
    const observed = DataFrame.filter(
      melted,
      Column.fromArray(
        DType.bool,
        Uint8Array.from(Column.toArray(DataFrame.column(melted, "share")), (v) =>
          Option.isSome(v) ? 1 : 0,
        ),
      ),
    );
    expect(
      columnsOf(
        DataFrameStack.unstack(observed, {
          index: ["division"],
          columns: "party",
          values: "share",
        }),
      ),
    ).toEqual(
      Arr.map(["division", "alp", "lib", "grn"], (name) => [
        name,
        R.fromEntries(frames.unstack)[name] ?? [],
      ]),
    );
  });

  it("promotes numeric value columns and keeps categorical ones", () => {
    const mixed = DataFrame.make({
      id: Column.fromIterable(DType.u8, [1]),
      a: Column.fromIterable(DType.i16, [-2]),
      b: Column.fromIterable(DType.u16, [60000]),
    });
    const value = DataFrame.column(DataFrameStack.melt(mixed, { index: ["id"] }), "value");
    expect(P.isTagged(value, "Numeric") && value.dtype.name).toBe("i32");
    expect(Column.toArray(value)).toEqual([Option.some(-2), Option.some(60000)]);
    const labels = DataFrame.make({
      a: Column.categorical(["x"]),
      b: Column.categorical(["y"]),
    });
    expect(
      Column.toArray(DataFrame.column(DataFrameStack.stack(labels, { index: [] }), "value")),
    ).toEqual([Option.some("x"), Option.some("y")]);
  });

  it("panics on misuse", () => {
    expect(() => DataFrameStack.melt(wide, { index: wide.names })).toThrow(
      "DataFrameStack.melt: there are no value columns",
    );
    expect(() =>
      DataFrameStack.stack(wide, { index: ["year"], columns: ["division", "alp"] }),
    ).toThrow("DataFrameStack.stack: the value columns must be all numeric or all categorical");
    const repeated = DataFrameStack.melt(wide, { index: ["year"], columns: ["alp"] });
    expect(() =>
      DataFrameStack.unstack(repeated, { index: ["year"], columns: "variable", values: "value" }),
    ).toThrow("DataFrameStack.unstack: year, variable repeat; use DataFrame.pivot to aggregate");
  });
});
