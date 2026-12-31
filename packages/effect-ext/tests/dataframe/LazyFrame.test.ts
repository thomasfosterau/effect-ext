import { describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Column from "@thomasfosterau/effect-ext/Column";
import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame";
import * as DType from "@thomasfosterau/effect-ext/DType";
import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame";

const some = Option.some;
const none = Option.none();
const { col } = LazyFrame;

const booths = DataFrame.make({
  division: Column.categorical(["Kooyong", "Higgins", "Kooyong", "Goldstein", "Higgins"]),
  state: Column.categorical(["VIC", "VIC", "VIC", "NSW", "VIC"]),
  formal: Column.fromOptions(DType.u32, [some(1200), some(800), none, some(950), some(400)]),
  informal: Column.fromIterable(DType.u32, [40, 60, 20, 10, 30]),
});
const divisions = DataFrame.make({
  division: Column.categorical(["Kooyong", "Higgins", "Warringah"]),
  formal: Column.fromIterable(DType.u32, [100000, 95000, 90000]),
  margin: Column.fromIterable(DType.f64, [2.9, 5.1, 9.4]),
});

const rows = (frame: DataFrame.DataFrame) => DataFrame.toRows(frame);

/** Expects the optimised and the plain plan to yield the same frame. */
const expectSame = (lf: LazyFrame.LazyFrame) => {
  const optimized = LazyFrame.collect(lf);
  expect(optimized.names).toEqual(lf.names);
  expect(rows(optimized)).toEqual(rows(LazyFrame.collect(lf, { optimized: false })));
  return optimized;
};

const vic = LazyFrame.eq(col("state"), "VIC");

const joined = (how: "inner" | "left" | "full") =>
  LazyFrame.filter(
    LazyFrame.join(LazyFrame.scan(booths), LazyFrame.scan(divisions), {
      on: ["division"],
      how,
    }),
    LazyFrame.and(
      LazyFrame.and(LazyFrame.neq(col("division"), "Goldstein"), vic),
      LazyFrame.lt(col("margin"), 9),
    ),
  );

describe("LazyFrame", () => {
  it("evaluates arithmetic in f64, propagating nulls", () => {
    const total = LazyFrame.evaluate(booths, LazyFrame.add(col("formal"), col("informal")));
    expect(Column.toArray(total)).toEqual([some(1240), some(860), none, some(960), some(430)]);
    const share = LazyFrame.evaluate(
      booths,
      LazyFrame.divide(
        col("informal"),
        LazyFrame.multiply(LazyFrame.subtract(col("informal"), 0), 2),
      ),
    );
    expect(Array.getSomes(Column.toArray(share))).toEqual([0.5, 0.5, 0.5, 0.5, 0.5]);
  });

  it("uses Kleene logic for and / or, and propagates nulls through not", () => {
    const df = DataFrame.make({
      a: Column.fromOptions(DType.bool, [some(true), some(true), some(false), none, none]),
      b: Column.fromOptions(DType.bool, [some(false), none, none, some(true), none]),
    });
    const values = (expr: LazyFrame.Expr) => Column.toArray(LazyFrame.evaluate(df, expr));
    expect(values(LazyFrame.and(col("a"), col("b")))).toEqual([
      some(false),
      none,
      some(false),
      none,
      none,
    ]);
    expect(values(LazyFrame.or(col("a"), col("b")))).toEqual([
      some(true),
      some(true),
      none,
      some(true),
      none,
    ]);
    expect(values(LazyFrame.not(col("a")))).toEqual([
      some(false),
      some(false),
      some(true),
      none,
      none,
    ]);
    expect(values(LazyFrame.isNull(col("b")))).toEqual([
      some(false),
      some(true),
      some(true),
      some(false),
      some(true),
    ]);
  });

  it("compares categories with strings and with each other", () => {
    const values = (expr: LazyFrame.Expr) =>
      Array.getSomes(Column.toArray(LazyFrame.evaluate(booths, expr)));
    expect(values(LazyFrame.eq(col("division"), "Kooyong"))).toEqual([
      true,
      false,
      true,
      false,
      false,
    ]);
    expect(values(LazyFrame.neq("Warringah", col("division")))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(values(LazyFrame.lt(col("division"), "Kooyong"))).toEqual([
      false,
      true,
      false,
      true,
      true,
    ]);
    expect(values(LazyFrame.eq(col("division"), col("division")))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    const other = DataFrame.withColumn(
      booths,
      "seat",
      Column.categorical(["Kooyong", "A", "B", "Goldstein", "C"]),
    );
    expect(
      Array.getSomes(
        Column.toArray(LazyFrame.evaluate(other, LazyFrame.eq(col("seat"), col("division")))),
      ),
    ).toEqual([true, false, false, true, false]);
    expect(() => LazyFrame.evaluate(other, LazyFrame.lt(col("seat"), col("division")))).toThrow(
      "categorical columns order against each other only with one list of categories",
    );
    expect(() => LazyFrame.evaluate(booths, LazyFrame.lt(col("division"), "Warringah"))).toThrow(
      "LazyFrame.evaluate: a categorical column compares with one of its categories, not Warringah",
    );
    expect(() => LazyFrame.evaluate(booths, LazyFrame.add(col("division"), 1))).toThrow(
      "LazyFrame.evaluate: add needs numbers, not a categorical column",
    );
    expect(() => LazyFrame.evaluate(booths, LazyFrame.eq(col("formal"), "VIC"))).toThrow(
      "eq compares numbers with numbers, and categories with strings",
    );
  });

  it("broadcasts a literal into a column", () => {
    expect(Column.toArray(LazyFrame.evaluate(booths, LazyFrame.lit("x")))).toHaveLength(5);
    expect(Array.getSomes(Column.toArray(LazyFrame.evaluate(booths, LazyFrame.lit(true))))).toEqual(
      Array.replicate(true, 5),
    );
    expect(Array.getSomes(Column.toArray(LazyFrame.evaluate(booths, LazyFrame.gt(2, 1))))).toEqual(
      Array.replicate(true, 5),
    );
  });

  it("pushes filters through selects, sorts and derived columns into the scan", () => {
    const lf = LazyFrame.filter(
      LazyFrame.filter(
        LazyFrame.withColumn(
          LazyFrame.sortBy(
            LazyFrame.select(LazyFrame.scan(booths), ["state", "formal", "informal"]),
            ["formal"],
          ),
          "total",
          LazyFrame.add(col("formal"), col("informal")),
        ),
        LazyFrame.and(vic, LazyFrame.gt(col("total"), 500)),
      ),
      LazyFrame.gt(col("informal"), 25),
    );
    expect(LazyFrame.explain(lf)).toBe(
      [
        'FILTER (col("total") > 500)',
        '  WITH total = (col("formal") + col("informal"))',
        "    SORT [formal]",
        '      SCAN [state, formal, informal] WHERE ((col("informal") > 25) and (col("state") == "VIC"))',
      ].join("\n"),
    );
    expect(Array.getSomes(Column.toArray(DataFrame.column(expectSame(lf), "total")))).toEqual([
      860, 1240,
    ]);
  });

  it("prunes scans to the columns a query reads, and drops unread derived columns", () => {
    const lf = LazyFrame.select(
      LazyFrame.withColumn(
        LazyFrame.filter(LazyFrame.scan(booths), vic),
        "unused",
        LazyFrame.multiply(col("informal"), 2),
      ),
      ["division"],
    );
    expect(LazyFrame.explain(lf)).toBe('SCAN [division] WHERE (col("state") == "VIC")');
    expectSame(lf);
  });

  it("pushes only key filters below a group-by", () => {
    const lf = LazyFrame.filter(
      LazyFrame.groupBy(LazyFrame.scan(booths), ["state", "division"], {
        total: DataFrame.sum("formal"),
        booths: DataFrame.size(),
      }),
      LazyFrame.and(vic, LazyFrame.gt(col("total"), 1000)),
    );
    expect(LazyFrame.explain(lf)).toBe(
      [
        'FILTER (col("total") > 1000)',
        "  GROUP BY [state, division] AGGREGATE [total = sum(formal), booths = size()]",
        '    SCAN [division, state, formal] WHERE (col("state") == "VIC")',
      ].join("\n"),
    );
    expect(Array.getSomes(Column.toArray(DataFrame.column(expectSame(lf), "division")))).toEqual([
      "Higgins",
      "Kooyong",
    ]);
  });

  it("pushes filters into the sides of a join that decide them", () => {
    expect(LazyFrame.explain(joined("inner"))).toBe(
      [
        "INNER JOIN ON [division]",
        '  SCAN [division, state, formal, informal] WHERE ((col("division") != "Goldstein") and (col("state") == "VIC"))',
        '  SCAN [division, formal, margin] WHERE ((col("division") != "Goldstein") and (col("margin") < 9))',
      ].join("\n"),
    );
    expect(LazyFrame.explain(joined("left"))).toBe(
      [
        'FILTER (col("margin") < 9)',
        "  LEFT JOIN ON [division]",
        '    SCAN [division, state, formal, informal] WHERE ((col("division") != "Goldstein") and (col("state") == "VIC"))',
        "    SCAN [division, formal, margin]",
      ].join("\n"),
    );
    expect(LazyFrame.explain(joined("full")).split("\n")[0]).toBe(
      'FILTER (((col("division") != "Goldstein") and (col("state") == "VIC")) and (col("margin") < 9))',
    );
    expect(expectSame(joined("inner")).length).toBe(4);
    expectSame(joined("left"));
    expectSame(joined("full"));
  });

  it("maps a filter on a renamed right column back to its source, keeping the name", () => {
    const lf = LazyFrame.select(
      LazyFrame.filter(
        LazyFrame.join(LazyFrame.scan(booths), LazyFrame.scan(divisions), { on: ["division"] }),
        LazyFrame.gt(col("formal_right"), 96000),
      ),
      ["division", "formal_right"],
    );
    expect(LazyFrame.explain(lf)).toBe(
      [
        "SELECT [division, formal_right]",
        "  INNER JOIN ON [division]",
        "    SCAN [division, formal]",
        '    SCAN [division, formal] WHERE (col("formal") > 96000)',
      ].join("\n"),
    );
    expect(rows(expectSame(lf))).toEqual([
      { division: some("Kooyong"), formal_right: some(100000) },
      { division: some("Kooyong"), formal_right: some(100000) },
    ]);
  });

  it("explains the plan as built", () => {
    const lf = LazyFrame.filter(
      LazyFrame.sortBy(LazyFrame.scan(booths), [{ column: "formal", descending: true }]),
      vic,
    );
    expect(LazyFrame.explain(lf, { optimized: false })).toBe(
      [
        'FILTER (col("state") == "VIC")',
        "  SORT [formal desc]",
        "    SCAN [division, state, formal, informal]",
      ].join("\n"),
    );
    expect(LazyFrame.format(LazyFrame.lit('say "hi"'))).toBe('"say \\"hi\\""');
  });

  it("panics on a column a step does not have", () => {
    const lf = LazyFrame.scan(booths);
    expect(() => LazyFrame.filter(lf, LazyFrame.gt(col("turnout"), 1))).toThrow(
      "LazyFrame.filter: no column turnout; the columns are division, state, formal, informal",
    );
    expect(() => LazyFrame.select(lf, ["seat"])).toThrow("LazyFrame.select: no column seat");
    expect(() => LazyFrame.sortBy(lf, ["seat"])).toThrow("LazyFrame.sortBy: no column seat");
    expect(() => LazyFrame.groupBy(lf, ["state"], { n: DataFrame.sum("seat") })).toThrow(
      "LazyFrame.groupBy: no column seat",
    );
    expect(() => LazyFrame.join(lf, LazyFrame.scan(divisions), { on: ["state"] })).toThrow(
      "LazyFrame.join: no column state",
    );
    expect(() => LazyFrame.withColumn(lf, "x", col("seat"))).toThrow(
      "LazyFrame.withColumn: no column seat",
    );
  });
});
