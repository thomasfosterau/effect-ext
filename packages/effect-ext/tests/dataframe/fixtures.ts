import * as Schema from "effect/Schema";
import raw from "./fixtures/frames.json" with { type: "json" };

const Values = Schema.Array(
  Schema.OptionFromNullOr(Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])),
);
const Floats = Schema.Array(Schema.OptionFromNullOr(Schema.Finite));
const Columns = Schema.Array(Schema.Tuple([Schema.String, Values]));
const Op = Schema.Literals(["sum", "mean", "min", "max", "var", "std", "count"]);
const Method = Schema.Literals(["average", "min", "max", "first", "dense"]);

/** frames.json, written by `fixtures/frames.py` from pandas, Polars and pyarrow. */
export const frames = Schema.decodeUnknownSync(
  Schema.Struct({
    x: Floats,
    g: Schema.Array(Schema.String),
    rolling: Schema.Array(
      Schema.Struct({
        window: Schema.Int,
        minPeriods: Schema.NullOr(Schema.Int),
        isCentered: Schema.Boolean,
        op: Op,
        expected: Floats,
      }),
    ),
    expanding: Schema.Array(Schema.Struct({ minPeriods: Schema.Int, op: Op, expected: Floats })),
    ewm: Schema.Array(
      Schema.Struct({
        params: Schema.Record(Schema.String, Schema.Finite),
        isAdjusted: Schema.Boolean,
        shouldIgnoreNulls: Schema.Boolean,
        minPeriods: Schema.Int,
        expected: Floats,
      }),
    ),
    groupedRolling: Floats,
    groupedEwm: Floats,
    groupedExpanding: Floats,
    ranks: Schema.Array(
      Schema.Struct({
        method: Method,
        isAscending: Schema.Boolean,
        expected: Floats,
        grouped: Floats,
      }),
    ),
    shifts: Schema.Array(Schema.Struct({ periods: Schema.Int, expected: Floats, grouped: Floats })),
    wide: Columns,
    melt: Columns,
    stack: Columns,
    unstack: Columns,
    arrow: Schema.Struct({
      stream: Schema.String,
      file: Schema.String,
      columns: Columns,
      polars: Schema.String,
      polarsColumns: Columns,
      rejected: Schema.Struct({
        inexact: Schema.String,
        timestamp: Schema.String,
        nested: Schema.String,
        compressed: Schema.String,
      }),
    }),
  }),
)(raw);
