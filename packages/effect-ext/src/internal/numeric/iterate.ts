import * as Option from "effect/Option";

/**
 * Lazily yields `start`, `next(start)`, … while `cont` holds. A generator,
 * so nothing is computed until the caller iterates.
 *
 * @yields Each value of the sequence, starting with `start`.
 * @internal
 */
export function* iterateWhile<A>(
  start: A,
  cont: (a: A) => boolean,
  next: (a: A) => A,
): IterableIterator<A> {
  for (let currentStart = start; cont(currentStart); currentStart = next(currentStart))
    yield currentStart;
}

/**
 * `count` evenly spaced values from `start` to `end` inclusive (`count >= 2`),
 * with the last value exactly `end`.
 *
 * @yields The `count` values, in order.
 * @internal
 */
export function* evenlySpaced(start: number, end: number, count: number): IterableIterator<number> {
  for (let position = 0; position < count; position++)
    yield position === count - 1 ? end : start + ((end - start) * position) / (count - 1);
}

/**
 * Left fold that stops at the first `None` `f` returns, without consuming
 * the rest of the (possibly lazy or unbounded) iterable. @internal
 */
export const foldWhileSome = <A, B>(
  values: Iterable<A>,
  initial: B,
  transform: (acc: B, a: A) => Option.Option<B>,
) => {
  let acc = initial;
  for (const value of values) {
    const next = transform(acc, value);
    if (Option.isNone(next)) return next;
    acc = next.value;
  }
  return Option.some(acc);
};

/**
 * `base ** exp` for a non-negative safe-integer `exp`, by repeated squaring
 * (`O(log exp)` calls of `mul`). @internal
 */
export const powBySquaring = <A>(one: A, mul: (x: A, y: A) => A, base: A, exp: number): A => {
  let result = one;
  let currentBase = base;
  let currentExp = exp;
  while (currentExp > 0) {
    if (currentExp % 2 === 1) result = mul(result, currentBase);
    currentExp = Math.floor(currentExp / 2);
    if (currentExp > 0) currentBase = mul(currentBase, currentBase);
  }
  return result;
};

/** The operations Euclid's algorithm needs from an integral type. @internal */
export interface EuclidOps<A> {
  readonly isZero: (a: A) => boolean;
  readonly rem: (a: A, b: A) => A;
}

/** Euclid's algorithm over `x, y` (callers pass absolute values). @internal */
export const euclid = <A>(euclidOps: EuclidOps<A>, first: A, second: A): A => {
  let item = first;
  let other = second;
  while (!euclidOps.isZero(other)) {
    const remResult = euclidOps.rem(item, other);
    item = other;
    other = remResult;
  }
  return item;
};

/** The operations the extended Euclidean algorithm needs. @internal */
export interface ExtendedEuclidOps<A> {
  readonly zero: A;
  readonly one: A;
  readonly isZero: (a: A) => boolean;
  readonly div: (a: A, b: A) => A;
  readonly sub: (a: A, b: A) => A;
  readonly mul: (a: A, b: A) => A;
}

/**
 * The extended Euclidean algorithm before sign normalisation: the last
 * non-zero remainder and its Bézout coefficients. @internal
 */
export const extendedEuclid = <A>(
  extendedEuclidOps: ExtendedEuclidOps<A>,
  first: A,
  second: A,
): readonly [r: A, s: A, t: A] => {
  let [oldR, result] = [first, second];
  let [oldS, state] = [extendedEuclidOps.one, extendedEuclidOps.zero];
  let [oldT, target] = [extendedEuclidOps.zero, extendedEuclidOps.one];
  while (!extendedEuclidOps.isZero(result)) {
    const divResult = extendedEuclidOps.div(oldR, result);
    [oldR, result] = [
      result,
      extendedEuclidOps.sub(oldR, extendedEuclidOps.mul(divResult, result)),
    ];
    [oldS, state] = [state, extendedEuclidOps.sub(oldS, extendedEuclidOps.mul(divResult, state))];
    [oldT, target] = [
      target,
      extendedEuclidOps.sub(oldT, extendedEuclidOps.mul(divResult, target)),
    ];
  }
  return [oldR, oldS, oldT];
};
