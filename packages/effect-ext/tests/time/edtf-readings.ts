/**
 * A reference for `Edtf`'s relations that lists readings instead of comparing
 * bounds: every start and end a value allows, over dates near January 2000,
 * and the relation as Allen defines it on each pair.
 */
import * as fc from "fast-check";
import * as Arr from "effect/Array";
import * as P from "effect/Predicate";
import * as Edtf from "@thomasfosterau/effect-ext/Edtf";
import { daysFromCivil } from "../../src/internal/time/edtf-calendar.ts";

/** A start day and an end day; an infinite one is unbounded. */
type Reading = readonly [start: number, end: number];

const JANUARY = Number(daysFromCivil(2000n, 1, 1));
// Every day the dates below reach, and enough past them for an unknown end to pass every other value.
const DAYS = Arr.range(JANUARY - 5, JANUARY + 40);

const dayRange = (date: Edtf.Date): ReadonlyArray<number> => {
  const [lower, upper] = Edtf.sortKey(date);
  return Arr.range(Number(lower), Number(upper));
};

const days = (end: Edtf.Endpoint, open: number): ReadonlyArray<number> =>
  P.isTagged(end, "Date")
    ? dayRange(end)
    : P.isTagged(end, "Open")
      ? [open]
      : [-Infinity, ...DAYS, Infinity];

const readings = (value: Edtf.DateOrPeriod): ReadonlyArray<Reading> => {
  const [start, end] = P.isTagged(value, "Date") ? [value, value] : [value.start, value.end];
  return Arr.filter(
    Arr.cartesian(days(start, -Infinity), days(end, Infinity)),
    ([from, to]) => from <= to,
  );
};

const holds: Readonly<Record<Edtf.Relation, (a: Reading, b: Reading) => boolean>> = {
  before: (a, b) => a[1] < b[0],
  after: (a, b) => a[0] > b[1],
  overlaps: (a, b) => Math.max(a[0], b[0]) <= Math.min(a[1], b[1]),
  contains: (a, b) => a[0] <= b[0] && b[1] <= a[1],
  during: (a, b) => b[0] <= a[0] && a[1] <= b[1],
  equals: (a, b) => a[0] === b[0] && a[1] === b[1],
};

/** `Edtf.relates`, by trying every reading of both values. */
export const relatesByReadings = (
  a: Edtf.DateOrPeriod,
  relation: Edtf.Relation,
  certainty: Edtf.Certainty,
  b: Edtf.DateOrPeriod,
): boolean => {
  const others = readings(b);
  const test = holds[relation];
  return certainty === "certainly"
    ? Arr.every(readings(a), (x) => Arr.every(others, (y) => test(x, y)))
    : Arr.some(readings(a), (x) => Arr.some(others, (y) => test(x, y)));
};

const date = fc.oneof(
  fc.integer({ min: 1, max: 31 }).map((n) => `2000-01-${String(n).padStart(2, "0")}`),
  fc.integer({ min: 2, max: 30 }).map((n) => `2000-01-?${String(n).padStart(2, "0")}`),
  fc.constantFrom("2000-01-0X", "2000-01-1X", "2000-01-2X"),
);
const endpoint = fc.oneof(
  { weight: 4, arbitrary: date },
  { weight: 1, arbitrary: fc.constantFrom("", "..") },
);

/** Dates and periods of a few days near January 2000, as EDTF strings. */
export const nearbyText: fc.Arbitrary<string> = fc.oneof(
  date,
  fc.tuple(endpoint, endpoint).map(([start, end]) => `${start}/${end}`),
);

export const relation = fc.constantFrom<Edtf.Relation>(
  "before",
  "after",
  "overlaps",
  "contains",
  "during",
  "equals",
);
export const certainty = fc.constantFrom<Edtf.Certainty>("certainly", "possibly");
