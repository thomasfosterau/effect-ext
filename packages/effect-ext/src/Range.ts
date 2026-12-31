/**
 * Numeric ranges for any ordered numeric type (Rust's `num-iter`).
 *
 * Ranges are lazy `IterableIterator`s, so they compose with
 * `effect/Iterable`, `Array.fromIterable` and `Stream.fromIterable`.
 *
 * @example
 * ```ts
 * import { Rational } from "effect"
 * import * as Num from "@thomasfosterau/effect-ext/Num"
 * import * as Range from "@thomasfosterau/effect-ext/Range"
 * import * as RationalExt from "@thomasfosterau/effect-ext/RationalExt"
 *
 * Array.from(Range.range(Num.number)(0, 3))                 // [0, 1, 2]
 * Array.from(Range.rangeStep(Num.bigint)(10n, 0n, -3n))     // [10n, 7n, 4n, 1n]
 * Array.from(Range.rangeInclusive(RationalExt.Field)(RationalExt.Field.zero, Rational.makeUnsafe(2n, 1n)))
 * ```
 *
 * @since 0.1.0
 */
import { DomainError } from "./ArithmeticError.ts";
import { evenlySpaced, iterateWhile } from "./internal/numeric/iterate.ts";
import type { OrderedNum } from "./Num.ts";

/**
 * Values `start, start + 1, …` strictly below `end`.
 *
 * @category constructors
 * @since 0.1.0
 */
export const range = <A>(orderedNum: OrderedNum<A>) =>
  function* (start: A, end: A): IterableIterator<A> {
    yield* iterateWhile(
      start,
      (item) => orderedNum.Order(item, end) < 0,
      (item) => orderedNum.add(item, orderedNum.one),
    );
  };

/**
 * Values `start, start + 1, …` up to and including `end`.
 *
 * @category constructors
 * @since 0.1.0
 */
export const rangeInclusive = <A>(orderedNum: OrderedNum<A>) =>
  function* (start: A, end: A): IterableIterator<A> {
    yield* iterateWhile(
      start,
      (item) => orderedNum.Order(item, end) <= 0,
      (item) => orderedNum.add(item, orderedNum.one),
    );
  };

/**
 * Values `start, start + step, …` strictly before `end`. A negative step
 * counts down. Throws a `DomainError` if `step` is zero.
 *
 * @category constructors
 * @since 0.1.0
 */
export const rangeStep = <A>(orderedNum: OrderedNum<A>) =>
  function* (start: A, end: A, step: A): IterableIterator<A> {
    const dir = orderedNum.Order(step, orderedNum.zero);
    if (dir === 0) {
      throw new DomainError({
        operation: "rangeStep",
        type: "Range",
        reason: "step must not be zero",
      });
    }
    yield* iterateWhile(
      start,
      (item) => orderedNum.Order(item, end) === -dir,
      (item) => orderedNum.add(item, step),
    );
  };

/**
 * Values `start, start + step, …` up to and including `end`. A negative step
 * counts down. Throws a `DomainError` if `step` is zero.
 *
 * @category constructors
 * @since 0.1.0
 */
export const rangeStepInclusive = <A>(orderedNum: OrderedNum<A>) =>
  function* (start: A, end: A, step: A): IterableIterator<A> {
    const dir = orderedNum.Order(step, orderedNum.zero);
    if (dir === 0) {
      throw new DomainError({
        operation: "rangeStepInclusive",
        type: "Range",
        reason: "step must not be zero",
      });
    }
    yield* iterateWhile(
      start,
      (item) => orderedNum.Order(item, end) !== dir,
      (item) => orderedNum.add(item, step),
    );
  };

/**
 * `count` evenly spaced values from `start` to `end` inclusive (NumPy's
 * `linspace`).
 *
 * @yields The `count` values, in order; the last is exactly `end`.
 * @category constructors
 * @since 0.1.0
 */
export function* linspace(start: number, end: number, count: number): IterableIterator<number> {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new DomainError({
      operation: "linspace",
      type: "Range",
      reason: "count must be >= 0",
    });
  }
  if (count === 1) {
    yield start;
    return;
  }
  yield* evenlySpaced(start, end, count);
}
