import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Column from "@thomasfosterau/effect-ext/Column";
import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame";
import * as DataFrameCsv from "@thomasfosterau/effect-ext/DataFrameCsv";
import * as DType from "@thomasfosterau/effect-ext/DType";

const some = Option.some;
const none = Option.none();

const fields = {
  name: DataFrameCsv.categorical(),
  votes: DataFrameCsv.number(DType.u32),
  share: DataFrameCsv.number(DType.f64),
  elected: DataFrameCsv.boolean(),
};

const text = [
  "name,votes,share,elected,ignored",
  '"Smith, J",1200,0.5,true,x',
  '"Line\r\nbreak ""quoted""",,NaN,0,y',
  "Jones,7,,FALSE,z",
  "",
].join("\r\n");

const expected = [
  { name: some("Smith, J"), votes: some(1200), share: some(0.5), elected: some(true) },
  {
    name: some('Line\r\nbreak "quoted"'),
    votes: none,
    share: some(Number.NaN),
    elected: some(false),
  },
  { name: some("Jones"), votes: some(7), share: none, elected: some(false) },
];

/** `text` cut into chunks of `size` characters. */
const chunks = (input: string, size: number) =>
  Stream.fromIterable(
    Array.map(Array.range(0, Math.ceil(input.length / size) - 1), (position) =>
      input.slice(position * size, (position + 1) * size),
    ),
  );

const decode = (input: string, options?: DataFrameCsv.DecodeOptions) =>
  DataFrameCsv.decode(Stream.make(input), fields, options);

/** The cell issues an input fails with; any other failure is a defect. */
const issuesOf = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>) =>
  Effect.flip(effect).pipe(
    Effect.filterOrElse(
      (error): error is Extract<E, DataFrameCsv.DataFrameCsvError> =>
        error instanceof DataFrameCsv.DataFrameCsvError,
      Effect.die,
    ),
  );

describe("DataFrameCsv", () => {
  it.effect("decodes quotes, embedded line breaks and nulls", () =>
    Effect.gen(function* () {
      const frame = yield* decode(text);
      expect(frame.names).toEqual(["name", "votes", "share", "elected"]);
      expect(DataFrame.toRows(frame)).toEqual(expected);
    }),
  );

  it.effect("decodes the same however the input is chunked", () =>
    Effect.gen(function* () {
      const frames = yield* Effect.forEach(
        Array.range(1, text.length),
        (size) => DataFrameCsv.decode(chunks(text, size), fields),
        { concurrency: 1 },
      );
      expect(Array.map(frames, DataFrame.toRows)).toEqual(Array.map(frames, () => expected));
    }),
  );

  it.effect("reports every bad cell with its line and column", () =>
    Effect.gen(function* () {
      const bad = [
        "name,votes,share,elected",
        "a,12,0.1,true",
        "b,-1,0.2,maybe",
        '"multi',
        'line",1.5,x,1',
        "c,4",
      ].join("\n");
      const error = yield* issuesOf(decode(bad));
      expect(Array.map(error.issues, ({ record, column }) => `${record}:${column}`)).toEqual([
        "3:votes",
        "3:elected",
        "4:votes",
        "4:share",
        "5:share",
        "5:elected",
      ]);
      expect(error.issues[0]?.message).toBe("Expected a value between 0 and 4294967295");
      expect(error.issues[3]).toEqual({
        record: 4,
        column: "share",
        cell: "x",
        message: "Expected a number",
      });
      expect(error.issues[4]?.message).toBe("the record has 2 cells");
      expect(error.message.split("\n").slice(0, 2)).toEqual([
        "6 bad CSV cells",
        '  record 3, votes ("-1"): Expected a value between 0 and 4294967295',
      ]);
      const capped = yield* issuesOf(decode(bad, { maxErrors: 2 }));
      expect([capped.issues.length, capped.total]).toEqual([2, 6]);
      expect(capped.message).toContain("and 4 more");
    }),
  );

  it.effect("reports a missing header column and a required null, and fails on malformed CSV", () =>
    Effect.gen(function* () {
      const missing = yield* issuesOf(decode("name,votes,share\na,1,2\n"));
      expect(missing.issues).toEqual([
        { record: 1, column: "elected", cell: "", message: "is not in the header" },
      ]);
      const required = yield* issuesOf(
        DataFrameCsv.decode(Stream.make("votes\n\n1\n,\n"), {
          votes: DataFrameCsv.number(DType.i32, { nullable: false }),
        }),
      );
      expect(required.issues).toEqual([
        { record: 4, column: "votes", cell: "", message: "is required" },
      ]);
      const open = yield* Effect.flip(decode('name,votes,share,elected\n"oops,1,2,true'));
      expect(open._tag).toBe("CsvError");
    }),
  );

  it.effect("checks integers against their type's range and given categories", () =>
    Effect.gen(function* () {
      const error = yield* issuesOf(
        DataFrameCsv.decode(Stream.make("n,party\n256,ALP\n1.5,GRN\n"), {
          n: DataFrameCsv.number(DType.u8),
          party: DataFrameCsv.categorical({ categories: ["LIB", "ALP"] }),
        }),
      );
      expect(Array.map(error.issues, ({ record, column }) => `${record}:${column}`)).toEqual([
        "2:n",
        "3:n",
        "3:party",
      ]);
      const frame = yield* DataFrameCsv.decode(Stream.make("party\nALP\n"), {
        party: DataFrameCsv.categorical({ categories: ["LIB", "ALP"] }),
      });
      const party = DataFrame.column(frame, "party");
      expect(Predicate.isTagged(party, "Categorical") && party.categories).toEqual(["LIB", "ALP"]);
    }),
  );

  it.effect("takes a custom schema, delimiter and null markers", () =>
    Effect.gen(function* () {
      const share = DataFrameCsv.number(DType.f64, {
        schema: Schema.FiniteFromString.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
      });
      const frame = yield* DataFrameCsv.decode(
        Stream.make("share;flag\n0.5;NA\nNA;1\n"),
        { share, flag: DataFrameCsv.boolean() },
        {
          delimiter: ";",
          nulls: ["NA"],
        },
      );
      expect(DataFrame.toRows(frame)).toEqual([
        { share: some(0.5), flag: none },
        { share: none, flag: some(true) },
      ]);
      const error = yield* issuesOf(DataFrameCsv.decode(Stream.make("share\n1.5\n"), { share }));
      expect(error.issues[0]?.record).toBe(2);
    }),
  );

  it.effect("encodes a frame that decodes back to itself", () =>
    Effect.gen(function* () {
      const frame = yield* decode(text);
      const csv = yield* Stream.mkString(DataFrameCsv.encode(frame));
      expect(csv).toBe(
        'name,votes,share,elected\n"Smith, J",1200,0.5,true\n"Line\r\nbreak ""quoted""",,NaN,false\nJones,7,,false\n',
      );
      const back = yield* DataFrameCsv.decode(DataFrameCsv.encode(frame), fields);
      expect(DataFrame.toRows(back)).toEqual(expected);
      const tabs = yield* Stream.mkString(
        DataFrameCsv.encode(DataFrame.make({ "a\tb": Column.categorical(["x\ty"]) }), {
          delimiter: "\t",
        }),
      );
      expect(tabs).toBe('"a\tb"\n"x\ty"\n');
      expect(yield* Stream.runCollect(DataFrameCsv.encode(DataFrame.make({})))).toEqual(["\n"]);
    }),
  );
});
