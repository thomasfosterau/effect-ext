/**
 * CSV in and out of a `DataFrame`, streaming, on `effect/encoding`'s RFC
 * 4180 `Csv` channels. `decode` reads a `Stream` of text chunks of any size
 * and checks every cell against its column's `Schema`, failing with every
 * bad cell (up to `maxErrors`) rather than the first. `encode` writes a
 * frame back as a `Stream` of text.
 *
 * An empty cell is a null (set `nulls` to change which cells are).
 *
 * **Experimental**: a prototype, whose API will change once it has been used.
 *
 * @example
 * ```ts
 * import { Effect, Stream } from "effect"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameCsv from "@thomasfosterau/effect-ext/DataFrameCsv"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const text = "division,formal\nKooyong,1200\nHiggins,\n"
 * const frame = Effect.runSync(
 *   DataFrameCsv.decode(Stream.make(text), {
 *     division: DataFrameCsv.categorical(),
 *     formal: DataFrameCsv.number(DType.u32),
 *   }),
 * )
 * console.log(frame.length, DataFrame.toRows(frame)[1]?.formal)
 * // → 2 { _id: 'Option', _tag: 'None' }
 * ```
 *
 * @since 0.6.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as Csv from "effect/encoding/Csv";
import * as Column from "./Column.ts";
import * as DataFrame from "./DataFrame.ts";
import * as DType from "./DType.ts";

/**
 * How to read one column: its type, and how a cell's text decodes.
 *
 * @category models
 * @since 0.6.0
 */
export interface Field {
  readonly type: DType.DType | "categorical";
  readonly categories: Option.Option<ReadonlyArray<string>>;
  /** Whether an empty cell is allowed, as a null. */
  readonly nullable: boolean;
  readonly decode: (text: string) => Result.Result<Column.Value, string>;
}

const fromSchema =
  <A extends Column.Value>(schema: Schema.Codec<A, string>) =>
  (text: string): Result.Result<Column.Value, string> =>
    Result.mapError(Schema.decodeResult(schema)(text), (error) => error.message);

/** A decimal number as CSV writes one, `NaN` and `Infinity` included. */
const Numeral = Schema.String.check(
  Schema.isPattern(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$|^[+-]?(?:NaN|Infinity)$/, {
    expected: "a number",
  }),
).pipe(Schema.decodeTo(Schema.NumberFromString));

const ranges: Readonly<Partial<Record<DType.Name, readonly [number, number]>>> = {
  i32: [-(2 ** 31), 2 ** 31 - 1],
  u32: [0, 2 ** 32 - 1],
  i16: [-(2 ** 15), 2 ** 15 - 1],
  u16: [0, 2 ** 16 - 1],
  i8: [-128, 127],
  u8: [0, 255],
};

/**
 * A numeric column of `dtype`. The default schema reads a decimal number
 * (`NaN` and `Infinity` included for floats), checked to be an integer in
 * range for an integer type; give your own to add checks.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import * as DataFrameCsv from "@thomasfosterau/effect-ext/DataFrameCsv"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const share = DataFrameCsv.number(DType.f64, {
 *   schema: Schema.FiniteFromString.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
 * })
 * console.log(share.decode("1.5")._tag)
 * // → Failure
 * ```
 *
 * @category fields
 * @since 0.6.0
 */
export const number = (
  dtype: DType.DType,
  options?: { readonly schema?: Schema.Codec<number, string>; readonly nullable?: boolean },
): Field => {
  if (dtype.name === "bool") return boolean(options);
  const range = Option.fromUndefinedOr(ranges[dtype.name]);
  const schema = Option.getOrElse(Option.fromUndefinedOr(options?.schema), () =>
    Option.match(range, {
      onNone: () => Numeral,
      onSome: ([minimum, maximum]) =>
        Numeral.check(Schema.isInt(), Schema.isBetween({ minimum, maximum })),
    }),
  );
  return {
    type: dtype,
    categories: Option.none(),
    nullable: options?.nullable ?? true,
    decode: fromSchema(schema),
  };
};

const Booleans = Schema.Literals(["true", "false", "True", "False", "TRUE", "FALSE", "1", "0"]);

/**
 * A `bool` column, reading `true` / `false` (in any of three cases) or `1` /
 * `0`.
 *
 * @example
 * ```ts
 * import * as DataFrameCsv from "@thomasfosterau/effect-ext/DataFrameCsv"
 *
 * console.log(DataFrameCsv.boolean().decode("TRUE"))
 * // → { _id: 'Result', _tag: 'Success', success: true }
 * ```
 *
 * @category fields
 * @since 0.6.0
 */
export const boolean = (options?: { readonly nullable?: boolean }): Field => ({
  type: DType.bool,
  categories: Option.none(),
  nullable: options?.nullable ?? true,
  decode: (text) =>
    Result.map(
      fromSchema(Booleans)(text),
      (value) => value === "1" || String.toLowerCase(globalThis.String(value)) === "true",
    ),
});

/**
 * A categorical column. With `categories`, a cell outside them is an
 * error (and the column keeps their order); without, the categories are
 * the distinct values in code-point order.
 *
 * @example
 * ```ts
 * import * as DataFrameCsv from "@thomasfosterau/effect-ext/DataFrameCsv"
 *
 * console.log(DataFrameCsv.categorical({ categories: ["ALP", "LIB"] }).decode("GRN")._tag)
 * // → Failure
 * ```
 *
 * @category fields
 * @since 0.6.0
 */
export const categorical = (options?: {
  readonly categories?: ReadonlyArray<string>;
  readonly nullable?: boolean;
}): Field => {
  const categories = Option.fromUndefinedOr(options?.categories);
  return {
    type: "categorical",
    categories,
    nullable: options?.nullable ?? true,
    decode: Option.match(categories, {
      onNone: () => (text: string) => Result.succeed(text),
      onSome: (given) => fromSchema(Schema.Literals(given)),
    }),
  };
};

/**
 * One bad cell: its 1-based record (the header is record 1, and a blank
 * line counts), the column, the cell's text (empty for a missing cell), and
 * what is wrong.
 *
 * @category models
 * @since 0.6.0
 */
export const CsvIssue = Schema.Struct({
  record: Schema.Int,
  column: Schema.String,
  cell: Schema.String,
  message: Schema.String,
});

/**
 * @category models
 * @since 0.6.0
 */
export type CsvIssue = typeof CsvIssue.Type;

/**
 * Cells that did not fit their fields: the first `maxErrors` issues, and
 * how many there were. A record that is not CSV at all fails with
 * `effect/encoding`'s `Csv.CsvError` instead.
 *
 * @example
 * ```ts
 * import { Effect, Stream } from "effect"
 * import * as DataFrameCsv from "@thomasfosterau/effect-ext/DataFrameCsv"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const error = Effect.runSync(
 *   Effect.flip(DataFrameCsv.decode(Stream.make("votes\n12\nmany\n"), { votes: DataFrameCsv.number(DType.u32) })),
 * )
 * console.log(error._tag === "DataFrameCsvError" && error.issues[0])
 * // → { record: 3, column: 'votes', cell: 'many', message: 'Expected a number' }
 * ```
 *
 * @category errors
 * @since 0.6.0
 */
export class DataFrameCsvError extends Schema.TaggedError<
  DataFrameCsvError,
  { readonly brand: unique symbol }
>()("DataFrameCsvError", { issues: Schema.Array(CsvIssue), total: Schema.Int }) {
  override get message(): string {
    const shown = Array.map(this.issues, (issue) => {
      const what = issue.cell === "" ? "" : ` ("${issue.cell}")`;
      return `record ${issue.record}, ${issue.column}${what}: ${issue.message}`;
    });
    const more =
      this.total > this.issues.length ? [`and ${this.total - this.issues.length} more`] : [];
    const count = `${this.total} bad CSV cell${this.total === 1 ? "" : "s"}`;
    return [count, ...shown, ...more].join("\n  ");
  }
}

/**
 * Options of {@link decode}.
 *
 * @category models
 * @since 0.6.0
 */
export interface DecodeOptions {
  /** A single character; `,` by default. */
  readonly delimiter?: string;
  /** Cells read as null; `[""]` by default. */
  readonly nulls?: ReadonlyArray<string>;
  /** How many issues to keep; 100 by default. */
  readonly maxErrors?: number;
}

interface Builder {
  record: number;
  positions: Option.Option<ReadonlyArray<readonly [string, number]>>;
  readonly values: Readonly<Record<string, Array<Option.Option<Column.Value>>>>;
  readonly issues: Array<CsvIssue>;
  total: number;
}

const reporter = (builder: Builder, maxErrors: number) => (issue: CsvIssue) => {
  builder.total++;
  if (builder.issues.length < maxErrors) builder.issues.push(issue);
};

const header = (
  builder: Builder,
  fields: Readonly<Record<string, Field>>,
  names: Csv.Row,
  report: (issue: CsvIssue) => void,
): void => {
  const positions = Array.map(Record.keys(fields), (name) => [name, names.indexOf(name)] as const);
  Array.forEach(positions, ([name, position]) => {
    if (position < 0) {
      report({ record: builder.record, column: name, cell: "", message: "is not in the header" });
    }
  });
  builder.positions = Option.some(positions);
};

const row = (
  builder: Builder,
  fields: Readonly<Record<string, Field>>,
  positions: ReadonlyArray<readonly [string, number]>,
  cells: Csv.Row,
  nulls: ReadonlyArray<string>,
  report: (issue: CsvIssue) => void,
): void => {
  const record = builder.record;
  Array.forEach(positions, ([name, position]) => {
    const field = fields[name];
    const out = builder.values[name];
    if (field === undefined || out === undefined || position < 0) return;
    const text = cells[position];
    if (text === undefined) {
      report({ record, column: name, cell: "", message: `the record has ${cells.length} cells` });
      out.push(Option.none());
      return;
    }
    if (nulls.includes(text)) {
      if (!field.nullable) report({ record, column: name, cell: text, message: "is required" });
      out.push(Option.none());
      return;
    }
    Result.match(field.decode(text), {
      onSuccess: (value) => out.push(Option.some(value)),
      onFailure: (message) => {
        report({ record, column: name, cell: text, message });
        out.push(Option.none());
      },
    });
  });
};

/** A blank line: one empty cell. */
const isBlank = (cells: Csv.Row): boolean => cells.length === 1 && cells[0] === "";

const build = (
  fields: Readonly<Record<string, Field>>,
  values: Readonly<Record<string, ReadonlyArray<Option.Option<Column.Value>>>>,
): DataFrame.DataFrame =>
  DataFrame.make(
    Record.map(fields, (field, name) => {
      const cells = values[name] ?? [];
      if (field.type === "categorical") {
        return Column.categorical(
          Array.map(cells, (option) => Option.filter(option, Predicate.isString)),
          Option.match(field.categories, {
            onNone: () => ({}),
            onSome: (categories) => ({ categories }),
          }),
        );
      }
      return Column.fromOptions(
        field.type,
        Array.map(cells, (option) =>
          Option.filter(option, (value): value is number | boolean => !Predicate.isString(value)),
        ),
      );
    }),
  );

/**
 * A frame from CSV text whose first record is a header naming the columns.
 * Each of `fields` must be in the header (other columns are ignored), and
 * every cell must decode with its field; otherwise the decode fails with a
 * `DataFrameCsvError` listing the bad cells. Blank lines are skipped.
 *
 * @example
 * ```ts
 * import { Effect, Stream } from "effect"
 * import * as DataFrameCsv from "@thomasfosterau/effect-ext/DataFrameCsv"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * // Chunks may split a record anywhere, even inside quotes.
 * const chunks = Stream.make('name,votes\n"Smith, J', '",12\nJones,7\n')
 * const frame = Effect.runSync(
 *   DataFrameCsv.decode(chunks, { name: DataFrameCsv.categorical(), votes: DataFrameCsv.number(DType.u32) }),
 * )
 * console.log(frame.length)
 * // → 2
 * ```
 *
 * @category decoding
 * @since 0.6.0
 */
export const decode = <E, R>(
  input: Stream.Stream<string, E, R>,
  fields: Readonly<Record<string, Field>>,
  options?: DecodeOptions,
): Effect.Effect<DataFrame.DataFrame, E | Csv.CsvError | DataFrameCsvError, R> => {
  const nulls = options?.nulls ?? [""];
  const maxErrors = options?.maxErrors ?? 100;
  return input.pipe(
    Stream.pipeThroughChannel(Csv.decodeString<E>({ delimiter: options?.delimiter ?? "," })),
    Stream.runFold(
      (): Builder => ({
        record: 0,
        positions: Option.none(),
        values: Record.map(fields, () => []),
        issues: [],
        total: 0,
      }),
      (builder, cells) => {
        builder.record++;
        const report = reporter(builder, maxErrors);
        Option.match(builder.positions, {
          onNone: () => header(builder, fields, cells, report),
          onSome: (positions) => {
            if (!isBlank(cells)) row(builder, fields, positions, cells, nulls, report);
          },
        });
        return builder;
      },
    ),
    Effect.flatMap((builder) =>
      builder.total > 0
        ? Effect.fail(new DataFrameCsvError({ issues: builder.issues, total: builder.total }))
        : Effect.succeed(build(fields, builder.values)),
    ),
  );
};

const cell = (value: Option.Option<Column.Value>): string =>
  Option.match(value, { onNone: () => "", onSome: globalThis.String });

/**
 * A frame as CSV text: a header, then a record per row, each ending with
 * `\n`. Nulls are empty cells.
 *
 * @example
 * ```ts
 * import { Effect, Stream } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DataFrameCsv from "@thomasfosterau/effect-ext/DataFrameCsv"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * const df = DataFrame.make({ name: Column.categorical(["Smith, J"]), votes: Column.fromIterable(DType.u32, [12]) })
 * console.log(Effect.runSync(Stream.mkString(DataFrameCsv.encode(df))))
 * // → name,votes
 * //   "Smith, J",12
 * ```
 *
 * @category encoding
 * @since 0.6.0
 */
export const encode = (
  self: DataFrame.DataFrame,
  options?: { readonly delimiter?: string },
): Stream.Stream<string> => {
  const columns = Array.map(self.names, (name) => Column.toArray(DataFrame.column(self, name)));
  return Stream.concat(
    Stream.make(self.names),
    Stream.map(Stream.range(0, self.length - 1), (index) =>
      Array.map(columns, (values) => cell(values[index] ?? Option.none())),
    ),
  ).pipe(
    Stream.pipeThroughChannel(
      Csv.encodeString({ delimiter: options?.delimiter ?? ",", newline: "\n" }),
    ),
  );
};
