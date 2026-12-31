/**
 * @copyright Thomas Foster
 *
 * `Dataflow`: each operator's output, summed over every step, equals the same
 * computation run from scratch over the inputs as they stand (property
 * tests against a plain reference), plus the cases that law does not
 * reach: only changes are emitted, window ties, loops, streams and misuse.
 *
 * @module tests/Dataflow
 */

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import { pipe } from "effect/Function";
import * as Hash from "effect/Hash";
import * as Option from "effect/Option";
import { pipeArguments } from "effect/Pipeable";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Dataflow, Query } from "@thomasfosterau/effect-ext";

interface Item {
  readonly id: number;
  readonly group: string;
  readonly score: number;
}

const groups = ["a", "b", "c"] as const;

const items: ReadonlyArray<Item> = Array.map(Array.range(0, 7), (id) => ({
  id,
  group: groups[id % 3] ?? "a",
  score: (id * 37) % 10,
}));

const fallback: Item = { id: 0, group: "a", score: 0 };

const item = Query.fields<Item>();

/** A multiset of records as updates, for `Dataflow.equivalent`. */
type Bag<A> = ReadonlyArray<Dataflow.Update<A>>;

const bagOf = <A>(records: Iterable<A>): Bag<A> =>
  Array.map(Array.fromIterable(records), (record) => [record, 1] as const);

// `count` copies of `record`; `Arr.replicate` never returns an empty array.
const copies = <A>(record: A, count: number): Array<A> =>
  Array.take(Array.replicate(record, Math.max(count, 1)), count);

// The fixed point of growing `seeds` by `next`.
const closure = (
  seeds: ReadonlyArray<number>,
  next: (n: number) => ReadonlyArray<number>,
): ReadonlyArray<number> => {
  const grow = (seen: ReadonlyArray<number>): ReadonlyArray<number> => {
    const more = Array.difference(Array.dedupe(Array.flatMap(seen, next)), seen);
    return Array.isReadonlyArrayNonEmpty(more) ? grow([...seen, ...more]) : seen;
  };
  return grow(Array.dedupe(seeds));
};

// ---------------------------------------------------------------------------
// The law
// ---------------------------------------------------------------------------

type Side = "left" | "right";

const Op = Schema.Struct({
  side: Schema.Literals(["left", "right"]),
  index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 })),
  isInsert: Schema.Boolean,
});
type Op = typeof Op.Type;

const batches = Schema.Array(Schema.Array(Op).check(Schema.isMaxLength(6))).check(
  Schema.isBetweenLength(1, 8),
);

type State = { readonly [S in Side]: ReadonlyArray<Item> };

interface Planned {
  readonly changes: ReadonlyArray<Dataflow.Change>;
  readonly state: State;
}

const empty: State = { left: [], right: [] };

// Each batch as changes, and the inputs after it; a removal of a record an
// input does not hold is dropped, so no multiplicity goes negative.
const plan = (
  inputs: { readonly [S in Side]: Dataflow.Input<Item> },
  ops: ReadonlyArray<ReadonlyArray<Op>>,
): ReadonlyArray<Planned> =>
  Array.mapAccum(ops, empty, (state, batch) => {
    const [next, changes] = Array.mapAccum(
      batch,
      state,
      (current, { side, index, isInsert }): readonly [State, ReadonlyArray<Dataflow.Change>] => {
        const record = Option.getOrElse(Array.get(items, index), () => fallback);
        return isInsert
          ? [
              { ...current, [side]: [...current[side], record] },
              [Dataflow.insert(inputs[side], record)],
            ]
          : Option.match(
              Array.findFirstIndex(current[side], (held) => held === record),
              {
                onNone: () => [current, []],
                onSome: (at) => [
                  { ...current, [side]: Array.remove(current[side], at) },
                  [Dataflow.remove(inputs[side], record)],
                ],
              },
            );
      },
    );
    return [next, { changes: Array.flatten(changes), state: next }];
  })[1];

type Reference<O extends Dataflow.Outputs> = (
  left: ReadonlyArray<Item>,
  right: ReadonlyArray<Item>,
) => { readonly [K in keyof O]: Bag<unknown> };

/**
 * Runs the outputs over random batches and, after every step, checks each
 * output's summed changes against `reference` over the inputs as they then
 * stand, and the final snapshot against the sum.
 */
const law =
  <O extends Dataflow.Outputs>(
    build: (left: Dataflow.Input<Item>, right: Dataflow.Input<Item>) => O,
    reference: Reference<O>,
  ) =>
  ({ ops }: { readonly ops: ReadonlyArray<ReadonlyArray<Op>> }) =>
    Effect.gen(function* () {
      const inputs = { left: Dataflow.input<Item>(), right: Dataflow.input<Item>() };
      const outputs = build(inputs.left, inputs.right);
      const flow = yield* Dataflow.make(outputs);
      const steps = yield* Effect.forEach(
        plan(inputs, ops),
        ({ changes, state }) =>
          Effect.map(Dataflow.step(flow, changes), (result) => ({
            result,
            expected: reference(state.left, state.right),
          })),
        { concurrency: 1 },
      );
      const snapshot = yield* Dataflow.snapshot(flow);
      Array.forEach(Record.keys(outputs), (name) => {
        const start: Bag<unknown> = [];
        const summed = Array.reduce(steps, start, (sum, { result, expected }) => {
          const next = [...sum, ...result[name]];
          expect(Dataflow.equivalent(next, expected[name])).toBe(true);
          return next;
        });
        expect(Dataflow.equivalent(snapshot[name], summed)).toBe(true);
      });
    });

const groupsOf = <B>(
  records: ReadonlyArray<Item>,
  transform: (group: Array.NonEmptyArray<Item>) => B,
) =>
  Array.map(
    Record.toEntries(Array.groupBy(records, (record) => record.group)),
    ([key, group]) => [[key, transform(group)], 1] as const,
  );

const edgeTarget = (edge: Item): number => edge.score % 8;

const reachable = (edges: ReadonlyArray<Item>, roots: ReadonlyArray<Item>) =>
  closure(
    Array.map(roots, (root) => root.id),
    (from) =>
      Array.map(
        Array.filter(edges, (edge) => edge.id === from),
        edgeTarget,
      ),
  );

const condition = Query.or(item.gte("score", 5), item.eq("group", "a"));
const window = pipe(
  Query.make<Item>(),
  Query.where(condition),
  Query.orderBy(item.desc("score"), item.asc("id")),
  Query.skip(1),
  Query.take(3),
);
const top = pipe(
  Query.make<Item>(),
  Query.orderBy(item.asc("score"), item.asc("id")),
  Query.take(2),
);
const tail = pipe(Query.make<Item>(), Query.orderBy(item.asc("id")), Query.skip(2));

describe("Dataflow laws: summed changes equal a fresh computation", () => {
  it.effect.prop(
    "map, filter, flatMap, concat and negate",
    { ops: batches },
    law(
      (left, right) => ({
        mapped: pipe(
          left,
          Dataflow.map((value) => value.score),
        ),
        filtered: pipe(
          left,
          Dataflow.filter((value) => value.score > 4),
        ),
        spread: pipe(
          left,
          Dataflow.flatMap((value) => copies(value.group, value.id % 3)),
        ),
        both: pipe(left, Dataflow.concat(right)),
        difference: pipe(left, Dataflow.concat(Dataflow.negate(right))),
      }),
      (left, right) => ({
        mapped: bagOf(Array.map(left, (value) => value.score)),
        filtered: bagOf(Array.filter(left, (value) => value.score > 4)),
        spread: bagOf(Array.flatMap(left, (value) => copies(value.group, value.id % 3))),
        both: bagOf([...left, ...right]),
        difference: [...bagOf(left), ...Array.map(right, (value) => [value, -1] as const)],
      }),
    ),
  );

  it.effect.prop(
    "where and windowed queries agree with Query.run",
    { ops: batches },
    law(
      (left) => ({
        where: pipe(left, Dataflow.where(condition)),
        all: pipe(left, Dataflow.where(Query.all)),
        unwindowed: pipe(left, Dataflow.query(Query.where(Query.make<Item>(), condition))),
        window: pipe(left, Dataflow.query(window)),
        top: pipe(left, Dataflow.query(top)),
        tail: pipe(left, Dataflow.query(tail)),
      }),
      (left) => ({
        where: bagOf(Array.filter(left, Query.toPredicate(condition))),
        all: bagOf(left),
        unwindowed: bagOf(Array.filter(left, Query.toPredicate(condition))),
        window: bagOf(Query.run(window, left)),
        top: bagOf(Query.run(top, left)),
        tail: bagOf(Query.run(tail, left)),
      }),
    ),
  );

  it.effect.prop(
    "distinct, count, sum and reduce",
    { ops: batches },
    law(
      (left) => ({
        distinct: Dataflow.distinct(left),
        count: pipe(
          left,
          Dataflow.count((value) => value.group),
        ),
        sum: pipe(
          left,
          Dataflow.sum(
            (value) => value.group,
            (value) => value.score,
          ),
        ),
        max: pipe(
          left,
          Dataflow.reduce(
            (accumulated) => accumulated.group,
            (group) => Math.max(...Array.map(group, ([value]) => value.score)),
          ),
        ),
        copies: pipe(
          left,
          Dataflow.reduce(
            (accumulated) => accumulated.group,
            (group) => Array.reduce(group, 0, (total, [, count]) => total + count),
          ),
        ),
      }),
      (left) => ({
        distinct: bagOf(Array.dedupe(left)),
        count: groupsOf(left, (group) => group.length),
        sum: groupsOf(left, (group) =>
          Array.reduce(group, 0, (total, value) => total + value.score),
        ),
        max: groupsOf(left, (group) => Math.max(...Array.map(group, (value) => value.score))),
        copies: groupsOf(left, (group) => group.length),
      }),
    ),
  );

  it.effect.prop(
    "join, semijoin and antijoin",
    { ops: batches },
    law(
      (left, right) => ({
        join: pipe(
          left,
          Dataflow.join(
            right,
            (value) => value.group,
            (other) => other.group,
          ),
          Dataflow.map(([firstItem, secondItem]) => [firstItem.id, secondItem.id]),
        ),
        semijoin: pipe(
          left,
          Dataflow.semijoin(
            pipe(
              right,
              Dataflow.map((other) => other.score),
            ),
            (value) => value.score,
          ),
        ),
        antijoin: pipe(
          left,
          Dataflow.antijoin(
            pipe(
              right,
              Dataflow.map((other) => other.group),
            ),
            (value) => value.group,
          ),
        ),
      }),
      (left, right) => ({
        join: bagOf(
          Array.flatMap(left, (value) =>
            Array.flatMap(right, (other) =>
              value.group === other.group ? [[value.id, other.id]] : [],
            ),
          ),
        ),
        semijoin: bagOf(
          Array.filter(left, (value) => Array.some(right, (other) => other.score === value.score)),
        ),
        antijoin: bagOf(
          Array.filter(left, (value) => !Array.some(right, (other) => other.group === value.group)),
        ),
      }),
    ),
  );

  // Each left record is an edge from its id to its score (mod 8); the roots
  // are the right side's ids.
  it.effect.prop(
    "iterate keeps the transitive closure as edges and roots come and go",
    { ops: batches },
    law(
      (edges, roots) => {
        const starts = pipe(
          roots,
          Dataflow.map((root) => root.id),
        );
        return {
          reachable: pipe(
            starts,
            Dataflow.iterate((reached) =>
              pipe(
                edges,
                Dataflow.semijoin(reached, (edge) => edge.id),
                Dataflow.map(edgeTarget),
                Dataflow.concat(starts),
                Dataflow.distinct,
              ),
            ),
          ),
        };
      },
      (edges, roots) => ({ reachable: bagOf(reachable(edges, roots)) }),
    ),
  );
});

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

const run = <O extends Dataflow.Outputs>(
  outputs: O,
  batchList: ReadonlyArray<ReadonlyArray<Dataflow.Change>>,
) =>
  Effect.flatMap(Dataflow.make(outputs), (flow) =>
    Effect.forEach(batchList, (batch) => Dataflow.step(flow, batch), { concurrency: 1 }),
  );

interface Lap {
  readonly name: string;
  readonly time: number;
}

const lap = Query.fields<Lap>();

describe("Dataflow steps", () => {
  it.effect("emits nothing for a change its output does not see", () =>
    Effect.gen(function* () {
      const people = Dataflow.input<Item>();
      const high = pipe(people, Dataflow.where(item.gte("score", 5)));
      const seven = { id: 1, group: "b", score: 7 };
      const four = { id: 2, group: "c", score: 4 };
      const steps = yield* run({ high }, [
        [Dataflow.insert(people, seven)],
        [Dataflow.insert(people, four)],
      ]);
      expect(Array.map(steps, (step) => step.high)).toEqual([[[seven, 1]], []]);
    }),
  );

  it.effect("cancels an insert and a retraction in one batch", () =>
    Effect.gen(function* () {
      const numbers = Dataflow.input<number>();
      const steps = yield* run({ numbers }, [
        [Dataflow.insert(numbers, 1), Dataflow.remove(numbers, 1), Dataflow.update(numbers, 2, 3)],
      ]);
      expect(Array.map(steps, (step) => step.numbers)).toEqual([[[2, 3]]]);
    }),
  );

  it.effect("compares records structurally", () =>
    Effect.gen(function* () {
      const points = Dataflow.input<{ readonly x: number }>();
      const unique = Dataflow.distinct(points);
      const steps = yield* run({ unique }, [
        [Dataflow.insert(points, { x: 1 }), Dataflow.insert(points, { x: 1 })],
        [Dataflow.remove(points, { x: 1 })],
        [Dataflow.remove(points, { x: 1 })],
      ]);
      expect(Array.map(steps, (step) => step.unique)).toEqual([
        [[{ x: 1 }, 1]],
        [],
        [[{ x: 1 }, -1]],
      ]);
    }),
  );

  it.effect("a window keeps tied records in arrival order", () =>
    Effect.gen(function* () {
      const laps = Dataflow.input<Lap>();
      const podium = pipe(
        laps,
        Dataflow.query(pipe(Query.make<Lap>(), Query.orderBy(lap.asc("time")), Query.take(2))),
      );
      const ada = { name: "Ada", time: 10 };
      const bo = { name: "Bo", time: 10 };
      const cy = { name: "Cy", time: 10 };
      const steps = yield* run({ podium }, [
        [Dataflow.insert(laps, ada), Dataflow.insert(laps, bo)],
        [Dataflow.insert(laps, cy)],
        [Dataflow.remove(laps, ada)],
        // Retracting a record the input never held changes nothing.
        [Dataflow.remove(laps, { name: "Di", time: 10 })],
        [Dataflow.update(laps, cy, 2)],
        [],
      ]);
      expect(Array.map(steps, (step) => step.podium)).toEqual([
        [
          [ada, 1],
          [bo, 1],
        ],
        [],
        [
          [cy, 1],
          [ada, -1],
        ],
        [],
        [],
        [],
      ]);
    }),
  );

  it.effect("a static collection arrives with the first step only", () =>
    Effect.gen(function* () {
      const numbers = Dataflow.input<number>();
      const both = pipe(Dataflow.fromIterable([1, 2, 2]), Dataflow.concat(numbers));
      const steps = yield* run({ both }, [[], [Dataflow.insert(numbers, 1)]]);
      expect(Array.map(steps, (step) => step.both)).toEqual([
        [
          [1, 1],
          [2, 2],
        ],
        [[1, 1]],
      ]);
    }),
  );

  it.effect("two dataflows over the same graph run independently", () =>
    Effect.gen(function* () {
      const numbers = Dataflow.input<number>();
      const total = pipe(
        numbers,
        Dataflow.count(() => "n"),
      );
      const first = yield* Dataflow.make({ total });
      const second = yield* Dataflow.make({ total });
      yield* Dataflow.step(first, [Dataflow.insert(numbers, 1)]);
      const result = yield* pipe(second, Dataflow.step([Dataflow.insert(numbers, 1)]));
      expect(result.total).toEqual([[["n", 1], 1]]);
    }),
  );
});

// ---------------------------------------------------------------------------
// Loops
// ---------------------------------------------------------------------------

const reachGraph = () => {
  const edges = Dataflow.input<readonly [number, number]>();
  const roots = Dataflow.input<number>();
  const reached = pipe(
    roots,
    Dataflow.iterate((current) =>
      pipe(
        edges,
        Dataflow.semijoin(current, ([from]) => from),
        Dataflow.map(([, to]) => to),
        Dataflow.concat(roots),
        Dataflow.distinct,
      ),
    ),
  );
  return { edges, roots, reached };
};

const limit = 12;

const below = (collection: Dataflow.Collection<number>) =>
  pipe(
    collection,
    Dataflow.join(
      Dataflow.fromIterable([limit]),
      () => 0,
      () => 0,
    ),
    Dataflow.filter(([count, max]) => count < max),
    Dataflow.map(([count]) => count),
  );

const doublingsAndIncrements = (from: ReadonlyArray<number>) =>
  closure(from, (count) => Array.filter([count * 2, count + 1], (size) => size < limit));

describe("Dataflow.iterate", () => {
  it.effect("handles cycles, and skips a step that changes none of its inputs", () =>
    Effect.gen(function* () {
      const { edges, roots, reached } = reachGraph();
      const unrelated = Dataflow.input<string>();
      const steps = yield* run({ reached, unrelated }, [
        [
          Dataflow.insert(roots, 1),
          Dataflow.insert(edges, [1, 2]),
          Dataflow.insert(edges, [2, 3]),
          Dataflow.insert(edges, [3, 1]),
        ],
        [Dataflow.insert(unrelated, "x")],
        [Dataflow.remove(edges, [2, 3])],
      ]);
      const reachedSteps = Array.map(steps, (step) => step.reached);
      expect(
        Dataflow.equivalent(Array.flatten(Array.take(reachedSteps, 1)), bagOf([1, 2, 3])),
      ).toBe(true);
      expect(Array.drop(reachedSteps, 1)).toEqual([[], [[3, -1]]]);
    }),
  );

  it.effect("a body that ignores its variable is that collection", () =>
    Effect.gen(function* () {
      const numbers = Dataflow.input<number>();
      const other = Dataflow.input<number>();
      const looped = pipe(
        numbers,
        Dataflow.iterate(() => other),
      );
      const steps = yield* run({ looped }, [
        [Dataflow.insert(numbers, 1), Dataflow.insert(other, 2)],
        [Dataflow.insert(numbers, 3)],
      ]);
      expect(Array.map(steps, (step) => step.looped)).toEqual([[[2, 1]], []]);
    }),
  );

  it.effect("nests: a loop inside a loop reads the outer variable", () =>
    Effect.gen(function* () {
      // Numbers below the limit reached from the seeds by doubling (the inner
      // loop) and adding one (the outer).
      const seeds = Dataflow.input<number>();
      const reached = pipe(
        seeds,
        Dataflow.iterate((outer) =>
          pipe(
            outer,
            Dataflow.iterate((inner) =>
              pipe(
                inner,
                Dataflow.map((count) => count * 2),
                below,
                Dataflow.concat(outer),
                Dataflow.distinct,
              ),
            ),
            Dataflow.map((count) => count + 1),
            below,
            Dataflow.concat(seeds),
            Dataflow.distinct,
          ),
        ),
      );
      const steps = yield* run({ reached }, [
        [Dataflow.insert(seeds, 5)],
        [Dataflow.insert(seeds, 1)],
      ]);
      const reachedSteps = Array.map(steps, (step) => step.reached);
      expect(
        Dataflow.equivalent(
          Array.flatten(Array.take(reachedSteps, 1)),
          bagOf(doublingsAndIncrements([5])),
        ),
      ).toBe(true);
      expect(
        Dataflow.equivalent(Array.flatten(reachedSteps), bagOf(doublingsAndIncrements([1, 5]))),
      ).toBe(true);
    }),
  );

  it.effect("refuses a variable used outside its loop", () =>
    Effect.gen(function* () {
      const leaked: Array<Dataflow.Collection<number>> = [];
      pipe(
        Dataflow.input<number>(),
        Dataflow.iterate((variable) => {
          leaked.push(variable);
          return variable;
        }),
      );
      const exit = yield* Effect.exit(
        Dataflow.make({ leaked: Option.getOrElse(Array.head(leaked), () => Dataflow.input()) }),
      );
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );
});

describe("Dataflow.stream", () => {
  it.effect("runs a fresh dataflow for each run of the stream", () =>
    Effect.gen(function* () {
      const numbers = Dataflow.input<number>();
      const evens = pipe(
        numbers,
        Dataflow.filter((count) => count % 2 === 0),
      );
      const changes = pipe(
        Stream.make([Dataflow.insert(numbers, 2)], [Dataflow.insert(numbers, 3)]),
        Dataflow.stream({ evens }),
        Stream.map((current) => current.evens),
      );
      expect(yield* Stream.runCollect(changes)).toEqual([[[2, 1]], []]);
      expect(yield* Stream.runCollect(changes)).toEqual([[[2, 1]], []]);
      const direct = Dataflow.stream(Stream.make([Dataflow.insert(numbers, 4)]), { evens });
      expect(yield* Stream.runCollect(direct)).toEqual([{ evens: [[4, 1]] }]);
    }),
  );
});

describe("Dataflow collections", () => {
  it("pipe as methods and compare by identity, not structure", () => {
    const firstInput = Dataflow.input<number>();
    const secondInput = Dataflow.input<number>();
    expect(Dataflow.isCollection(firstInput.pipe(Dataflow.map((count) => count + 1)))).toBe(true);
    expect(Equal.equals(firstInput, firstInput)).toBe(true);
    expect(Equal.equals(firstInput, secondInput)).toBe(false);
    expect(Hash.hash(firstInput)).toBe(Hash.hash(firstInput));
  });
});

describe("Dataflow misuse", () => {
  it.effect("refuses a collection or dataflow it did not build", () =>
    Effect.gen(function* () {
      const fake: Dataflow.Collection<number> = {
        [Dataflow.TypeId]: { _A: (value: never) => value },
        pipe() {
          return pipeArguments(this, arguments);
        },
      };
      expect(Dataflow.isCollection(fake)).toBe(false);
      expect(() => Dataflow.map(fake, (count) => count)).toThrow(TypeError);
      const flow: Dataflow.Dataflow<Dataflow.Outputs> = {
        [Dataflow.DataflowTypeId]: { _O: (value: never) => value },
      };
      expect(Exit.isFailure(yield* Effect.exit(Dataflow.step(flow, [])))).toBe(true);
      expect(Exit.isFailure(yield* Effect.exit(Dataflow.snapshot(flow)))).toBe(true);
    }),
  );
});
