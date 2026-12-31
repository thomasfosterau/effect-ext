import { describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Column from "@thomasfosterau/effect-ext/Column";
import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame";
import * as DataFrameWindow from "@thomasfosterau/effect-ext/DataFrameWindow";
import * as DType from "@thomasfosterau/effect-ext/DType";
import { frames } from "./fixtures.ts";

const df = DataFrame.make({
  g: Column.categorical(frames.g),
  x: Column.fromOptions(DType.f64, frames.x),
});

/** Expects a column's elements to be pandas', nulls included, within `1e-9`. */
const expectClose = (column: Column.Column, expected: ReadonlyArray<Option.Option<number>>) => {
  const actual = Array.map(Column.toArray(column), (option) =>
    Option.filter(option, Predicate.isNumber),
  );
  expect(Array.map(actual, Option.isSome)).toEqual(Array.map(expected, Option.isSome));
  actual.forEach((option, index) => {
    const expectedEntry = expected[index] ?? Option.none();
    expect(Option.getOrElse(option, () => 0)).toBeCloseTo(
      Option.getOrElse(expectedEntry, () => 0),
      9,
    );
  });
};

const decay = (params: Readonly<Record<string, number>>): DataFrameWindow.Decay => {
  if (params.alpha !== undefined) return { alpha: params.alpha };
  if (params.span !== undefined) return { span: params.span };
  if (params.com !== undefined) return { centerOfMass: params.com };
  return { halfLife: params.halflife ?? 0 };
};

describe("DataFrameWindow", () => {
  it.each(frames.rolling)(
    "rolling($window, minPeriods $minPeriods, center $isCentered).$op matches pandas",
    ({ window, minPeriods, isCentered, op, expected }) => {
      const options = { window, center: isCentered };
      expectClose(
        DataFrameWindow.rolling(
          df,
          "x",
          op,
          Option.match(Option.fromNullOr(minPeriods), {
            onNone: () => options,
            onSome: (min) => ({ ...options, minPeriods: min }),
          }),
        ),
        expected,
      );
    },
  );

  it.each(frames.expanding)(
    "expanding(minPeriods $minPeriods).$op matches pandas",
    ({ minPeriods, op, expected }) => {
      expectClose(DataFrameWindow.expanding(df, "x", op, { minPeriods }), expected);
    },
  );

  it.each(frames.ewm)(
    "ewm($params, adjust $isAdjusted, ignoreNa $shouldIgnoreNulls, minPeriods $minPeriods).mean matches pandas",
    ({ params, isAdjusted, shouldIgnoreNulls, minPeriods, expected }) => {
      expectClose(
        DataFrameWindow.ewmMean(df, "x", {
          ...decay(params),
          adjust: isAdjusted,
          ignoreNulls: shouldIgnoreNulls,
          minPeriods,
        }),
        expected,
      );
    },
  );

  it("runs within groups", () => {
    expectClose(
      DataFrameWindow.rolling(df, "x", "mean", { window: 2, minPeriods: 1, by: ["g"] }),
      frames.groupedRolling,
    );
    expectClose(DataFrameWindow.ewmMean(df, "x", { alpha: 0.5, by: ["g"] }), frames.groupedEwm);
    expectClose(DataFrameWindow.expanding(df, "x", "sum", { by: ["g"] }), frames.groupedExpanding);
  });

  it.each(frames.ranks)(
    "rank($method, ascending $isAscending) matches pandas",
    ({ method, isAscending, expected, grouped }) => {
      expectClose(DataFrameWindow.rank(df, "x", { method, descending: !isAscending }), expected);
      expectClose(
        DataFrameWindow.rank(df, "x", { method, descending: !isAscending, by: ["g"] }),
        grouped,
      );
    },
  );

  it.each(frames.shifts)("shift($periods) matches pandas", ({ periods, expected, grouped }) => {
    expectClose(DataFrameWindow.shift(df, "x", periods), expected);
    expectClose(DataFrameWindow.shift(df, "x", periods, { by: ["g"] }), grouped);
  });

  it("shifts a categorical, keeps a null key's row null, and ranks categories in order", () => {
    const frame = DataFrame.make({
      key: Column.fromOptions(DType.i32, [Option.some(1), Option.none(), Option.some(1)]),
      party: Column.categorical(["LIB", "ALP", "GRN"]),
    });
    expect(Column.toArray(DataFrameWindow.shift(frame, "party", 1, { by: ["key"] }))).toEqual([
      Option.none(),
      Option.none(),
      Option.some("LIB"),
    ]);
    expect(
      Array.map(Column.toArray(DataFrameWindow.rank(frame, "party")), Option.getOrNull),
    ).toEqual([3, 1, 2]);
  });

  it("panics on misuse", () => {
    expect(() => DataFrameWindow.rolling(df, "x", "sum", { window: 0 })).toThrow(
      "DataFrameWindow.rolling: window must be an integer of at least 1, not 0",
    );
    expect(() => DataFrameWindow.rolling(df, "g", "sum", { window: 2 })).toThrow(
      "DataFrameWindow.rolling: g is categorical, not numeric",
    );
    expect(() => DataFrameWindow.ewmMean(df, "x", { alpha: 0 })).toThrow(
      "DataFrameWindow.ewmMean: alpha is out of range",
    );
    const both = { alpha: 0.5, span: 2 };
    expect(() => DataFrameWindow.ewmMean(df, "x", both)).toThrow(
      "give exactly one of alpha, span, centerOfMass and halfLife",
    );
    expect(() => DataFrameWindow.shift(df, "x", 0.5)).toThrow(
      "DataFrameWindow.shift: periods must be an integer, not 0.5",
    );
  });
});
