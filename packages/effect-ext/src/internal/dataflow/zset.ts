// Multisets with signed multiplicities (Z-sets) keyed by `Equal`, and the
// sorted-run kernel behind a windowed query.

import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import type * as Order from "effect/Order";

export type Update = readonly [record: unknown, diff: number];

export type ZSet = MutableHashMap.MutableHashMap<unknown, number>;

/** Adds `diff` to `record`'s multiplicity, dropping it at zero; returns the old one. */
export const add = (zset: ZSet, record: unknown, diff: number): number => {
  const old = Option.getOrElse(MutableHashMap.get(zset, record), () => 0);
  const next = old + diff;
  if (next === 0) MutableHashMap.remove(zset, record);
  else MutableHashMap.set(zset, record, next);
  return old;
};

export const addAll = (zset: ZSet, updates: ReadonlyArray<Update>): void =>
  Array.forEach(updates, ([record, diff]) => {
    add(zset, record, diff);
  });

export const entries = (zset: ZSet): Array<Update> => Array.fromIterable(zset);

/** Sums the diffs of equal records and drops the ones that cancel. */
export const consolidate = (updates: ReadonlyArray<Update>): Array<Update> => {
  const zset: ZSet = MutableHashMap.empty();
  addAll(zset, updates);
  return entries(zset);
};

export const negate = (updates: ReadonlyArray<Update>): Array<Update> =>
  Array.map(updates, ([record, diff]) => [record, -diff] as const);

// The first index in [lo, hi) whose element `stop` accepts, `hi` when none:
// `stop` must be false up to some index and true from it on.
const partition = (
  sorted: ReadonlyArray<unknown>,
  stop: (element: unknown) => boolean,
  lo: number,
  hi: number,
): number => {
  if (lo >= hi) return lo;
  const mid = (lo + hi) >>> 1;
  return stop(sorted[mid])
    ? partition(sorted, stop, lo, mid)
    : partition(sorted, stop, mid + 1, hi);
};

/**
 * Inserts `count` copies of `record` after every element that ties with it,
 * so ties keep their arrival order.
 */
export const insertSorted = (
  sorted: Array<unknown>,
  order: Order.Order<unknown>,
  record: unknown,
  count: number,
): void => {
  const at = partition(sorted, (element) => order(element, record) > 0, 0, sorted.length);
  sorted.splice(at, 0, ...Array.makeBy(count, () => record));
};

/** Removes up to `count` copies of `record`, the earliest-arrived first. */
export const removeSorted = (
  sorted: Array<unknown>,
  order: Order.Order<unknown>,
  record: unknown,
  count: number,
): void => {
  if (count <= 0) return;
  const lo = partition(sorted, (element) => order(element, record) >= 0, 0, sorted.length);
  const hi = partition(sorted, (element) => order(element, record) > 0, lo, sorted.length);
  Option.match(
    Array.findFirstIndex(sorted.slice(lo, hi), (element) => Equal.equals(element, record)),
    {
      onNone: () => undefined,
      onSome: (index) => {
        sorted.splice(lo + index, 1);
        removeSorted(sorted, order, record, count - 1);
      },
    },
  );
};
