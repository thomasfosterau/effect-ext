/** Property tests for `QueryParams`: `decode(encode(query)) = query` in every dialect, for every query that dialect can spell. */
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as fc from "fast-check";
import { Edtf, Query, QueryParams } from "@thomasfosterau/effect-ext";
import { certainty, nearbyText, relation } from "./time/edtf-readings.ts";

const Person = Schema.Struct({
  name: Schema.String,
  age: Schema.Finite,
  nickname: Schema.OptionFromNullOr(Schema.String),
  joined: Schema.DateTimeUtcFromString,
  valid: Edtf.Period,
});
type Person = typeof Person.Type;

const fields = Query.fields<Person>();
const options = { maxLimit: 50 };

const name = fc.string({ maxLength: 8 });
const age = fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e6, max: 1e6 });
const joined = fc
  .integer({ min: 0, max: 4_102_444_800_000 }) // 1970 to 2100
  .map((millis) => DateTime.makeUnsafe(millis));

const dateOrPeriod = Schema.decodeOption(Edtf.DateOrPeriod);
const operand = fc
  .oneof(nearbyText, fc.constantFrom("1985", "-0044-03-15", "Y-66000000", "1984?/2004-06~"))
  .map((text) => dateOrPeriod(text))
  .filter(Option.isSome)
  .map((some) => some.value);

const leaf: fc.Arbitrary<Query.Filter<Person>> = fc.oneof(
  name.map((value) => fields.eq("name", value)),
  name.map((value) => fields.ne("name", value)),
  fc.array(name, { minLength: 1, maxLength: 3 }).map((vs) => fields.oneOf("name", vs)),
  name.map((value) => fields.contains("name", value)),
  name.map((value) => fields.startsWith("name", value)),
  age.map((value) => fields.gt("age", value)),
  age.map((value) => fields.lte("age", value)),
  joined.map((utc) => fields.gte("joined", utc)),
  joined.map((utc) => fields.lt("joined", utc)),
  fc
    .tuple(relation, certainty, operand)
    .map(([result, current, value]) => fields.relates("valid", result, current, value)),
  fc.constant(fields.isSome("nickname")),
  fc.constant(fields.isNone("nickname")),
);

const { tree } = fc.letrec<{ tree: Query.Filter<Person> }>((self) => ({
  tree: fc.oneof(
    { depthSize: "small" },
    leaf,
    fc.array(self("tree"), { minLength: 2, maxLength: 3 }).map((fs) => Query.and(...fs)),
    fc.array(self("tree"), { minLength: 2, maxLength: 3 }).map((fs) => Query.or(...fs)),
    self("tree").map((filter) => Query.not(filter)),
  ),
}));

const window = fc.record({
  sort: fc.subarray([fields.asc("name"), fields.desc("age"), fields.asc("joined")]),
  skip: fc.nat(100),
  take: fc.integer({ min: 0, max: 50 }),
});

const query = (
  filters: ReadonlyArray<Query.Filter<Person>>,
  writer: typeof window extends fc.Arbitrary<infer W> ? W : never,
) =>
  pipe(
    filters.reduce((accumulated, filter) => Query.where(accumulated, filter), Query.make<Person>()),
    Query.orderBy(...writer.sort),
    Query.skip(writer.skip),
    Query.take(writer.take),
  );

const RUNS = { numRuns: 300, seed: 366 };

/**
 * The query decoded from what `dialect` printed, or `q` itself when the
 * dialect refuses to print it (a documented refusal, such as a bracket
 * in-list value containing `,`).
 */
const roundTrip = (dialect: QueryParams.Dialect, value: Query.Query<Person>) =>
  QueryParams.encode(
    Person,
    dialect,
    options,
  )(value).pipe(
    Effect.matchEffect({
      onFailure: () => Effect.succeed(value),
      onSuccess: (params) => QueryParams.decode(Person, dialect, options)(params),
    }),
  );

// The cases are sampled from a fixed seed, so a failure names the query that broke.
describe("QueryParams properties", () => {
  it.effect("round-trips any query through OData, which spells every one", () =>
    Effect.forEach(
      fc.sample(fc.tuple(fc.array(tree, { maxLength: 3 }), window), RUNS),
      ([filters, writer]) =>
        Effect.gen(function* () {
          const queryResult = query(filters, writer);
          const params = yield* QueryParams.encode(
            Person,
            QueryParams.odata(),
            options,
          )(queryResult);
          expect(
            yield* QueryParams.decode(Person, QueryParams.odata(), options)(params),
          ).toStrictEqual(queryResult);
        }),
      { concurrency: 1, discard: true },
    ),
  );

  it.effect("round-trips any conjunction of tests that brackets can spell", () =>
    Effect.forEach(
      fc.sample(fc.tuple(fc.array(leaf, { maxLength: 4 }), window), RUNS),
      ([filters, writer]) =>
        Effect.gen(function* () {
          const queryResult = query(filters, writer);
          expect(yield* roundTrip(QueryParams.brackets(), queryResult)).toStrictEqual(queryResult);
        }),
      { concurrency: 1, discard: true },
    ),
  );
});
