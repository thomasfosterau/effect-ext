/**
 * Incremental queries in the style of Differential Dataflow: a
 * {@link Collection} is a multiset that changes over time, described by
 * **updates** `[record, diff]` (a positive `diff` inserts copies, a negative
 * one retracts them). Operators (`map`, `filter`, {@link where} and
 * {@link query} over `Query` filters, `join`, `reduce`, `count`, `distinct`,
 * `iterate`, …) build a graph, and {@link make} turns its outputs into a
 * running {@link Dataflow}: each {@link step} takes a batch of input changes
 * and returns only the changes to each output, doing work in proportion to
 * the change rather than to the whole input.
 *
 * Records and keys are compared with `Equal` (structurally for plain
 * objects, arrays and `Data` values), so they must not be mutated once
 * inserted.
 *
 * @copyright Thomas Foster
 * @since 0.5.0
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { dual, identity } from "effect/Function";
import * as Hash from "effect/Hash";
import * as Iterable from "effect/Iterable";
import * as Match from "effect/Match";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import type * as Order from "effect/Order";
import { pipeArguments, type Pipeable } from "effect/Pipeable";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Stream from "effect/Stream";
import type * as Types from "effect/Types";
import * as Z from "./internal/dataflow/zset.ts";
import * as Query from "./Query.ts";

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

/**
 * @since 0.5.0
 * @category type ids
 */
export const TypeId = "~effect-ext/Dataflow/Collection" as const;

/**
 * @since 0.5.0
 * @category type ids
 */
export type TypeId = typeof TypeId;

/**
 * One change to a collection: `diff` copies of `record` inserted (positive)
 * or retracted (negative).
 *
 * @since 0.5.0
 * @category models
 */
export type Update<A> = readonly [record: A, diff: number];

/**
 * A collection of records of type `A` that changes over time: a node in a
 * dataflow graph. Building one runs nothing; {@link make} runs the graph.
 *
 * @since 0.5.0
 * @category models
 */
export interface Collection<out A> extends Pipeable {
  readonly [TypeId]: { readonly _A: Types.Covariant<A> };
}

/**
 * A collection the caller changes, with {@link insert}, {@link remove} and
 * {@link update}.
 *
 * @since 0.5.0
 * @category models
 */
export interface Input<in out A> extends Collection<A> {
  readonly [InputTypeId]: { readonly _A: Types.Invariant<A> };
}

/**
 * @since 0.5.0
 * @category type ids
 */
export const InputTypeId = "~effect-ext/Dataflow/Input" as const;

/**
 * @since 0.5.0
 * @category type ids
 */
export type InputTypeId = typeof InputTypeId;

/**
 * The record type of a collection.
 *
 * @since 0.5.0
 * @category type-level
 */
export type Element<C> = C extends Collection<infer A> ? A : never;

/**
 * One change to an {@link Input}, for {@link step}: build it with
 * {@link insert}, {@link remove} or {@link update}.
 *
 * @since 0.5.0
 * @category models
 */
export interface Change {
  readonly input: Collection<unknown>;
  readonly record: unknown;
  readonly diff: number;
}

/**
 * Named output collections, for {@link make}.
 *
 * @since 0.5.0
 * @category models
 */
export type Outputs = { readonly [name: string]: Collection<unknown> };

/**
 * The changes one {@link step} made to each output, consolidated: a record
 * appears at most once, and never with a `diff` of zero.
 *
 * @since 0.5.0
 * @category models
 */
export type Changes<O extends Outputs> = {
  readonly [K in keyof O]: ReadonlyArray<Update<Element<O[K]>>>;
};

/**
 * A running dataflow over the outputs `O`: its operators' state, and each
 * output's current contents.
 *
 * @since 0.5.0
 * @category models
 */
export interface Dataflow<O extends Outputs> {
  readonly [DataflowTypeId]: { readonly _O: Types.Covariant<O> };
}

/**
 * @since 0.5.0
 * @category type ids
 */
export const DataflowTypeId = "~effect-ext/Dataflow" as const;

/**
 * @since 0.5.0
 * @category type ids
 */
export type DataflowTypeId = typeof DataflowTypeId;

// ---------------------------------------------------------------------------
// The graph
// ---------------------------------------------------------------------------

type Fn = (value: unknown) => unknown;

type Op =
  | { readonly _tag: "Input" }
  | { readonly _tag: "Const"; readonly updates: ReadonlyArray<Z.Update> }
  | { readonly _tag: "Variable" }
  | {
      readonly _tag: "Linear";
      readonly input: Node;
      readonly f: (update: Z.Update) => ReadonlyArray<Z.Update>;
    }
  | { readonly _tag: "Concat"; readonly inputs: ReadonlyArray<Node> }
  | { readonly _tag: "Distinct"; readonly input: Node }
  | {
      readonly _tag: "Reduce";
      readonly input: Node;
      readonly key: Fn;
      readonly reduce: (group: Array.NonEmptyReadonlyArray<Z.Update>, key: unknown) => unknown;
    }
  | { readonly _tag: "Sum"; readonly input: Node; readonly key: Fn; readonly value: Fn }
  | {
      readonly _tag: "Join";
      readonly left: Node;
      readonly right: Node;
      readonly leftKey: Fn;
      readonly rightKey: Fn;
    }
  | {
      readonly _tag: "Window";
      readonly input: Node;
      readonly order: Order.Order<unknown>;
      readonly offset: number;
      readonly limit: number;
    }
  | {
      readonly _tag: "Iterate";
      readonly input: Node;
      readonly variable: Node;
      readonly result: Node;
    };

// An iterate's body, split into the nodes that depend on its variable (run
// inside the loop, in dependency order) and the ones that do not (read from
// the enclosing circuit, constant across rounds).
interface Body {
  readonly inner: ReadonlyArray<Node>;
  readonly free: ReadonlyArray<Node>;
}

const covariant = { _A: identity };

// Nodes are compared by identity, so they key `MutableHashMap`s.
class Node implements Collection<never>, Equal.Equal {
  readonly [TypeId] = covariant;
  readonly op: Op;
  body: Option.Option<Body> = Option.none();
  constructor(op: Op) {
    this.op = op;
  }
  [Equal.symbol](that: Equal.Equal): boolean {
    return this === that;
  }
  [Hash.symbol](): number {
    return Hash.random(this);
  }
  pipe() {
    return pipeArguments(this, arguments);
  }
}

class InputNode<A> extends Node implements Input<A> {
  readonly [InputTypeId] = { _A: identity<A> };
  constructor() {
    super({ _tag: "Input" });
  }
}

/**
 * Whether a value is a {@link Collection}.
 *
 * @example
 * ```ts
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * console.log(Dataflow.isCollection(Dataflow.input<number>()))
 * // → true
 * console.log(Dataflow.isCollection([1, 2]))
 * // → false
 * ```
 *
 * @since 0.5.0
 * @category guards
 */
export const isCollection = (value: unknown): value is Collection<unknown> => value instanceof Node;

// Every collection is a `Node`: the interfaces only add phantom types.
const node = (collection: Collection<unknown>): Node => {
  if (collection instanceof Node) return collection;
  throw new TypeError("Dataflow: not a collection built by this module");
};

const collection = (op: Op): Node => new Node(op);

// The graph erases record types; the typed constructors restore them, so a
// function only ever receives the records of the collection it was given for.
// SAFETY: see above.
const erase = (transform: (a: never) => unknown): Fn => transform as Fn;

const isCollectionArg = (args: IArguments) => isCollection(args[0]);

/**
 * A new collection the caller changes from outside the dataflow, through
 * {@link step}.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const numbers = Dataflow.input<number>()
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ numbers })
 *   return yield* Dataflow.step(flow, [Dataflow.insert(numbers, 1)])
 * })
 * console.log(Effect.runSync(program))
 * // → { numbers: [ [ 1, 1 ] ] }
 * ```
 *
 * @since 0.5.0
 * @category constructors
 */
export const input = <A>(): Input<A> => new InputNode<A>();

/**
 * A collection that holds `records` from the first {@link step} on and never
 * changes: a static table to join against.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const colours = Dataflow.fromIterable(["red", "green"])
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ colours })
 *   return yield* Dataflow.step(flow, [])
 * })
 * console.log(Effect.runSync(program))
 * // → { colours: [ [ 'red', 1 ], [ 'green', 1 ] ] }
 * ```
 *
 * @since 0.5.0
 * @category constructors
 */
export const fromIterable = <A>(records: Iterable<A>): Collection<A> =>
  collection({
    _tag: "Const",
    updates: Z.consolidate(
      Array.map(Array.fromIterable(records), (record) => [record, 1] as const),
    ),
  });

const linear = <A, B>(
  self: Collection<A>,
  transform: (update: Update<A>) => ReadonlyArray<Update<B>>,
): Collection<B> =>
  collection({
    _tag: "Linear",
    input: node(self),
    // SAFETY: the graph erases record types (see `erase`).
    f: transform as (update: Z.Update) => ReadonlyArray<Z.Update>,
  });

// ---------------------------------------------------------------------------
// Operators
// ---------------------------------------------------------------------------

/**
 * Transforms each record (LINQ's `Select`).
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const numbers = Dataflow.input<number>()
 * const doubled = pipe(numbers, Dataflow.map((n) => n * 2))
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ doubled })
 *   return yield* Dataflow.step(flow, [Dataflow.insert(numbers, 21)])
 * })
 * console.log(Effect.runSync(program).doubled)
 * // → [ [ 42, 1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const map: {
  <A, B>(f: (a: A) => B): (self: Collection<A>) => Collection<B>;
  <A, B>(self: Collection<A>, f: (a: A) => B): Collection<B>;
} = dual(2, <A, B>(self: Collection<A>, transform: (a: A) => B): Collection<B> =>
  linear(self, ([record, diff]) => [[transform(record), diff]]),
);

/**
 * Transforms each record into any number of records (LINQ's `SelectMany`).
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const words = Dataflow.input<string>()
 * const letters = pipe(words, Dataflow.flatMap((word) => word.split("")))
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ letters })
 *   return yield* Dataflow.step(flow, [Dataflow.insert(words, "aha")])
 * })
 * console.log(Effect.runSync(program).letters)
 * // → [ [ 'a', 2 ], [ 'h', 1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const flatMap: {
  <A, B>(f: (a: A) => Iterable<B>): (self: Collection<A>) => Collection<B>;
  <A, B>(self: Collection<A>, f: (a: A) => Iterable<B>): Collection<B>;
} = dual(2, <A, B>(self: Collection<A>, transform: (a: A) => Iterable<B>): Collection<B> =>
  linear(self, ([record, diff]) =>
    Array.map(Array.fromIterable(transform(record)), (other) => [other, diff]),
  ),
);

/**
 * Keeps the records a predicate accepts (LINQ's `Where` over a closure; see
 * {@link where} for a `Query` filter).
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const numbers = Dataflow.input<number>()
 * const evens = pipe(numbers, Dataflow.filter((n) => n % 2 === 0))
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ evens })
 *   return yield* Dataflow.step(flow, [Dataflow.insert(numbers, 1), Dataflow.insert(numbers, 2)])
 * })
 * console.log(Effect.runSync(program).evens)
 * // → [ [ 2, 1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const filter: {
  <A, B extends A>(refinement: Predicate.Refinement<A, B>): (self: Collection<A>) => Collection<B>;
  <A>(predicate: Predicate.Predicate<A>): (self: Collection<A>) => Collection<A>;
  <A, B extends A>(self: Collection<A>, refinement: Predicate.Refinement<A, B>): Collection<B>;
  <A>(self: Collection<A>, predicate: Predicate.Predicate<A>): Collection<A>;
} = dual(2, <A>(self: Collection<A>, predicate: Predicate.Predicate<A>): Collection<A> =>
  linear(self, (update) => (predicate(update[0]) ? [update] : [])),
);

/**
 * Keeps the records a `Query` filter matches, with `Query.toPredicate`'s
 * semantics. An `Exists` reads related records through `options.resolve`
 * (embedded ones by default); a change to records it reads elsewhere is not
 * seen, so relate collections with {@link join} or {@link semijoin} instead.
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow, Query } from "@thomasfosterau/effect-ext"
 *
 * interface Person { readonly name: string; readonly age: number }
 * const p = Query.fields<Person>()
 * const people = Dataflow.input<Person>()
 * const adults = pipe(people, Dataflow.where(p.gte("age", 18)))
 *
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ adults })
 *   yield* Dataflow.step(flow, [Dataflow.insert(people, { name: "Bo", age: 12 })])
 *   return yield* Dataflow.step(flow, [Dataflow.insert(people, { name: "Ada", age: 36 })])
 * })
 * console.log(Effect.runSync(program).adults)
 * // → [ [ { name: 'Ada', age: 36 }, 1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const where: {
  <A>(
    condition: Query.Filter<A>,
    options?: Query.EvaluateOptions,
  ): (self: Collection<A>) => Collection<A>;
  <A>(
    self: Collection<A>,
    condition: Query.Filter<A>,
    options?: Query.EvaluateOptions,
  ): Collection<A>;
} = dual(
  isCollectionArg,
  <A>(
    self: Collection<A>,
    condition: Query.Filter<A>,
    options?: Query.EvaluateOptions,
  ): Collection<A> => {
    const predicate = Query.toPredicate(condition, options);
    return Predicate.isTagged(condition, "All")
      ? self
      : linear(self, (update) => (predicate(update[0]) ? [update] : []));
  },
);

/**
 * Maintains a whole `Query`: its filter, then its sort keys and window. The
 * output is the multiset of records inside the window, so a record that
 * moves within it emits nothing; read the contents in order by sorting a
 * {@link snapshot} with `Query.toOrder(query.sort)`. Records that tie on
 * every sort key keep their arrival order, as `Query.run` keeps input
 * order. With no `offset` and no `limit` the sort changes nothing and this
 * is {@link where}; with a window, each step costs a binary search per
 * change plus the window's size.
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow, Query } from "@thomasfosterau/effect-ext"
 *
 * interface Score { readonly name: string; readonly points: number }
 * const s = Query.fields<Score>()
 * const top2 = pipe(Query.make<Score>(), Query.orderBy(s.desc("points")), Query.take(2))
 *
 * const scores = Dataflow.input<Score>()
 * const leaders = pipe(scores, Dataflow.query(top2))
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ leaders })
 *   yield* Dataflow.step(flow, [
 *     Dataflow.insert(scores, { name: "Ada", points: 30 }),
 *     Dataflow.insert(scores, { name: "Bo", points: 20 }),
 *   ])
 *   return yield* Dataflow.step(flow, [Dataflow.insert(scores, { name: "Cy", points: 25 })])
 * })
 * console.log(Effect.runSync(program).leaders)
 * // → [ [ { name: 'Cy', points: 25 }, 1 ], [ { name: 'Bo', points: 20 }, -1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const query: {
  <A>(
    query: Query.Query<A>,
    options?: Query.EvaluateOptions,
  ): (self: Collection<A>) => Collection<A>;
  <A>(self: Collection<A>, query: Query.Query<A>, options?: Query.EvaluateOptions): Collection<A>;
} = dual(
  isCollectionArg,
  <A>(
    self: Collection<A>,
    value: Query.Query<A>,
    options?: Query.EvaluateOptions,
  ): Collection<A> => {
    const filtered = where(self, value.filter, options);
    const limit = Option.getOrElse(value.limit, () => Infinity);
    return value.offset === 0 && limit === Infinity
      ? filtered
      : collection({
          _tag: "Window",
          input: node(filtered),
          // SAFETY: the graph erases record types (see `erase`).
          order: Query.toOrder(value.sort) as Order.Order<unknown>,
          offset: value.offset,
          limit,
        });
  },
);

/**
 * Both collections' records together (LINQ's `Concat`, a multiset union).
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const a = Dataflow.input<string>()
 * const b = Dataflow.input<string>()
 * const both = pipe(a, Dataflow.concat(b))
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ both })
 *   return yield* Dataflow.step(flow, [Dataflow.insert(a, "x"), Dataflow.insert(b, "x")])
 * })
 * console.log(Effect.runSync(program).both)
 * // → [ [ 'x', 2 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const concat: {
  <B>(that: Collection<B>): <A>(self: Collection<A>) => Collection<A | B>;
  <A, B>(self: Collection<A>, that: Collection<B>): Collection<A | B>;
} = dual(2, <A, B>(self: Collection<A>, that: Collection<B>): Collection<A | B> =>
  collection({ _tag: "Concat", inputs: [node(self), node(that)] }),
);

/**
 * Every record with its multiplicity negated: `concat(a, negate(b))` is the
 * multiset difference `a − b`.
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const numbers = Dataflow.input<number>()
 * const negated = Dataflow.negate(numbers)
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ negated })
 *   return yield* Dataflow.step(flow, [Dataflow.insert(numbers, 7)])
 * })
 * console.log(Effect.runSync(program).negated)
 * // → [ [ 7, -1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const negate = <A>(self: Collection<A>): Collection<A> =>
  linear(self, ([record, diff]) => [[record, -diff]]);

/**
 * Each record once, however many copies the input holds (LINQ's
 * `Distinct`). A record with no positive multiplicity is absent.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const tags = Dataflow.input<string>()
 * const unique = Dataflow.distinct(tags)
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ unique })
 *   yield* Dataflow.step(flow, [Dataflow.insert(tags, "a")])
 *   return yield* Dataflow.step(flow, [Dataflow.insert(tags, "a")])
 * })
 * console.log(Effect.runSync(program).unique)
 * // → []
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const distinct = <A>(self: Collection<A>): Collection<A> =>
  collection({ _tag: "Distinct", input: node(self) });

/**
 * Groups records by key and reduces each group to one value (LINQ's
 * `GroupBy` with an aggregate), as `[key, value]` pairs. A change to a group
 * re-runs `transform` over that group alone, retracting its old pair and inserting
 * the new one; `transform` receives the group's records with their multiplicities
 * (all positive). A group that empties disappears.
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * interface Sale { readonly region: string; readonly amount: number }
 * const sales = Dataflow.input<Sale>()
 * const largest = pipe(
 *   sales,
 *   Dataflow.reduce((sale) => sale.region, (group) => Math.max(...group.map(([sale]) => sale.amount))),
 * )
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ largest })
 *   yield* Dataflow.step(flow, [Dataflow.insert(sales, { region: "north", amount: 5 })])
 *   return yield* Dataflow.step(flow, [Dataflow.insert(sales, { region: "north", amount: 9 })])
 * })
 * console.log(Effect.runSync(program).largest)
 * // → [ [ [ 'north', 5 ], -1 ], [ [ 'north', 9 ], 1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const reduce: {
  <A, K, B>(
    key: (a: A) => K,
    f: (group: Array.NonEmptyReadonlyArray<Update<A>>, key: K) => B,
  ): (self: Collection<A>) => Collection<readonly [K, B]>;
  <A, K, B>(
    self: Collection<A>,
    key: (a: A) => K,
    f: (group: Array.NonEmptyReadonlyArray<Update<A>>, key: K) => B,
  ): Collection<readonly [K, B]>;
} = dual(
  3,
  <A, K, B>(
    self: Collection<A>,
    key: (a: A) => K,
    transform: (group: Array.NonEmptyReadonlyArray<Update<A>>, key: K) => B,
  ): Collection<readonly [K, B]> =>
    collection({
      _tag: "Reduce",
      input: node(self),
      key: erase(key),
      // SAFETY: the graph erases record types (see `erase`).
      reduce: transform as (group: Array.NonEmptyReadonlyArray<Z.Update>, key: unknown) => unknown,
    }),
);

/**
 * The sum of `value` over each key's records, counting multiplicity, as
 * `[key, total]` pairs. Each change costs a constant amount, whatever the
 * group's size.
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * interface Sale { readonly region: string; readonly amount: number }
 * const sales = Dataflow.input<Sale>()
 * const totals = pipe(sales, Dataflow.sum((sale) => sale.region, (sale) => sale.amount))
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ totals })
 *   return yield* Dataflow.step(flow, [
 *     Dataflow.insert(sales, { region: "north", amount: 5 }),
 *     Dataflow.insert(sales, { region: "north", amount: 9 }),
 *   ])
 * })
 * console.log(Effect.runSync(program).totals)
 * // → [ [ [ 'north', 14 ], 1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const sum: {
  <A, K>(
    key: (a: A) => K,
    value: (a: A) => number,
  ): (self: Collection<A>) => Collection<readonly [K, number]>;
  <A, K>(
    self: Collection<A>,
    key: (a: A) => K,
    value: (a: A) => number,
  ): Collection<readonly [K, number]>;
} = dual(
  3,
  <A, K>(
    self: Collection<A>,
    key: (a: A) => K,
    value: (a: A) => number,
  ): Collection<readonly [K, number]> =>
    collection({ _tag: "Sum", input: node(self), key: erase(key), value: erase(value) }),
);

/**
 * The number of records under each key, counting multiplicity, as
 * `[key, count]` pairs (LINQ's `GroupBy(...).Select(g => g.Count())`).
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const words = Dataflow.input<string>()
 * const byLength = pipe(words, Dataflow.count((word) => word.length))
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ byLength })
 *   yield* Dataflow.step(flow, [Dataflow.insert(words, "ox"), Dataflow.insert(words, "cat")])
 *   return yield* Dataflow.step(flow, [Dataflow.insert(words, "dog")])
 * })
 * console.log(Effect.runSync(program).byLength)
 * // → [ [ [ 3, 1 ], -1 ], [ [ 3, 2 ], 1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const count: {
  <A, K>(key: (a: A) => K): (self: Collection<A>) => Collection<readonly [K, number]>;
  <A, K>(self: Collection<A>, key: (a: A) => K): Collection<readonly [K, number]>;
} = dual(2, <A, K>(self: Collection<A>, key: (a: A) => K): Collection<readonly [K, number]> =>
  sum(self, key, () => 1),
);

/**
 * Pairs each record with every record of `that` whose key is equal (LINQ's
 * `Join`, an inner equi-join). A change on one side is joined against the
 * other side's current contents only.
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * interface Person { readonly id: number; readonly name: string }
 * interface Pet { readonly owner: number; readonly kind: string }
 * const people = Dataflow.input<Person>()
 * const pets = Dataflow.input<Pet>()
 * const owners = pipe(
 *   people,
 *   Dataflow.join(pets, (person) => person.id, (pet) => pet.owner),
 *   Dataflow.map(([person, pet]) => `${person.name}: ${pet.kind}`),
 * )
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ owners })
 *   yield* Dataflow.step(flow, [Dataflow.insert(people, { id: 1, name: "Ada" })])
 *   return yield* Dataflow.step(flow, [Dataflow.insert(pets, { owner: 1, kind: "cat" })])
 * })
 * console.log(Effect.runSync(program).owners)
 * // → [ [ 'Ada: cat', 1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const join: {
  <A, B, K>(
    that: Collection<B>,
    selfKey: (a: A) => K,
    thatKey: (b: B) => K,
  ): (self: Collection<A>) => Collection<readonly [A, B]>;
  <A, B, K>(
    self: Collection<A>,
    that: Collection<B>,
    selfKey: (a: A) => K,
    thatKey: (b: B) => K,
  ): Collection<readonly [A, B]>;
} = dual(
  4,
  <A, B, K>(
    self: Collection<A>,
    that: Collection<B>,
    selfKey: (a: A) => K,
    thatKey: (b: B) => K,
  ): Collection<readonly [A, B]> =>
    collection({
      _tag: "Join",
      left: node(self),
      right: node(that),
      leftKey: erase(selfKey),
      rightKey: erase(thatKey),
    }),
);

/**
 * The records whose key is among `keys` (SQL's `WHERE key IN (…)`, kept
 * current as either side changes). Repeated keys do not repeat records.
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * interface Order { readonly customer: string; readonly total: number }
 * const orders = Dataflow.input<Order>()
 * const vips = Dataflow.input<string>()
 * const vipOrders = pipe(orders, Dataflow.semijoin(vips, (order) => order.customer))
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ vipOrders })
 *   yield* Dataflow.step(flow, [Dataflow.insert(orders, { customer: "ada", total: 10 })])
 *   return yield* Dataflow.step(flow, [Dataflow.insert(vips, "ada")])
 * })
 * console.log(Effect.runSync(program).vipOrders)
 * // → [ [ { customer: 'ada', total: 10 }, 1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const semijoin: {
  <A, K>(keys: Collection<K>, key: (a: A) => K): (self: Collection<A>) => Collection<A>;
  <A, K>(self: Collection<A>, keys: Collection<K>, key: (a: A) => K): Collection<A>;
} = dual(3, <A, K>(self: Collection<A>, keys: Collection<K>, key: (a: A) => K): Collection<A> =>
  map(
    join(self, distinct(keys), key, (value: K) => value),
    ([record]) => record,
  ),
);

/**
 * The records whose key is not among `keys` (SQL's `WHERE NOT EXISTS`).
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const users = Dataflow.input<string>()
 * const banned = Dataflow.input<string>()
 * const allowed = pipe(users, Dataflow.antijoin(banned, (user) => user))
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ allowed })
 *   yield* Dataflow.step(flow, [Dataflow.insert(users, "ada"), Dataflow.insert(users, "bo")])
 *   return yield* Dataflow.step(flow, [Dataflow.insert(banned, "bo")])
 * })
 * console.log(Effect.runSync(program).allowed)
 * // → [ [ 'bo', -1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const antijoin: {
  <A, K>(keys: Collection<K>, key: (a: A) => K): (self: Collection<A>) => Collection<A>;
  <A, K>(self: Collection<A>, keys: Collection<K>, key: (a: A) => K): Collection<A>;
} = dual(3, <A, K>(self: Collection<A>, keys: Collection<K>, key: (a: A) => K): Collection<A> =>
  concat(self, negate(semijoin(self, keys, key))),
);

/**
 * The fixed point of `body` from `self`: starting from `self`, applies
 * `body` to its own last result until that stops changing, as Differential
 * Dataflow's `iterate` does. `body` receives the collection as it stands in
 * the current round and may use any collection from outside the loop.
 * Within a step, each round processes only what the last round changed (a
 * semi-naive evaluation); a step that changes none of the loop's inputs
 * costs nothing, and one that does recomputes the fixed point and emits the
 * difference from the last one. The loop must converge: use
 * {@link distinct} where copies could accumulate.
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * // Every node reachable from the roots along the edges.
 * const edges = Dataflow.input<readonly [string, string]>()
 * const roots = Dataflow.input<string>()
 * const reachable = pipe(
 *   roots,
 *   Dataflow.iterate((reached) =>
 *     pipe(
 *       edges,
 *       Dataflow.semijoin(reached, ([from]) => from),
 *       Dataflow.map(([, to]) => to),
 *       Dataflow.concat(roots),
 *       Dataflow.distinct,
 *     ),
 *   ),
 * )
 *
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ reachable })
 *   yield* Dataflow.step(flow, [
 *     Dataflow.insert(roots, "a"),
 *     Dataflow.insert(edges, ["a", "b"]),
 *     Dataflow.insert(edges, ["b", "c"]),
 *   ])
 *   return yield* Dataflow.step(flow, [Dataflow.remove(edges, ["a", "b"])])
 * })
 * console.log(Effect.runSync(program).reachable)
 * // → [ [ 'b', -1 ], [ 'c', -1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category operators
 */
export const iterate: {
  <A>(body: (variable: Collection<A>) => Collection<A>): (self: Collection<A>) => Collection<A>;
  <A>(self: Collection<A>, body: (variable: Collection<A>) => Collection<A>): Collection<A>;
} = dual(
  2,
  <A>(self: Collection<A>, body: (variable: Collection<A>) => Collection<A>): Collection<A> => {
    const variable = new Node({ _tag: "Variable" });
    return collection({
      _tag: "Iterate",
      input: node(self),
      variable,
      result: node(body(variable)),
    });
  },
);

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

/**
 * Changes `diff` copies of `record` in `input`: inserts them when `diff` is
 * positive, retracts them when it is negative. `diff` is an integer.
 *
 * @example
 * ```ts
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const numbers = Dataflow.input<number>()
 * console.log(Dataflow.update(numbers, 5, 3).diff)
 * // → 3
 * ```
 *
 * @since 0.5.0
 * @category changes
 */
export const update = <A>(into: Input<A>, record: A, diff: number): Change => ({
  input: into,
  record,
  diff,
});

/**
 * Inserts one copy of `record` into `input`.
 *
 * @example
 * ```ts
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const numbers = Dataflow.input<number>()
 * console.log(Dataflow.insert(numbers, 5).diff)
 * // → 1
 * ```
 *
 * @since 0.5.0
 * @category changes
 */
export const insert = <A>(into: Input<A>, record: A): Change => update(into, record, 1);

/**
 * Retracts one copy of `record` from `input`.
 *
 * @example
 * ```ts
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const numbers = Dataflow.input<number>()
 * console.log(Dataflow.remove(numbers, 5).diff)
 * // → -1
 * ```
 *
 * @since 0.5.0
 * @category changes
 */
export const remove = <A>(into: Input<A>, record: A): Change => update(into, record, -1);

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

type Deltas = MutableHashMap.MutableHashMap<Node, ReadonlyArray<Z.Update>>;
type Read = (n: Node) => ReadonlyArray<Z.Update>;
type Run = (read: Read) => ReadonlyArray<Z.Update>;
type Index = MutableHashMap.MutableHashMap<unknown, Z.ZSet>;

const lookup = (deltas: Deltas, value: Node): ReadonlyArray<Z.Update> =>
  Option.getOrElse(MutableHashMap.get(deltas, value), () => []);

const inputsOf = (value: Node): ReadonlyArray<Node> =>
  Match.valueTags(value.op, {
    Input: () => [],
    Const: () => [],
    Variable: () => [],
    Linear: (op) => [op.input],
    Concat: (op) => op.inputs,
    Distinct: (op) => [op.input],
    Reduce: (op) => [op.input],
    Sum: (op) => [op.input],
    Join: (op) => [op.left, op.right],
    Window: (op) => [op.input],
    Iterate: (op) => [op.input, ...bodyOf(value, op).free],
  });

const isVariable = (value: Node): boolean => Predicate.isTagged(value.op, "Variable");

const splitBody = (op: Extract<Op, { readonly _tag: "Iterate" }>): Body => {
  const depends = MutableHashMap.empty<Node, boolean>();
  const dependsOn = (match: Node): boolean =>
    Option.getOrElse(MutableHashMap.get(depends, match), () => {
      const result = match === op.variable || Array.some(inputsOf(match), dependsOn);
      MutableHashMap.set(depends, match, result);
      return result;
    });
  const inner: Array<Node> = [];
  const free: Array<Node> = [];
  const seen = MutableHashSet.empty<Node>();
  const visit = (match: Node): void => {
    if (MutableHashSet.has(seen, match)) return;
    MutableHashSet.add(seen, match);
    if (dependsOn(match)) {
      Array.forEach(inputsOf(match), visit);
      inner.push(match);
    } else free.push(match);
  };
  visit(op.result);
  return { inner, free };
};

const bodyOf = (value: Node, op: Extract<Op, { readonly _tag: "Iterate" }>): Body =>
  Option.getOrElse(value.body, () => {
    const body = splitBody(op);
    value.body = Option.some(body);
    return body;
  });

// The nodes `roots` need, in dependency order.
const schedule = (roots: ReadonlyArray<Node>): ReadonlyArray<Node> => {
  const order: Array<Node> = [];
  const seen = MutableHashSet.empty<Node>();
  const visit = (value: Node): void => {
    if (MutableHashSet.has(seen, value)) return;
    MutableHashSet.add(seen, value);
    if (isVariable(value)) {
      throw new TypeError("Dataflow: an iterate's variable was used outside its body");
    }
    Array.forEach(inputsOf(value), visit);
    order.push(value);
  };
  Array.forEach(roots, visit);
  return order;
};

type Circuit = ReadonlyArray<readonly [Node, Run]>;

const instantiate = (nodes: ReadonlyArray<Node>): Circuit =>
  Array.map(nodes, (value) => [value, operator(value)] as const);

const tick = (circuit: Circuit, external: Deltas): Deltas => {
  const deltas: Deltas = MutableHashMap.empty();
  const read: Read = (value) =>
    Option.getOrElse(MutableHashMap.get(deltas, value), () => lookup(external, value));
  Array.forEach(circuit, ([value, run]) => {
    MutableHashMap.set(deltas, value, run(read));
  });
  return deltas;
};

const groupedAdd = (index: Index, key: unknown, record: unknown, diff: number): void => {
  const group = Option.getOrElse(MutableHashMap.get(index, key), () => {
    const fresh: Z.ZSet = MutableHashMap.empty();
    MutableHashMap.set(index, key, fresh);
    return fresh;
  });
  Z.add(group, record, diff);
  if (MutableHashMap.isEmpty(group)) MutableHashMap.remove(index, key);
};

const groupOf = (index: Index, key: unknown): ReadonlyArray<Z.Update> =>
  Option.match(MutableHashMap.get(index, key), { onNone: () => [], onSome: Z.entries });

const runDistinct = (source: Node): Run => {
  const totals: Z.ZSet = MutableHashMap.empty();
  return (read) =>
    Array.flatMap(Z.consolidate(read(source)), ([record, diff]) => {
      const old = Z.add(totals, record, diff);
      const change = (old + diff > 0 ? 1 : 0) - (old > 0 ? 1 : 0);
      return change === 0 ? [] : [[record, change] as const];
    });
};

// Applies the delta, then re-reads the output of each key it touched and
// emits the difference between that key's old and new pair.
const keyed = (
  key: Fn,
  delta: ReadonlyArray<Z.Update>,
  apply: (record: unknown, diff: number, key: unknown) => void,
  output: (key: unknown) => Option.Option<unknown>,
  outputs: MutableHashMap.MutableHashMap<unknown, unknown>,
): ReadonlyArray<Z.Update> => {
  const touched = MutableHashSet.empty<unknown>();
  Array.forEach(delta, ([record, diff]) => {
    const keyResult = key(record);
    apply(record, diff, keyResult);
    MutableHashSet.add(touched, keyResult);
  });
  return Z.consolidate(
    Array.flatMap(Array.fromIterable(touched), (innerKey) => {
      const before = MutableHashMap.get(outputs, innerKey);
      const after = output(innerKey);
      Option.match(after, {
        onNone: () => MutableHashMap.remove(outputs, innerKey),
        onSome: (value) => MutableHashMap.set(outputs, innerKey, value),
      });
      return [
        ...Array.map(Array.fromOption(before), (value) => [[innerKey, value], -1] as const),
        ...Array.map(Array.fromOption(after), (value) => [[innerKey, value], 1] as const),
      ];
    }),
  );
};

const runReduce = (op: Extract<Op, { readonly _tag: "Reduce" }>): Run => {
  const groups: Index = MutableHashMap.empty();
  const outputs = MutableHashMap.empty<unknown, unknown>();
  return (read) =>
    keyed(
      op.key,
      read(op.input),
      (record, diff, key) => groupedAdd(groups, key, record, diff),
      (key) =>
        Array.match(
          Array.filter(groupOf(groups, key), ([, diff]) => diff > 0),
          {
            onEmpty: () => Option.none(),
            onNonEmpty: (group) => Option.some(op.reduce(group, key)),
          },
        ),
      outputs,
    );
};

interface Tally {
  readonly count: number;
  readonly total: number;
}

const runSum = (op: Extract<Op, { readonly _tag: "Sum" }>): Run => {
  const tallies = MutableHashMap.empty<unknown, Tally>();
  const outputs = MutableHashMap.empty<unknown, unknown>();
  return (read) =>
    keyed(
      op.key,
      read(op.input),
      (record, diff, key) => {
        const old = Option.getOrElse(MutableHashMap.get(tallies, key), () => ({
          count: 0,
          total: 0,
        }));
        const next = {
          count: old.count + diff,
          total: old.total + diff * Number(op.value(record)),
        };
        if (next.count === 0) MutableHashMap.remove(tallies, key);
        else MutableHashMap.set(tallies, key, next);
      },
      (key) =>
        Option.map(
          Option.filter(MutableHashMap.get(tallies, key), (tally) => tally.count > 0),
          (tally) => tally.total,
        ),
      outputs,
    );
};

// A delta on one side of a join, matched against the other side's index.
const probe = (
  delta: ReadonlyArray<Z.Update>,
  key: Fn,
  index: Index,
  pair: (mine: unknown, theirs: unknown) => readonly [unknown, unknown],
): Array<Z.Update> =>
  Array.flatMap(delta, ([record, diff]) =>
    Array.map(
      groupOf(index, key(record)),
      ([other, otherDiff]) => [pair(record, other), diff * otherDiff] as const,
    ),
  );

const insertInto = (delta: ReadonlyArray<Z.Update>, key: Fn, index: Index): void =>
  Array.forEach(delta, ([record, diff]) => groupedAdd(index, key(record), record, diff));

const leftFirst = (mine: unknown, theirs: unknown) => [mine, theirs] as const;
const rightFirst = (mine: unknown, theirs: unknown) => [theirs, mine] as const;

// (L + dL) ⋈ (R + dR) − L ⋈ R = dL ⋈ R + (L + dL) ⋈ dR.
const runJoin = (op: Extract<Op, { readonly _tag: "Join" }>): Run => {
  const left: Index = MutableHashMap.empty();
  const right: Index = MutableHashMap.empty();
  return (read) => {
    const dl = Z.consolidate(read(op.left));
    const dr = Z.consolidate(read(op.right));
    const fromLeft = probe(dl, op.leftKey, right, leftFirst);
    insertInto(dl, op.leftKey, left);
    const fromRight = probe(dr, op.rightKey, left, rightFirst);
    insertInto(dr, op.rightKey, right);
    return Z.consolidate([...fromLeft, ...fromRight]);
  };
};

const runWindow = (op: Extract<Op, { readonly _tag: "Window" }>): Run => {
  const sorted: Array<unknown> = [];
  const visible = (): ReadonlyArray<Z.Update> =>
    Array.map(sorted.slice(op.offset, op.offset + op.limit), (record) => [record, 1] as const);
  return (read) => {
    const delta = Z.consolidate(read(op.input));
    if (!Array.isReadonlyArrayNonEmpty(delta)) return [];
    const before = visible();
    Array.forEach(delta, ([record, diff]) =>
      diff > 0
        ? Z.insertSorted(sorted, op.order, record, diff)
        : Z.removeSorted(sorted, op.order, record, -diff),
    );
    return Z.consolidate([...visible(), ...Z.negate(before)]);
  };
};

// Per step: integrate the loop's inputs; if any changed, run the body from
// scratch to its fixed point, one round per change of the variable, and emit
// the difference from the last fixed point.
const runIterate = (value: Node, op: Extract<Op, { readonly _tag: "Iterate" }>): Run => {
  const body = bodyOf(value, op);
  // Each input to the loop with its contents so far; the iterated one first.
  const sources = Array.map(
    Array.dedupeWith([op.input, ...body.free], (left, right) => left === right),
    (source) => ({ source, total: MutableHashMap.empty<unknown, number>() }),
  );
  const fixpoint: Z.ZSet = MutableHashMap.empty();
  const resultOf = (deltas: Deltas, external: Deltas): ReadonlyArray<Z.Update> =>
    Option.getOrElse(MutableHashMap.get(deltas, op.result), () => lookup(external, op.result));
  return (read) => {
    const changed = Array.filter(sources, ({ source }) =>
      Array.isReadonlyArrayNonEmpty(read(source)),
    );
    if (!Array.isReadonlyArrayNonEmpty(changed)) return [];
    Array.forEach(changed, ({ source, total }) => Z.addAll(total, read(source)));
    const start = Z.entries(Array.headNonEmpty(sources).total);
    const circuit = instantiate(body.inner);
    const current: Z.ZSet = MutableHashMap.fromIterable(start);
    const rounds = (delta: ReadonlyArray<Z.Update>): void => {
      if (!Array.isReadonlyArrayNonEmpty(delta)) return;
      Z.addAll(current, delta);
      const external: Deltas = MutableHashMap.make([op.variable, delta]);
      rounds(Z.consolidate(resultOf(tick(circuit, external), external)));
    };
    const first: Deltas = MutableHashMap.fromIterable([
      ...Array.map(sources, ({ source, total }) => [source, Z.entries(total)] as const),
      [op.variable, start] as const,
    ]);
    rounds(Z.consolidate([...resultOf(tick(circuit, first), first), ...Z.negate(start)]));
    const change = Z.consolidate([...Z.entries(current), ...Z.negate(Z.entries(fixpoint))]);
    Z.addAll(fixpoint, change);
    return change;
  };
};

const operator = (value: Node): Run =>
  Match.valueTags(value.op, {
    Input: (): Run => (read) => read(value),
    Variable: (): Run => (read) => read(value),
    Const: (op): Run => {
      const pending = { updates: op.updates };
      return () => {
        const out = pending.updates;
        pending.updates = [];
        return out;
      };
    },
    Linear:
      (op): Run =>
      (read) =>
        Array.flatMap(read(op.input), op.f),
    Concat:
      (op): Run =>
      (read) =>
        Array.flatMap(op.inputs, read),
    Distinct: (op) => runDistinct(op.input),
    Reduce: runReduce,
    Sum: runSum,
    Join: runJoin,
    Window: runWindow,
    Iterate: (op) => runIterate(value, op),
  });

class DataflowImpl<O extends Outputs> implements Dataflow<O> {
  readonly [DataflowTypeId] = { _O: identity };
  readonly circuit: Circuit;
  // Each output's name, node and contents so far.
  readonly views: ReadonlyArray<readonly [string, Node, Z.ZSet]>;
  constructor(outputs: O) {
    this.views = Array.map(
      Record.toEntries(outputs),
      ([name, output]) => [name, node(output), MutableHashMap.empty<unknown, number>()] as const,
    );
    this.circuit = instantiate(schedule(Array.map(this.views, ([, value]) => value)));
  }
}

const impl = <O extends Outputs>(flow: Dataflow<O>): DataflowImpl<O> => {
  if (flow instanceof DataflowImpl) return flow;
  throw new TypeError("Dataflow: not a dataflow built by make");
};

// SAFETY: each output's updates are records of that output's collection.
const typed = <O extends Outputs>(
  changes: Record.ReadonlyRecord<string, ReadonlyArray<Z.Update>>,
) => changes as Changes<O>;

/**
 * Builds a running dataflow over named output collections, with every
 * input empty. Each operator gets its own state, so two dataflows built from
 * the same collections run independently. Nothing runs until the first
 * {@link step}, which also brings in every {@link fromIterable}'s records.
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const words = Dataflow.input<string>()
 * const lengths = pipe(words, Dataflow.map((word) => word.length))
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ words, lengths })
 *   return yield* Dataflow.step(flow, [Dataflow.insert(words, "four")])
 * })
 * console.log(Effect.runSync(program))
 * // → { words: [ [ 'four', 1 ] ], lengths: [ [ 4, 1 ] ] }
 * ```
 *
 * @since 0.5.0
 * @category running
 */
export const make = <const O extends Outputs>(outputs: O): Effect.Effect<Dataflow<O>> =>
  Effect.sync(() => new DataflowImpl(outputs));

/**
 * Applies a batch of input changes at once and returns the consolidated
 * change to each output. Changes in one batch are simultaneous: inserting and
 * retracting the same record in one batch is no change at all.
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const numbers = Dataflow.input<number>()
 * const total = pipe(numbers, Dataflow.sum(() => "all", (n) => n))
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ total })
 *   yield* Dataflow.step(flow, [Dataflow.insert(numbers, 1), Dataflow.insert(numbers, 2)])
 *   return yield* Dataflow.step(flow, [Dataflow.remove(numbers, 1)])
 * })
 * console.log(Effect.runSync(program).total)
 * // → [ [ [ 'all', 3 ], -1 ], [ [ 'all', 2 ], 1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category running
 */
export const step: {
  (changes: Iterable<Change>): <O extends Outputs>(self: Dataflow<O>) => Effect.Effect<Changes<O>>;
  <O extends Outputs>(self: Dataflow<O>, changes: Iterable<Change>): Effect.Effect<Changes<O>>;
} = dual(
  2,
  <O extends Outputs>(self: Dataflow<O>, changes: Iterable<Change>): Effect.Effect<Changes<O>> =>
    Effect.sync(() => {
      const flow = impl(self);
      const external: MutableHashMap.MutableHashMap<Node, Array<Z.Update>> = MutableHashMap.empty();
      Iterable.forEach(changes, (change) => {
        const nodeResult = node(change.input);
        Option.match(MutableHashMap.get(external, nodeResult), {
          onNone: () => MutableHashMap.set(external, nodeResult, [[change.record, change.diff]]),
          onSome: (pending) => pending.push([change.record, change.diff]),
        });
      });
      const deltas = tick(flow.circuit, external);
      return typed<O>(
        Record.fromEntries(
          Array.map(flow.views, ([name, value, view]) => {
            const delta = Z.consolidate(lookup(deltas, value));
            Z.addAll(view, delta);
            return [name, delta] as const;
          }),
        ),
      );
    }),
);

/**
 * Each output's current contents, as `[record, multiplicity]` pairs: the sum
 * of every change {@link step} has returned for it.
 *
 * @example
 * ```ts
 * import { Effect, pipe } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const words = Dataflow.input<string>()
 * const unique = Dataflow.distinct(words)
 * const program = Effect.gen(function* () {
 *   const flow = yield* Dataflow.make({ unique })
 *   yield* Dataflow.step(flow, [Dataflow.insert(words, "a"), Dataflow.insert(words, "a"), Dataflow.insert(words, "b")])
 *   return yield* Dataflow.snapshot(flow)
 * })
 * console.log(Effect.runSync(program).unique)
 * // → [ [ 'a', 1 ], [ 'b', 1 ] ]
 * ```
 *
 * @since 0.5.0
 * @category running
 */
export const snapshot = <O extends Outputs>(self: Dataflow<O>): Effect.Effect<Changes<O>> =>
  Effect.sync(() => {
    const flow = impl(self);
    return typed<O>(
      Record.fromEntries(
        Array.map(flow.views, ([name, , view]) => [name, Z.entries(view)] as const),
      ),
    );
  });

/**
 * Runs a dataflow over a stream of change batches: a fresh dataflow per run
 * of the returned stream, which emits each batch's output changes.
 *
 * @example
 * ```ts
 * import { Effect, pipe, Stream } from "effect"
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * const numbers = Dataflow.input<number>()
 * const count = pipe(numbers, Dataflow.count(() => "n"))
 * const batches = Stream.make([Dataflow.insert(numbers, 1)], [Dataflow.insert(numbers, 2)])
 * const changes = pipe(
 *   batches,
 *   Dataflow.stream({ count }),
 *   Stream.map((c) => c.count.map(([[key, n], diff]) => `${diff > 0 ? "+" : "-"}${key}=${n}`)),
 * )
 * console.log(Effect.runSync(Stream.runCollect(changes)))
 * // → [ [ '+n=1' ], [ '-n=1', '+n=2' ] ]
 * ```
 *
 * @since 0.5.0
 * @category running
 */
export const stream: {
  <const O extends Outputs>(
    outputs: O,
  ): <E, R>(batches: Stream.Stream<Iterable<Change>, E, R>) => Stream.Stream<Changes<O>, E, R>;
  <const O extends Outputs, E, R>(
    batches: Stream.Stream<Iterable<Change>, E, R>,
    outputs: O,
  ): Stream.Stream<Changes<O>, E, R>;
} = dual(
  2,
  <const O extends Outputs, E, R>(
    batches: Stream.Stream<Iterable<Change>, E, R>,
    outputs: O,
  ): Stream.Stream<Changes<O>, E, R> =>
    Stream.unwrap(
      Effect.map(make(outputs), (flow) => Stream.mapEffect(batches, (batch) => step(flow, batch))),
    ),
);

/**
 * Whether two lists of updates describe the same change, once equal
 * records' diffs are summed: what a test compares a {@link step}'s result
 * with, whatever order it lists records in.
 *
 * @example
 * ```ts
 * import { Dataflow } from "@thomasfosterau/effect-ext"
 *
 * console.log(Dataflow.equivalent([["a", 1], ["b", 2]], [["b", 1], ["a", 1], ["b", 1]]))
 * // → true
 * console.log(Dataflow.equivalent([["a", 1]], [["a", 1], ["a", -1]]))
 * // → false
 * ```
 *
 * @since 0.5.0
 * @category running
 */
export const equivalent = <A>(
  self: ReadonlyArray<Update<A>>,
  that: ReadonlyArray<Update<A>>,
): boolean => !Array.isReadonlyArrayNonEmpty(Z.consolidate([...self, ...Z.negate(that)]));
