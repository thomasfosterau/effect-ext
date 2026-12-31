import { describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Column from "@thomasfosterau/effect-ext/Column";
import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame";
import * as DType from "@thomasfosterau/effect-ext/DType";
import raw from "./fixtures/fixtures.json" with { type: "json" };

const Values = Schema.Array(
  Schema.OptionFromNullOr(Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])),
);
/** Expected columns as `[name, values]` pairs, in order. */
const Columns = Schema.Array(Schema.Tuple([Schema.String, Values]));
const ColumnSpec = Schema.Struct({
  type: Schema.Literals(["categorical", "f64", "i32"]),
  values: Values,
  categories: Schema.optionalKey(Schema.Array(Schema.String)),
});
const Frame = Schema.Record(Schema.String, ColumnSpec);
const Op = Schema.Literals([
  "count",
  "size",
  "sum",
  "mean",
  "min",
  "max",
  "first",
  "last",
  "var",
  "std",
]);
const Fixtures = Schema.Struct({
  people: Frame,
  groupBy: Schema.Array(
    Schema.Struct({
      keys: Schema.Array(Schema.String),
      aggregations: Schema.Record(
        Schema.String,
        Schema.Tuple([Op, Schema.OptionFromNullOr(Schema.String)]),
      ),
      nullKeys: Schema.Literals(["drop", "keep"]),
      expected: Columns,
    }),
  ),
  sort: Schema.Array(
    Schema.Struct({
      by: Schema.Array(
        Schema.Struct({ column: Schema.String, descending: Schema.optionalKey(Schema.Boolean) }),
      ),
      expected: Columns,
    }),
  ),
  pivot: Schema.Array(
    Schema.Struct({
      index: Schema.Array(Schema.String),
      columns: Schema.String,
      values: Schema.String,
      aggregate: Op,
      expected: Columns,
    }),
  ),
  crossing: Schema.Array(Schema.Struct({ columns: Frame, expected: Columns })),
  join: Schema.Struct({
    left: Frame,
    right: Frame,
    cases: Schema.Array(
      Schema.Struct({
        on: Schema.Array(Schema.String),
        how: Schema.Literals(["inner", "left", "full"]),
        expected: Columns,
      }),
    ),
  }),
});

const fixtures = Schema.decodeUnknownSync(Fixtures)(raw);

const toColumn = (spec: typeof ColumnSpec.Type): Column.Column =>
  spec.type === "categorical"
    ? Column.categorical(
        Array.map(spec.values, (value) => Option.filter(value, Predicate.isString)),
        spec.categories === undefined ? {} : { categories: spec.categories },
      )
    : Column.fromOptions(
        DType.fromName(spec.type),
        Array.map(spec.values, (value) => Option.filter(value, Predicate.isNumber)),
      );

const toFrame = (spec: typeof Frame.Type) => DataFrame.make(Record.map(spec, toColumn));

const close = (left: Option.Option<Column.Value>, right: Option.Option<Column.Value>) =>
  Option.isNone(left) || Option.isNone(right)
    ? Option.isNone(left) && Option.isNone(right)
    : Predicate.isNumber(left.value) && Predicate.isNumber(right.value)
      ? Math.abs(left.value - right.value) <= 1e-12 * Math.max(1, Math.abs(right.value))
      : left.value === right.value;

const expectFrame = (frame: DataFrame.DataFrame, expected: typeof Columns.Type) => {
  expect(frame.names).toEqual(Array.map(expected, ([name]) => name));
  expected.forEach(([name, values]) => {
    const actual = Column.toArray(DataFrame.column(frame, name));
    expect(actual.length, name).toBe(values.length);
    actual.forEach((value, index) => {
      expect(
        close(value, values[index]),
        `${name}[${index}]: ${String(value)} vs ${String(values[index])}`,
      ).toBe(true);
    });
  });
};

const people = toFrame(fixtures.people);

const aggregationOf = ([op, column]: readonly [
  typeof Op.Type,
  Option.Option<string>,
]): DataFrame.Aggregation => ({ op, column });

describe("DataFrame against pandas and Polars", () => {
  it.each(fixtures.groupBy)("groupBy $keys, null keys $nullKeys", (fixture) => {
    const out = DataFrame.groupBy(
      people,
      fixture.keys,
      Record.map(fixture.aggregations, aggregationOf),
      {
        nullKeys: fixture.nullKeys,
      },
    );
    expectFrame(out, fixture.expected);
  });

  it.each(fixtures.sort)("sort", (fixture) => {
    expectFrame(DataFrame.sortBy(people, fixture.by), fixture.expected);
  });

  it.each(fixtures.pivot)("pivot $columns by $index", (fixture) => {
    expectFrame(DataFrame.pivot(people, fixture), fixture.expected);
  });

  it.each(fixtures.crossing)("crossing", (fixture) => {
    expectFrame(DataFrame.crossing(Record.map(fixture.columns, toColumn)), fixture.expected);
  });

  it.each(fixtures.join.cases)("$how join", (fixture) => {
    const out = DataFrame.join(toFrame(fixtures.join.left), toFrame(fixtures.join.right), fixture);
    expectFrame(out, fixture.expected);
  });
});
