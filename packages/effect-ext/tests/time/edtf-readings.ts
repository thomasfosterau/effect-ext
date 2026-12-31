/**
 * A reference for `Edtf`'s relations that lists readings instead of comparing
 * bounds: every start and end a value allows, over dates near January 2000,
 * and the relation as Allen defines it on each pair.
 */
import * as fc from "fast-check";
import * as Array from "effect/Array";
import * as Predicate from "effect/Predicate";
import * as Edtf from "@thomasfosterau/effect-ext/Edtf";
import { daysFromCivil } from "../../src/internal/time/edtf-calendar.ts";

/** A start day and an end day; an infinite one is unbounded. */
type Reading = readonly [start: number, end: number];

const JANUARY = Number(daysFromCivil(2000n, 1, 1));
// Every day the dates below reach, and enough past them for an unknown end to pass every other value.
const DAYS = Array.range(JANUARY - 5, JANUARY + 40);

const dayRange = (date: Edtf.Date): ReadonlyArray<number> => {
  const [lower, upper] = Edtf.sortKey(date);
  return Array.range(Number(lower), Number(upper));
};

const days = (end: Edtf.Endpoint, open: number): ReadonlyArray<number> =>
  Predicate.isTagged(end, "Date")
    ? dayRange(end)
    : Predicate.isTagged(end, "Open")
      ? [open]
      : [-Infinity, ...DAYS, Infinity];

const readings = (value: Edtf.DateOrPeriod): ReadonlyArray<Reading> => {
  const [start, end] = Predicate.isTagged(value, "Date")
    ? [value, value]
    : [value.start, value.end];
  return Array.filter(
    Array.cartesian(days(start, -Infinity), days(end, Infinity)),
    ([from, to]) => from <= to,
  );
};

const holds: Readonly<Record<Edtf.Relation, (a: Reading, b: Reading) => boolean>> = {
  before: (left, right) => left[1] < right[0],
  after: (left, right) => left[0] > right[1],
  overlaps: (left, right) => Math.max(left[0], right[0]) <= Math.min(left[1], right[1]),
  contains: (left, right) => left[0] <= right[0] && right[1] <= left[1],
  during: (left, right) => right[0] <= left[0] && left[1] <= right[1],
  equals: (left, right) => left[0] === right[0] && left[1] === right[1],
};

/** `Edtf.relates`, by trying every reading of both values. */
export const relatesByReadings = (
  firstDateOrPeriod: Edtf.DateOrPeriod,
  relation: Edtf.Relation,
  certainty: Edtf.Certainty,
  secondDateOrPeriod: Edtf.DateOrPeriod,
): boolean => {
  const others = readings(secondDateOrPeriod);
  const test = holds[relation];
  return certainty === "certainly"
    ? Array.every(readings(firstDateOrPeriod), (reading) =>
        Array.every(others, (other) => test(reading, other)),
      )
    : Array.some(readings(firstDateOrPeriod), (reading) =>
        Array.some(others, (other) => test(reading, other)),
      );
};

const date = fc.oneof(
  fc.integer({ min: 1, max: 31 }).map((count) => `2000-01-${String(count).padStart(2, "0")}`),
  fc.integer({ min: 2, max: 30 }).map((count) => `2000-01-?${String(count).padStart(2, "0")}`),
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
