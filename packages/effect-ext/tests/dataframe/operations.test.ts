import { describe, expect, it } from "vite-plus/test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Column from "@thomasfosterau/effect-ext/Column";
import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame";
import * as DType from "@thomasfosterau/effect-ext/DType";

const some = Option.some;
const none = Option.none();

const df = DataFrame.make({
  party: Column.categorical(["LIB", "ALP", "GRN", "ALP"]),
  votes: Column.fromOptions(DType.u32, [some(10), some(20), none, some(30)]),
  won: Column.fromOptions(DType.bool, [some(true), some(false), none, some(true)]),
});

const values = (frame: DataFrame.DataFrame, name: string) =>
  Column.toArray(DataFrame.column(frame, name));

describe("DataFrame", () => {
  it("needs columns of one length and distinct names", () => {
    expect(() =>
      DataFrame.make({
        a: Column.fromIterable(DType.f64, [1]),
        b: Column.fromIterable(DType.f64, []),
      }),
    ).toThrow("DataFrame.make: column b has 0 rows, not 1");
    expect(DataFrame.make({}).length).toBe(0);
    expect(() => DataFrame.select(df, ["votes", "votes"])).toThrow(
      "DataFrame.make: column names must be distinct",
    );
    expect(() => DataFrame.column(df, "seat")).toThrow(
      "DataFrame.column: no column seat; the columns are party, votes, won",
    );
  });

  it("selects, adds and replaces columns, sharing the rest", () => {
    const votes = DataFrame.column(df, "votes");
    const swapped = DataFrame.withColumn(df, "party", Column.categorical(["a", "b", "c", "d"]));
    expect(swapped.names).toEqual(["party", "votes", "won"]);
    expect(DataFrame.column(swapped, "votes")).toBe(votes);
    expect(DataFrame.select(df, ["won", "party"]).names).toEqual(["won", "party"]);
  });

  it("filters on a bool mask, dropping its nulls", () => {
    expect(values(DataFrame.filter(df, "won"), "party")).toEqual([some("LIB"), some("ALP")]);
    expect(() => DataFrame.filter(df, "votes")).toThrow(
      "DataFrame.filter: the mask must be a bool column of 4 rows",
    );
  });

  it("takes rows, keeping a frame with no columns at the new length", () => {
    expect(values(DataFrame.take(df, Int32Array.of(-1, 1)), "votes")).toEqual([none, some(20)]);
    expect(DataFrame.take(DataFrame.make({}), Int32Array.of(-1, -1)).length).toBe(2);
  });

  it("sorts nulls first when asked, and NaN after numbers", () => {
    const sorted = DataFrame.sortBy(df, [{ column: "votes", nulls: "first" }]);
    expect(values(sorted, "votes")).toEqual([none, some(10), some(20), some(30)]);
    const nan = DataFrame.make({
      x: Column.fromIterable(DType.f64, [Number.NaN, 2, 1, Number.NaN]),
    });
    expect(values(DataFrame.sortBy(nan, ["x"]), "x")).toEqual([
      some(1),
      some(2),
      some(Number.NaN),
      some(Number.NaN),
    ]);
  });

  it("aggregates the whole frame with no keys", () => {
    const out = DataFrame.groupBy(df, [], {
      total: DataFrame.sum("votes"),
      rows: DataFrame.size(),
    });
    expect(DataFrame.toRows(out)).toEqual([{ total: some(60), rows: some(4) }]);
    expect(
      DataFrame.groupBy(DataFrame.take(df, new Int32Array(0)), [], { n: DataFrame.size() }).length,
    ).toBe(0);
  });

  it("keeps a column's type through min, max, first and last", () => {
    const out = DataFrame.groupBy(df, ["won"], {
      low: DataFrame.min("votes"),
      high: DataFrame.max("votes"),
      first: DataFrame.first("party"),
      last: DataFrame.last("party"),
    });
    expect(DataFrame.toRows(out)).toEqual([
      { won: some(false), low: some(20), high: some(20), first: some("ALP"), last: some("ALP") },
      { won: some(true), low: some(10), high: some(30), first: some("LIB"), last: some("ALP") },
    ]);
    expect(DataFrame.column(out, "low")).toMatchObject({ dtype: DType.u32 });
  });

  it("refuses arithmetic on categories and a size with a column", () => {
    expect(() => DataFrame.groupBy(df, [], { x: DataFrame.mean("party") })).toThrow(
      "DataFrame.groupBy: x: mean needs a numeric column",
    );
    expect(() => DataFrame.groupBy(df, [], { x: { op: "sum", column: Option.none() } })).toThrow(
      "DataFrame.groupBy: x: sum needs a column",
    );
  });

  it("refuses to join keys of different types", () => {
    const other = DataFrame.make({ party: Column.fromIterable(DType.i32, [1]) });
    expect(() => DataFrame.join(df, other, { on: ["party"] })).toThrow(
      "DataFrame.join: key party has a different type on each side",
    );
  });

  it("crosses nothing, or an empty level, into no cells", () => {
    expect(DataFrame.crossing({}).length).toBe(0);
    expect(
      DataFrame.crossing({ a: Column.categorical([]), b: Column.categorical(["x"]) }).length,
    ).toBe(0);
  });

  it("round-trips rows, and describes them with a Schema", () => {
    const rows = DataFrame.toRows(df);
    const back = DataFrame.fromRows(
      { party: "categorical", votes: DType.u32, won: DType.bool },
      rows,
    );
    expect(DataFrame.toRows(back)).toEqual(rows);
    const row = Schema.is(DataFrame.rowSchema(df));
    expect(row(rows[0])).toBe(true);
    expect(row({ ...rows[0], party: some("ONP") })).toBe(false);
  });
});
