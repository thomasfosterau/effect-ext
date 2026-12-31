/**
 * @copyright Thomas Foster
 *
 * `Query`: the filter combinators' simplifications, the in-memory evaluator
 * (every operator, `Option` and date fields, mismatched kinds, nested paths
 * and `Exists`), sorting and windowing, the wire codecs, and a toy SQL
 * compiler that shows a backend can walk the same tree.
 *
 * @module tests/Query
 */

import { describe, expect, it } from "vite-plus/test";
import { pipe } from "effect/Function";
import * as Array from "effect/Array";
import * as Chunk from "effect/Chunk";
import * as DateTime from "effect/DateTime";
import * as Exit from "effect/Exit";
import * as Iterable from "effect/Iterable";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as fc from "fast-check";
import { Edtf, Query } from "@thomasfosterau/effect-ext";
import { certainty, nearbyText, relatesByReadings, relation } from "./time/edtf-readings.ts";

const Person = Schema.Struct({
  name: Schema.String,
  age: Schema.Finite,
  nickname: Schema.Option(Schema.String),
  joined: Schema.DateTimeUtc,
});
type Person = typeof Person.Type;

const at = (iso: string): DateTime.Utc => DateTime.makeUnsafe(iso);

const ada: Person = {
  name: "Ada",
  age: 36,
  nickname: Option.some("Countess"),
  joined: at("2020-01-01T00:00:00Z"),
};
const bo: Person = {
  name: "Bo",
  age: 12,
  nickname: Option.none(),
  joined: at("2023-06-01T00:00:00Z"),
};
const cy: Person = {
  name: "Cy",
  age: 70,
  nickname: Option.some("Prof"),
  joined: at("2021-03-15T00:00:00Z"),
};
const di: Person = {
  name: "Di",
  age: 36,
  nickname: Option.none(),
  joined: at("2022-01-01T00:00:00Z"),
};
const people = [ada, bo, cy, di];

const firstFields = Query.fields<Person>();
const names = (rows: ReadonlyArray<Person>) => Array.map(rows, (row) => row.name);
const filtered = (filter: Query.Filter<Person>) =>
  names(Query.run(Query.where(Query.make<Person>(), filter), people));

describe("combinators", () => {
  it("and drops All, flattens nested Ands and unwraps a single child", () => {
    const firstFilter = firstFields.gt("age", 1);
    const secondFilter = firstFields.lt("age", 50);
    expect(Query.and()).toStrictEqual(Query.all);
    expect(Query.and(Query.all, firstFilter)).toStrictEqual(firstFilter);
    expect(Query.and(Query.and(firstFilter, secondFilter), firstFilter)).toStrictEqual({
      _tag: "And",
      filters: [firstFilter, secondFilter, firstFilter],
    });
  });

  it("or flattens nested Ors; or() matches nothing", () => {
    const firstFilter = firstFields.eq("name", "Ada");
    const secondFilter = firstFields.eq("name", "Bo");
    expect(Query.or(firstFilter)).toStrictEqual(firstFilter);
    expect(Query.or(Query.or(firstFilter, secondFilter), firstFilter)).toStrictEqual({
      _tag: "Or",
      filters: [firstFilter, secondFilter, firstFilter],
    });
    expect(filtered(Query.or())).toStrictEqual([]);
  });

  it("not removes a double negation", () => {
    const filter = firstFields.eq("name", "Ada");
    expect(Query.not(Query.not(filter))).toStrictEqual(filter);
    expect(filtered(Query.not(filter))).toStrictEqual(["Bo", "Cy", "Di"]);
  });

  it("where ands onto the existing filter", () => {
    const query = pipe(
      Query.make<Person>(),
      Query.where(firstFields.gte("age", 18)),
      Query.where(firstFields.lt("age", 50)),
    );
    expect(names(Query.run(query, people))).toStrictEqual(["Ada", "Di"]);
  });
});

describe("evaluation", () => {
  it("compares numbers with every ordering operator", () => {
    expect(filtered(firstFields.eq("age", 36))).toStrictEqual(["Ada", "Di"]);
    expect(filtered(firstFields.ne("age", 36))).toStrictEqual(["Bo", "Cy"]);
    expect(filtered(firstFields.lt("age", 36))).toStrictEqual(["Bo"]);
    expect(filtered(firstFields.lte("age", 36))).toStrictEqual(["Ada", "Bo", "Di"]);
    expect(filtered(firstFields.gt("age", 36))).toStrictEqual(["Cy"]);
    expect(filtered(firstFields.gte("age", 36))).toStrictEqual(["Ada", "Cy", "Di"]);
  });

  it("matches membership with oneOf, by Equal.equals", () => {
    expect(filtered(firstFields.oneOf("name", ["Bo", "Cy", "Zed"]))).toStrictEqual(["Bo", "Cy"]);
    expect(filtered(firstFields.oneOf("name", []))).toStrictEqual([]);
    expect(filtered(firstFields.oneOf("nickname", ["Prof", "Zed"]))).toStrictEqual(["Cy"]);
  });

  it("tests text, looking inside an Option and skipping None", () => {
    expect(filtered(firstFields.contains("name", "y"))).toStrictEqual(["Cy"]);
    expect(filtered(firstFields.startsWith("nickname", "Co"))).toStrictEqual(["Ada"]);
    expect(filtered(firstFields.endsWith("nickname", "f"))).toStrictEqual(["Cy"]);
  });

  it("compares an Option field by its inner value, as SQL compares a nullable column", () => {
    expect(filtered(firstFields.gte("nickname", "P"))).toStrictEqual(["Cy"]);
    expect(filtered(firstFields.lt("nickname", "zzz"))).toStrictEqual(["Ada", "Cy"]);
    expect(filtered(firstFields.eq("nickname", "Prof"))).toStrictEqual(["Cy"]);
    // None is NULL: not even `ne` matches it.
    expect(filtered(firstFields.ne("nickname", "Prof"))).toStrictEqual(["Ada"]);
  });

  it("tests presence with isSome / isNone", () => {
    expect(filtered(firstFields.isSome("nickname"))).toStrictEqual(["Ada", "Cy"]);
    expect(filtered(firstFields.isNone("nickname"))).toStrictEqual(["Bo", "Di"]);
  });

  it("orders and equates DateTimes", () => {
    expect(filtered(firstFields.gte("joined", at("2022-01-01T00:00:00Z")))).toStrictEqual([
      "Bo",
      "Di",
    ]);
    expect(filtered(firstFields.eq("joined", at("2020-01-01T00:00:00Z")))).toStrictEqual(["Ada"]);
  });

  it("orders and equates bigints and booleans", () => {
    interface Row {
      readonly big: bigint;
      readonly flag: boolean;
    }
    const fields = Query.fields<Row>();
    const rows: ReadonlyArray<Row> = [
      { big: 1n, flag: false },
      { big: 5n, flag: true },
    ];
    const count = (filter: Query.Filter<Row>) =>
      Query.run(Query.where(Query.make<Row>(), filter), rows).length;
    expect(count(fields.eq("big", 5n))).toBe(1);
    expect(count(fields.gte("big", 1n))).toBe(2);
    expect(count(fields.gt("flag", false))).toBe(1);
  });

  it("never matches an ordering between different kinds, or a missing field", () => {
    // A decoded filter is untyped data; a mismatch is a miss, not a throw.
    const mismatched: Query.Filter<Person> = {
      _tag: "Compare",
      field: "age",
      op: "gt",
      value: "1",
    };
    const missing: Query.Filter<Person> = { _tag: "Compare", field: "height", op: "gt", value: 1 };
    const onNumber: Query.Filter<Person> = {
      _tag: "Text",
      field: "age",
      op: "contains",
      value: "3",
    };
    expect(filtered(mismatched)).toStrictEqual([]);
    expect(filtered(missing)).toStrictEqual([]);
    expect(filtered(onNumber)).toStrictEqual([]);
  });

  it("reads own properties only, never the prototype chain", () => {
    const viaPrototype: Query.Filter<Person> = {
      _tag: "Compare",
      field: "constructor",
      op: "eq",
      value: Object,
    };
    expect(filtered(viaPrototype)).toStrictEqual([]);
    expect(Query.toPredicate(firstFields.eq("age", 1))(Object.create({ age: 1 }))).toBe(false);
  });
});

// A concept scheme: concepts with an optional nested label, embedded notes
// and, by id, the concepts narrower than them.
interface Note {
  readonly text: string;
  readonly author: Option.Option<{ readonly name: string }>;
}
interface Concept {
  readonly id: string;
  readonly label: { readonly en: string; readonly alt: Option.Option<{ readonly en: string }> };
  readonly notes: ReadonlyArray<Note>;
  readonly broader: Option.Option<string>;
}
const concepts: ReadonlyArray<Concept> = [
  {
    id: "animal",
    label: { en: "Animal", alt: Option.none() },
    notes: [{ text: "Living things that move", author: Option.some({ name: "Ada" }) }],
    broader: Option.none(),
  },
  {
    id: "cat",
    label: { en: "Cat", alt: Option.some({ en: "Feline" }) },
    notes: [],
    broader: Option.some("animal"),
  },
  {
    id: "kitten",
    label: { en: "Kitten", alt: Option.none() },
    notes: [{ text: "A young cat", author: Option.none() }],
    broader: Option.some("cat"),
  },
];
const secondFields = Query.fields<Concept>();
const thirdFields = Query.fields<Note>();
const narrower: Query.Resolver = (relationship, record) =>
  relationship === "narrower"
    ? Array.filter(concepts, (each) =>
        Option.exists(
          each.broader,
          (id) => Predicate.hasProperty(record, "id") && record.id === id,
        ),
      )
    : Query.embedded(relationship, record);
const narrowerThan = (filter: Query.Filter<Concept>) => Query.exists("narrower", filter);
const ids = (filter: Query.Filter<Concept>) =>
  Array.map(
    Query.run(Query.where(Query.make<Concept>(), filter), concepts, { resolve: narrower }),
    (concept) => concept.id,
  );

describe("paths and relationships", () => {
  it("reads a dotted path through nested structs and Options", () => {
    expect(ids(secondFields.eq("label.en", "Cat"))).toStrictEqual(["cat"]);
    expect(ids(secondFields.startsWith("label.alt.en", "Fel"))).toStrictEqual(["cat"]);
    // A None on the way is NULL: nothing matches, not even `ne`.
    expect(ids(secondFields.ne("label.alt.en", "Feline"))).toStrictEqual([]);
    expect(ids(secondFields.isSome("label.alt"))).toStrictEqual(["cat"]);
    expect(ids(secondFields.oneOf("label.en", ["Cat", "Kitten"]))).toStrictEqual(["cat", "kitten"]);
  });

  it("sorts by a dotted path", () => {
    const query = pipe(Query.make<Concept>(), Query.orderBy(secondFields.desc("label.en")));
    expect(Array.map(Query.run(query, concepts), (concept) => concept.id)).toStrictEqual([
      "kitten",
      "cat",
      "animal",
    ]);
  });

  it("matches Exists over embedded records when any one of them matches", () => {
    expect(ids(secondFields.exists("notes", thirdFields.contains("text", "cat")))).toStrictEqual([
      "kitten",
    ]);
    expect(ids(secondFields.exists("notes", Query.all))).toStrictEqual(["animal", "kitten"]);
    expect(ids(Query.not(secondFields.exists("notes", Query.all)))).toStrictEqual(["cat"]);
    expect(ids(secondFields.exists("notes", thirdFields.eq("author.name", "Ada")))).toStrictEqual([
      "animal",
    ]);
  });

  it("reads an embedded Option or struct as at most one related record", () => {
    const label = Query.fields<Concept["label"]>();
    const alt = Query.fields<{ readonly en: string }>();
    expect(
      ids(secondFields.exists("label", label.exists("alt", alt.eq("en", "Feline")))),
    ).toStrictEqual(["cat"]);
    expect(ids(Query.exists("missing", Query.all))).toStrictEqual([]);
  });

  it("finds related records through a resolver, and nests across one relationship", () => {
    expect(ids(narrowerThan(secondFields.eq("id", "kitten")))).toStrictEqual(["cat"]);
    // Two levels down: concepts with a narrower concept that has a narrower one.
    expect(ids(narrowerThan(narrowerThan(Query.all)))).toStrictEqual(["animal"]);
    // "This concept, or anything narrower, has a note mentioning a cat."
    const mentionsCat = secondFields.exists("notes", thirdFields.contains("text", "cat"));
    expect(ids(Query.or(mentionsCat, narrowerThan(mentionsCat)))).toStrictEqual(["cat", "kitten"]);
  });

  it("stops at the first related record that matches", () => {
    const seen: Array<string> = [];
    const resolve: Query.Resolver = () =>
      Iterable.map(["a", "b", "c"], (id) => {
        seen.push(id);
        return { id };
      });
    const hit = Query.toPredicate(Query.exists("rel", secondFields.eq("id", "b")), { resolve });
    expect(hit({})).toBe(true);
    expect(seen).toStrictEqual(["a", "b"]);
  });
});

describe("sorting and windowing", () => {
  it("sorts by keys in order, each breaking the ties of the ones before", () => {
    const query = pipe(
      Query.make<Person>(),
      Query.orderBy(firstFields.desc("age")),
      Query.orderBy(firstFields.asc("name")),
    );
    expect(names(Query.run(query, people))).toStrictEqual(["Cy", "Ada", "Di", "Bo"]);
  });

  it("keeps input order when no key is given, and is stable on ties", () => {
    expect(names(Query.run(Query.make<Person>(), people))).toStrictEqual(["Ada", "Bo", "Cy", "Di"]);
    const query = pipe(Query.make<Person>(), Query.orderBy(firstFields.asc("age")));
    expect(names(Query.run(query, people))).toStrictEqual(["Bo", "Ada", "Di", "Cy"]);
  });

  it("sorts None before Some ascending and after it descending", () => {
    const asc = pipe(Query.make<Person>(), Query.orderBy(firstFields.asc("nickname")));
    const desc = pipe(Query.make<Person>(), Query.orderBy(firstFields.desc("nickname")));
    expect(names(Query.run(asc, people))).toStrictEqual(["Bo", "Di", "Ada", "Cy"]);
    expect(names(Query.run(desc, people))).toStrictEqual(["Cy", "Ada", "Bo", "Di"]);
  });

  it("ties values of different kinds, keeping their input order", () => {
    type Row = { readonly v: number | string };
    const rows: ReadonlyArray<Row> = [{ v: "a" }, { v: 1 }];
    const fields = Query.fields<Row>();
    expect(Query.run(Query.orderBy(fields.asc("v"))(Query.make<Row>()), rows)).toStrictEqual(rows);
    expect(Query.run(Query.orderBy(fields.desc("v"))(Query.make<Row>()), rows)).toStrictEqual(rows);
  });

  it("sorts DateTimes", () => {
    const query = pipe(Query.make<Person>(), Query.orderBy(firstFields.asc("joined")));
    expect(names(Query.run(query, people))).toStrictEqual(["Ada", "Cy", "Di", "Bo"]);
  });

  it("composes skip and take the way chained LINQ Skip / Take do", () => {
    const xs = [1, 2, 3, 4, 5, 6];
    const run = (...steps: ReadonlyArray<(q: Query.Query<number>) => Query.Query<number>>) =>
      Query.run(
        Array.reduce(steps, Query.make<number>(), (accumulated, step) => step(accumulated)),
        xs,
      );
    expect(run(Query.skip(2))).toStrictEqual([3, 4, 5, 6]);
    expect(run(Query.take(2))).toStrictEqual([1, 2]);
    expect(run(Query.skip(1), Query.skip(1), Query.take(2))).toStrictEqual([3, 4]);
    // Skipping inside a window shrinks it: Take(4).Skip(1) is [2, 3, 4].
    expect(run(Query.take(4), Query.skip(1))).toStrictEqual([2, 3, 4]);
    expect(run(Query.take(2), Query.skip(5))).toStrictEqual([]);
    expect(run(Query.take(5), Query.take(2), Query.take(4))).toStrictEqual([1, 2]);
  });

  it("truncates negative, fractional and non-finite counts", () => {
    expect(Query.skip(Query.make<number>(), -3).offset).toBe(0);
    expect(Query.skip(Query.make<number>(), 2.9).offset).toBe(2);
    expect(Query.take(Query.make<number>(), Number.NaN).limit).toStrictEqual(Option.some(0));
  });

  it("runs over any iterable, data-first or data-last", () => {
    const query = Query.where(Query.make<Person>(), firstFields.gt("age", 30));
    expect(names(pipe(query, Query.run(Chunk.fromIterable(people))))).toStrictEqual([
      "Ada",
      "Cy",
      "Di",
    ]);
  });
});

describe("FilterFor", () => {
  const PersonFilter = Query.FilterFor(Person);
  const decode = Schema.decodeUnknownExit(PersonFilter);
  const Json = Schema.fromJsonString(PersonFilter);

  it("decodes a nested tree, each value through its field's JSON codec", () => {
    const filter = Schema.decodeSync(PersonFilter)({
      _tag: "And",
      filters: [
        { _tag: "Compare", field: "joined", op: "lt", value: "2022-06-01T00:00:00Z" },
        { _tag: "Not", filter: { _tag: "In", field: "name", values: ["Cy"] } },
        {
          _tag: "Compare",
          field: "nickname",
          op: "eq",
          value: "Countess",
        },
      ],
    });
    expect(filtered(filter)).toStrictEqual(["Ada"]);
  });

  it("rejects an unknown field, a value of the wrong type and an unknown operator", () => {
    expect(Exit.isFailure(decode({ _tag: "Compare", field: "email", op: "eq", value: "x" }))).toBe(
      true,
    );
    expect(Exit.isFailure(decode({ _tag: "Compare", field: "age", op: "eq", value: "36" }))).toBe(
      true,
    );
    expect(Exit.isFailure(decode({ _tag: "Compare", field: "age", op: "like", value: 36 }))).toBe(
      true,
    );
    expect(Exit.isFailure(decode({ _tag: "Or", filters: [{ _tag: "Nope" }] }))).toBe(true);
  });

  it("round-trips a built filter through its wire form", () => {
    const filter = Query.and(
      firstFields.gte("joined", at("2021-01-01T00:00:00Z")),
      Query.or(firstFields.contains("name", "a"), firstFields.isSome("nickname")),
      Query.all,
    );
    const text = Schema.encodeSync(Json)(filter);
    expect(text).toContain('"value":"2021-01-01T00:00:00.000Z"');
    expect(filtered(Schema.decodeSync(Json)(text))).toStrictEqual(filtered(filter));
  });
});

describe("FilterFor with paths and relationships", () => {
  const Label = Schema.Struct({
    en: Schema.String,
    alt: Schema.Option(Schema.Struct({ en: Schema.String })),
  });
  const NoteRow = Schema.Struct({ text: Schema.String });
  const ConceptRow = Schema.Struct({ id: Schema.String, label: Label });
  const conceptRelationships: Query.Relationships = {
    notes: { schema: NoteRow },
    narrower: { schema: ConceptRow, relationships: () => conceptRelationships },
  };
  const ConceptFilter = Query.FilterFor(ConceptRow, { relationships: conceptRelationships });
  const decode = Schema.decodeUnknownExit(ConceptFilter);

  it("accepts every path into nested structs, Options of them included", () => {
    const filter = Query.and(
      secondFields.eq("label.en", "Cat"),
      secondFields.contains("label.alt.en", "e"),
      secondFields.isSome("label.alt"),
    );
    expect(decode(filter)).toStrictEqual(Exit.succeed(filter));
    expect(
      Exit.isFailure(decode({ _tag: "Compare", field: "label.fr", op: "eq", value: "Chat" })),
    ).toBe(true);
    expect(
      Exit.isFailure(decode({ _tag: "Compare", field: "id.length", op: "eq", value: 3 })),
    ).toBe(true);
  });

  it("checks an Exists's filter against the related schema, recursively", () => {
    const filter = Query.exists(
      "narrower",
      Query.and(
        secondFields.eq("id", "kitten"),
        Query.exists("notes", thirdFields.contains("text", "young")),
      ),
    );
    const Json = Schema.fromJsonString(ConceptFilter);
    expect(Schema.decodeSync(Json)(Schema.encodeSync(Json)(filter))).toStrictEqual(filter);
    expect(decode(Query.exists("narrower", Query.exists("narrower", Query.all)))._tag).toBe(
      "Success",
    );
    // `text` is a note's field, not a concept's; `parents` is no relationship.
    expect(Exit.isFailure(decode(Query.exists("narrower", thirdFields.eq("text", "x"))))).toBe(
      true,
    );
    expect(Exit.isFailure(decode(Query.exists("parents", Query.all)))).toBe(true);
    // Without declared relationships, no Exists decodes.
    expect(
      Exit.isFailure(
        Schema.decodeExit(Query.FilterFor(ConceptRow))(Query.exists("notes", Query.all)),
      ),
    ).toBe(true);
  });

  it("sorts by nested paths", () => {
    const decodeSort = Schema.decodeUnknownExit(Query.SortFor(ConceptRow));
    expect(Exit.isSuccess(decodeSort([{ field: "label.alt.en", direction: "asc" }]))).toBe(true);
    expect(Exit.isFailure(decodeSort([{ field: "label.fr", direction: "asc" }]))).toBe(true);
  });
});

describe("QueryFor", () => {
  it("round-trips a whole query through JSON, with no limit as an absent key", () => {
    const Json = Schema.fromJsonString(Query.QueryFor(Person));
    const query = pipe(
      Query.make<Person>(),
      Query.where(firstFields.isNone("nickname")),
      Query.orderBy(firstFields.desc("joined")),
      Query.skip(1),
    );
    const text = Schema.encodeSync(Json)(query);
    expect(text).not.toContain("limit");
    expect(Schema.decodeSync(Json)(text)).toStrictEqual(query);
    const limited = Query.take(query, 3);
    expect(Schema.decodeSync(Json)(Schema.encodeSync(Json)(limited))).toStrictEqual(limited);
    expect(
      Exit.isFailure(Schema.decodeExit(Json)('{"filter":{"_tag":"All"},"sort":[],"offset":-1}')),
    ).toBe(true);
  });
});

describe("valueSchema", () => {
  it("is a field's own type, or an Option field's inner type", () => {
    expect(Schema.is(Query.valueSchema(Schema.Finite))(1)).toBe(true);
    expect(Schema.is(Query.valueSchema(Schema.Option(Schema.String)))("x")).toBe(true);
    expect(
      Schema.is(Query.valueSchema(Schema.OptionFromNullOr(Schema.String)))(Option.none()),
    ).toBe(false);
  });
});

describe("SortFor", () => {
  const decode = Schema.decodeUnknownExit(Query.SortFor(Person));

  it("decodes sort keys and rejects an unknown field or direction", () => {
    expect(decode([{ field: "age", direction: "desc" }])).toStrictEqual(
      Exit.succeed([{ field: "age", direction: "desc" }]),
    );
    expect(Exit.isFailure(decode([{ field: "email", direction: "asc" }]))).toBe(true);
    expect(Exit.isFailure(decode([{ field: "age", direction: "up" }]))).toBe(true);
  });
});

describe("a backend walks the same tree", () => {
  // A toy compiler to SQL text with positional parameters: what a real
  // backend (effect's `SqlClient`, an index) would do with the `Expr`.
  const toSql = (expr: Query.Expr, params: Array<unknown>): string =>
    Match.valueTags(expr, {
      All: () => "TRUE",
      Compare: (node) => {
        params.push(node.value);
        const op = { eq: "=", ne: "<>", lt: "<", lte: "<=", gt: ">", gte: ">=" }[node.op];
        return `${node.field} ${op} ?`;
      },
      In: (node) => {
        params.push(...node.values);
        return `${node.field} IN (${Array.map(node.values, () => "?").join(", ")})`;
      },
      Text: (node) => {
        params.push(node.value);
        return `${node.field} LIKE ?`;
      },
      Relate: (node) => {
        params.push(node.value);
        return `${node.certainty}_${node.relation}(${node.field}, ?)`;
      },
      Present: (node) => `${node.field} IS NOT NULL`,
      Exists: (node) =>
        `EXISTS (SELECT 1 FROM ${node.relationship} WHERE ${toSql(node.filter, params)})`,
      And: (node) => `(${Array.map(node.filters, (child) => toSql(child, params)).join(" AND ")})`,
      Or: (node) => `(${Array.map(node.filters, (child) => toSql(child, params)).join(" OR ")})`,
      Not: (node) => `NOT ${toSql(node.filter, params)}`,
    });

  it("compiles a filter to SQL", () => {
    const params: Array<unknown> = [];
    const sql = toSql(
      Query.and(firstFields.gte("age", 18), Query.not(firstFields.oneOf("name", ["Bo", "Cy"]))),
      params,
    );
    expect(sql).toBe("(age >= ? AND NOT name IN (?, ?))");
    expect(params).toStrictEqual([18, "Bo", "Cy"]);
  });

  it("compiles an Exists to a correlated subquery", () => {
    const params: Array<unknown> = [];
    expect(toSql(secondFields.exists("notes", thirdFields.contains("text", "cat")), params)).toBe(
      "EXISTS (SELECT 1 FROM notes WHERE text LIKE ?)",
    );
  });
});

describe("date relations", () => {
  const Term = Schema.Struct({ valid: Schema.Option(Edtf.DateOrPeriod) });
  type Term = typeof Term.Type;
  const fields = Query.fields<Term>();
  const dateOrPeriod = Schema.decodeOption(Edtf.DateOrPeriod);
  // Some of the generated periods end before they start: those read as `None`.
  const term = nearbyText.map((text): Term => ({ valid: dateOrPeriod(text) }));
  const operand = term
    .map(({ valid }) => valid)
    .filter(Option.isSome)
    .map((some) => some.value);

  it("selects the records a reading-by-reading reference selects", () => {
    fc.assert(
      fc.property(
        fc.array(term, { maxLength: 4 }),
        relation,
        certainty,
        operand,
        (terms, result, mode, value) => {
          const query = pipe(
            Query.make<Term>(),
            Query.where(fields.relates("valid", result, mode, value)),
          );
          expect(Query.run(query, terms)).toStrictEqual(
            Array.filter(terms, ({ valid }) =>
              Option.exists(valid, (actual) => relatesByReadings(actual, result, mode, value)),
            ),
          );
        },
      ),
    );
  });

  it("matches nothing over a field, or against a value, that is not a date or a period", () => {
    const valid = Schema.decodeSync(Edtf.Period)("1985/1990");
    const relate = {
      _tag: "Relate",
      field: "valid",
      relation: "overlaps",
      certainty: "possibly",
    } as const;
    expect(Query.toPredicate({ ...relate, value: valid })({ valid: "1985/1990" })).toBe(false);
    expect(Query.toPredicate({ ...relate, value: "1985/1990" })({ valid })).toBe(false);
  });

  it("travels as JSON, the value as its EDTF string", () => {
    const codec = Query.FilterFor(Term);
    const filter = fields.relates(
      "valid",
      "overlaps",
      "possibly",
      Schema.decodeSync(Edtf.Date)("1985-06~"),
    );
    const wire = Schema.encodeSync(codec)(filter);
    expect(wire).toStrictEqual({
      _tag: "Relate",
      field: "valid",
      relation: "overlaps",
      certainty: "possibly",
      value: "1985-06~",
    });
    expect(Schema.decodeSync(codec)(wire)).toStrictEqual(filter);
  });
});
