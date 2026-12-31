/**
 * Extended Date/Time Format (EDTF, ISO 8601-2 levels 0 to 2): uncertain,
 * approximate and partly unspecified dates, intervals with open or unknown
 * ends, and sets. Parses and prints values exactly as written, gives each an
 * inclusive range of days for ordering and storage, tells how two dates or
 * periods relate (certainly or possibly), and converts a date with a precision and a calendar (a Wikibase time value, say) to EDTF and back.
 *
 * It imports only `effect`, so it needs no optional peer.
 *
 * @since 0.11.0
 */
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Equiv from "effect/Equivalence";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as Ord from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  civilFromDays,
  daysFromCivil,
  daysFromJulian,
  daysInMonth,
  floorDiv,
  julianFromDays,
} from "./internal/time/edtf-calendar.ts";
import { stringCodec } from "./internal/string-codec.ts";

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

/**
 * A qualification mark: `?` uncertain, `~` approximate, `%` both.
 *
 * @category models
 * @since 0.11.0
 */
export type Qualifier = "?" | "~" | "%";

/**
 * The qualification marks written around one component, kept as written so
 * a value prints back exactly. A mark `before` a component qualifies that
 * component alone; a mark `after` it qualifies it and every component to its
 * left (ISO 8601-2 level 2), so `2004-06-11%` qualifies the whole date.
 *
 * @category models
 * @since 0.11.0
 */
export interface Marks {
  readonly before: Option.Option<Qualifier>;
  readonly after: Option.Option<Qualifier>;
}

/**
 * A year as written: its sign and digits (`X` for an unspecified digit), and
 * for the level 1 and 2 forms the `Y` prefix, an exponent (`Y-17E7`) and a
 * count of significant digits (`1950S2`).
 *
 * @category models
 * @since 0.11.0
 */
export interface Year extends Marks {
  readonly negative: boolean;
  readonly digits: string;
  readonly extended: boolean;
  readonly exponent: Option.Option<number>;
  readonly significant: Option.Option<number>;
}

/**
 * A month or day as written: two characters, digits or `X`. A month from 21
 * to 41 is a sub-year grouping (a season, quarter, quadrimester or semester).
 *
 * @category models
 * @since 0.11.0
 */
export interface Part extends Marks {
  readonly digits: string;
}

/**
 * One EDTF date: a year, an optional month and day, and an optional time of
 * day (`23:20:30`, `23:20:30Z`, `23:20:30+04:30`) on a fully specified date.
 *
 * @category models
 * @since 0.11.0
 */
export interface Date {
  readonly _tag: "Date";
  readonly year: Year;
  readonly month: Option.Option<Part>;
  readonly day: Option.Option<Part>;
  readonly time: Option.Option<string>;
}

/**
 * An interval end that is not a date: `Open` (`..`, the interval runs on)
 * or `Unknown` (an empty end, not known).
 *
 * @category models
 * @since 0.11.0
 */
export type Unbounded = { readonly _tag: "Open" } | { readonly _tag: "Unknown" };

/**
 * An interval end: a {@link Date}, open or unknown.
 *
 * @category models
 * @since 0.11.0
 */
export type Endpoint = Date | Unbounded;

/**
 * An interval (`1964/2008`, `1985-04-12/..`, `/1985`): at least one end is a
 * date, and the start is not after the end.
 *
 * @category models
 * @since 0.11.0
 */
export interface Period {
  readonly _tag: "Period";
  readonly start: Endpoint;
  readonly end: Endpoint;
}

/**
 * A consecutive run inside a set: `1670..1672`, `..1760-12-03` (no `from`)
 * or `1760-12..` (no `to`).
 *
 * @category models
 * @since 0.11.0
 */
export interface Range {
  readonly _tag: "Range";
  readonly from: Option.Option<Date>;
  readonly to: Option.Option<Date>;
}

/**
 * A set of dates: `oneOf` (`[1667,1668]`, one of them) or `allOf`
 * (`{1667,1668}`, all of them), each element a date or a {@link Range}.
 *
 * @category models
 * @since 0.11.0
 */
export interface DateSet {
  readonly _tag: "Set";
  readonly kind: "oneOf" | "allOf";
  readonly elements: Array.NonEmptyReadonlyArray<Date | Range>;
}

/**
 * Any EDTF value: a date, an interval or a set.
 *
 * @category models
 * @since 0.11.0
 */
export type Value = Date | Period | DateSet;

/**
 * A date or an interval: the values {@link relates} compares.
 *
 * @category models
 * @since 0.15.0
 */
export type DateOrPeriod = Date | Period;

/**
 * A value's inclusive range of days, each counted from 1970-01-01 in the
 * proleptic Gregorian calendar; `None` where it is unbounded (an open or
 * unknown interval end, a set element `..1760`).
 *
 * @category models
 * @since 0.11.0
 */
export interface Bounds {
  readonly lower: Option.Option<bigint>;
  readonly upper: Option.Option<bigint>;
}

/**
 * Why a string is not EDTF, or a value has no form the conversion asked for.
 * `offset` is the index in `input` where the offending element starts.
 *
 * @example
 * ```ts
 * import { Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * const result = Edtf.parse("2004-13")
 * console.log(Result.isFailure(result) && result.failure.message) // "month 13 is neither 01 to 12 nor a grouping from 21 to 41 (at 0 in \"2004-13\")"
 * ```
 *
 * @category errors
 * @since 0.11.0
 */
export class EdtfError extends Schema.TaggedError<EdtfError, { readonly brand: unique symbol }>()(
  "EdtfError",
  { input: Schema.String, offset: Schema.Int, reason: Schema.String },
) {
  override get message(): string {
    return `${this.reason} (at ${this.offset} in "${this.input}")`;
  }
}

// ---------------------------------------------------------------------------
// Printing
// ---------------------------------------------------------------------------

const mark = (qualifier: Option.Option<Qualifier>): string => Option.getOrElse(qualifier, () => "");

const formatYear = (year: Year): string =>
  `${mark(year.before)}${year.extended ? "Y" : ""}${year.negative ? "-" : ""}${year.digits}${Option.match(year.exponent, { onNone: () => "", onSome: (exponent) => `E${exponent}` })}${Option.match(year.significant, { onNone: () => "", onSome: (start) => `S${start}` })}${mark(year.after)}`;

const formatPart = (part: Part): string => `-${mark(part.before)}${part.digits}${mark(part.after)}`;

const formatDate = (date: Date): string =>
  `${formatYear(date.year)}${Option.match(date.month, { onNone: () => "", onSome: formatPart })}${Option.match(date.day, { onNone: () => "", onSome: formatPart })}${Option.match(date.time, { onNone: () => "", onSome: (text) => `T${text}` })}`;

const formatEndpoint = (end: Endpoint): string =>
  Match.valueTags(end, { Date: formatDate, Open: () => "..", Unknown: () => "" });

const formatElement = (element: Date | Range): string =>
  Match.valueTags(element, {
    Date: formatDate,
    Range: (range) =>
      `${Option.match(range.from, { onNone: () => "", onSome: formatDate })}..${Option.match(range.to, { onNone: () => "", onSome: formatDate })}`,
  });

/**
 * Prints a value exactly as EDTF writes it; `parse(format(v))` gives `v`
 * back, and `format` of a parsed string gives the string back.
 *
 * @example
 * ```ts
 * import { Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * console.log(Edtf.format(Result.getOrThrow(Edtf.parse("?2004-06-~11")))) // "?2004-06-~11"
 * ```
 *
 * @category printing
 * @since 0.11.0
 */
export const format = (value: Value): string =>
  Match.valueTags(value, {
    Date: formatDate,
    Period: (period) => `${formatEndpoint(period.start)}/${formatEndpoint(period.end)}`,
    Set: (set) => {
      const body = Array.join(Array.map(set.elements, formatElement), ",");
      return set.kind === "oneOf" ? `[${body}]` : `{${body}}`;
    },
  });

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

// Years past this magnitude have day counts that would not fit a signed
// 64-bit integer; ISO 8601-2 sets no limit, storage does.
const maxYear = 10n ** 15n;

// A civil date with a bigint year, for the bound arithmetic.
type Civil = readonly [year: bigint, month: number, day: number];

const matches = (pattern: string, count: number): boolean => {
  const written = String(count).padStart(pattern.length, "0");
  return (
    written.length === pattern.length &&
    Array.every(
      Array.range(0, pattern.length - 1),
      (index) => pattern[index] === "X" || pattern[index] === written[index],
    )
  );
};

const yearValue = (year: Year): bigint => {
  const magnitude = BigInt(year.digits) * 10n ** BigInt(Option.getOrElse(year.exponent, () => 0));
  return year.negative ? -magnitude : magnitude;
};

const totalDigits = (year: Year): number =>
  year.digits.length + Option.getOrElse(year.exponent, () => 0);

// The years a year stands for, ascending: one year, every year matching its
// `X` digits, or the run its significant digits cover.
const yearRange = (year: Year): readonly [bigint, bigint] => {
  if (year.digits.includes("X")) {
    const low = BigInt(year.digits.replaceAll("X", "0"));
    const high = BigInt(year.digits.replaceAll("X", "9"));
    return year.negative ? [-high, -low] : [low, high];
  }
  const value = yearValue(year);
  return Option.match(year.significant, {
    onNone: () => [value, value] as const,
    onSome: (significant) => {
      const unit = 10n ** BigInt(totalDigits(year) - significant);
      const magnitude = value < 0n ? -value : value;
      const low = (magnitude / unit) * unit;
      const high = low + unit - 1n;
      return value < 0n ? ([-high, -low] as const) : ([low, high] as const);
    },
  });
};

const candidateYears = (year: Year): ReadonlyArray<bigint> => {
  if (!year.digits.includes("X")) {
    return [yearValue(year)];
  }
  const magnitudes = Array.filter(Array.range(0, 9999), (count) => matches(year.digits, count));
  return year.negative
    ? Array.reverse(Array.map(magnitudes, (magnitude) => -BigInt(magnitude)))
    : Array.map(magnitudes, BigInt);
};

// Sub-year groupings: the first month and the length in months, the
// hemisphere-neutral seasons (21 to 24) spanning both hemispheres' seasons.
// Indexed from month 21.
const groupings = [
  [3, 9],
  [6, 9],
  [3, 9],
  [6, 9],
  [3, 3],
  [6, 3],
  [9, 3],
  [12, 3],
  [9, 3],
  [12, 3],
  [3, 3],
  [6, 3],
  [1, 3],
  [4, 3],
  [7, 3],
  [10, 3],
  [1, 4],
  [5, 4],
  [9, 4],
  [1, 6],
  [7, 6],
] as const;

const grouping = (date: Date): Option.Option<readonly [number, number]> =>
  Option.flatMap(date.month, (month) =>
    month.digits.includes("X") ? Option.none() : Array.get(groupings, Number(month.digits) - 21),
  );

const addMonths = ([year, month, day]: Civil, delta: number): Civil => {
  const index = year * 12n + BigInt(month - 1 + delta);
  const yValue = floorDiv(index, 12n);
  const sum = Number(index - yValue * 12n) + 1;
  return [yValue, sum, Math.min(day, daysInMonth(yValue, sum))];
};

const lastDay = (year: bigint, month: number): Civil => [year, month, daysInMonth(year, month)];

// Like addMonths, but a month's last day stays its month's last day.
const addMonthsToEnd = (civil: Civil, delta: number): Civil => {
  const shifted = addMonths(civil, delta);
  return civil[2] === daysInMonth(civil[0], civil[1]) ? lastDay(shifted[0], shifted[1]) : shifted;
};

const civilDays = ([year, month, day]: Civil): bigint => daysFromCivil(year, month, day);

// The first (or last) civil date a date can stand for, or none when no year,
// month and day it allows make a real date.
const extreme = (date: Date, last: boolean): Option.Option<Civil> => {
  const order = <A>(as: ReadonlyArray<A>): ReadonlyArray<A> => (last ? Array.reverse(as) : as);
  const months = Option.match(date.month, {
    onNone: () => Array.range(1, 12),
    onSome: (month) => Array.filter(Array.range(1, 12), (size) => matches(month.digits, size)),
  });
  const days = Option.match(date.day, {
    onNone: () => Array.range(1, 31),
    onSome: (day) => Array.filter(Array.range(1, 31), (delta) => matches(day.digits, delta)),
  });
  const inYear = (year: bigint): Option.Option<Civil> =>
    Array.findFirst(order(months), (month) =>
      Option.map(
        Array.findFirst(order(days), (day) => day <= daysInMonth(year, month)),
        (day): Civil => [year, month, day],
      ),
    );
  return Array.findFirst(order(candidateYears(date.year)), inYear);
};

interface Qualified {
  readonly year: boolean;
  readonly month: boolean;
  readonly day: boolean;
}

const markedAfter = (part: Option.Option<Marks>): boolean =>
  Option.exists(part, (marks) => Option.isSome(marks.after));
const markedBefore = (part: Option.Option<Marks>): boolean =>
  Option.exists(part, (marks) => Option.isSome(marks.before));

const qualified = (date: Date): Qualified => {
  const dayAfter = markedAfter(date.day);
  const monthAfter = dayAfter || markedAfter(date.month);
  return {
    day: dayAfter || markedBefore(date.day),
    month: monthAfter || markedBefore(date.month),
    year: monthAfter || Option.isSome(date.year.after) || Option.isSome(date.year.before),
  };
};

// The inclusive civil range of one date, unqualified, or why it has none.
const civilRange = (date: Date): Result.Result<readonly [Civil, Civil], string> => {
  const [low, high] = yearRange(date.year);
  if (Option.isSome(date.year.significant)) {
    return Result.succeed([[low, 1, 1], lastDay(high, 12)]);
  }
  const span = grouping(date);
  if (Option.isSome(span)) {
    const [start, length] = span.value;
    const end = addMonths([high, start, 1], length - 1);
    return Result.succeed([[low, start, 1], lastDay(end[0], end[1])]);
  }
  return Option.match(Option.all([extreme(date, false), extreme(date, true)]), {
    onNone: () => Result.fail("no calendar date matches it"),
    onSome: (range) => Result.succeed(range),
  });
};

const dateBounds = (date: Date): Result.Result<readonly [bigint, bigint], string> =>
  Result.map(civilRange(date), ([first, last]) => {
    const qualifiedResult = qualified(date);
    const months = Option.match(grouping(date), {
      onNone: () => 1,
      onSome: ([, length]) => length,
    });
    const [from, to] = qualifiedResult.year
      ? [addMonths(first, -12), addMonthsToEnd(last, 12)]
      : qualifiedResult.month
        ? [addMonths(first, -months), addMonthsToEnd(last, months)]
        : [first, last];
    const widen = !qualifiedResult.year && !qualifiedResult.month && qualifiedResult.day ? 1n : 0n;
    return [civilDays(from) - widen, civilDays(to) + widen];
  });

const boundsOfDate = (date: Date): readonly [bigint, bigint] =>
  Result.getOrElse(dateBounds(date), (): readonly [bigint, bigint] => [0n, 0n]);

const minOption = (
  left: Option.Option<bigint>,
  right: Option.Option<bigint>,
): Option.Option<bigint> =>
  Option.flatMap(left, (xValue) =>
    Option.map(right, (yValue) => (xValue < yValue ? xValue : yValue)),
  );

const maxOption = (
  left: Option.Option<bigint>,
  right: Option.Option<bigint>,
): Option.Option<bigint> =>
  Option.flatMap(left, (xValue) =>
    Option.map(right, (yValue) => (xValue > yValue ? xValue : yValue)),
  );

// An endpoint's date, if it has one: open and unknown ends have none.
const endpointDate = (end: Endpoint): Option.Option<Date> =>
  Match.valueTags(end, {
    Date: Option.some,
    Open: () => Option.none(),
    Unknown: () => Option.none(),
  });

const lowerOf = (end: Option.Option<Date>): Option.Option<bigint> =>
  Option.map(end, (date) => boundsOfDate(date)[0]);

const upperOf = (end: Option.Option<Date>): Option.Option<bigint> =>
  Option.map(end, (date) => boundsOfDate(date)[1]);

const elementBounds = (element: Date | Range): Bounds =>
  Match.valueTags(element, {
    Date: (date) => {
      const [lower, upper] = boundsOfDate(date);
      return { lower: Option.some(lower), upper: Option.some(upper) };
    },
    Range: (range) => ({ lower: lowerOf(range.from), upper: upperOf(range.to) }),
  });

/**
 * A value's inclusive range of days from 1970-01-01 (proleptic Gregorian).
 *
 * - A date covers every day it can stand for: `1985-04` is April 1985,
 *   `19XX` and `1950S2` the twentieth century, `2001-21` (spring, either
 *   hemisphere) March to November.
 * - A qualified component widens the range by one of the coarsest qualified
 *   unit on each side: `1984?` is 1983 to 1985, `2004-?06` May to July 2004
 *   (and `2004-06~`, whose mark reaches the year too, June 2003 to June 2005).
 * - An interval runs from its start's lower bound to its end's upper bound;
 *   an open or unknown end is unbounded.
 * - A set covers every element, `[..1760-12-03]` unbounded below.
 *
 * @example
 * ```ts
 * import { Option, Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * const { lower, upper } = Edtf.bounds(Result.getOrThrow(Edtf.parse("1970-01")))
 * console.log(Option.getOrThrow(lower), Option.getOrThrow(upper)) // 0n 30n
 * ```
 *
 * @category bounds
 * @since 0.11.0
 */
export const bounds = (value: Value): Bounds =>
  Match.valueTags(value, {
    Date: elementBounds,
    Period: (period) => ({
      lower: lowerOf(endpointDate(period.start)),
      upper: upperOf(endpointDate(period.end)),
    }),
    Set: (set) => {
      const all = Array.map(set.elements, elementBounds);
      return {
        lower: Array.reduce(Array.tailNonEmpty(all), Array.headNonEmpty(all).lower, (acc, other) =>
          minOption(acc, other.lower),
        ),
        upper: Array.reduce(Array.tailNonEmpty(all), Array.headNonEmpty(all).upper, (acc, other) =>
          maxOption(acc, other.upper),
        ),
      };
    },
  });

/**
 * The smallest signed 64-bit integer, which {@link sortKey} gives an
 * unbounded lower end.
 *
 * @category bounds
 * @since 0.11.0
 */
export const unboundedLower: bigint = -(2n ** 63n);

/**
 * The largest signed 64-bit integer, which {@link sortKey} gives an
 * unbounded upper end.
 *
 * @category bounds
 * @since 0.11.0
 */
export const unboundedUpper: bigint = 2n ** 63n - 1n;

/**
 * A value's bounds as two signed 64-bit integers, an unbounded end as
 * {@link unboundedLower} or {@link unboundedUpper}: what a storage adapter
 * writes to an `int8` pair or `int8range`. Ordering by the pair agrees with
 * {@link Order} wherever the pairs differ.
 *
 * @example
 * ```ts
 * import { Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * console.log(Edtf.sortKey(Result.getOrThrow(Edtf.parse("1970-01-02/..")))) // [ 1n, 9223372036854775807n ]
 * ```
 *
 * @category bounds
 * @since 0.11.0
 */
export const sortKey = (value: Value): readonly [bigint, bigint] => {
  const { lower, upper } = bounds(value);
  return [
    Option.getOrElse(lower, () => unboundedLower),
    Option.getOrElse(upper, () => unboundedUpper),
  ];
};

/**
 * Orders values by their bounds: lower bound first (unbounded first), then
 * upper bound (unbounded last), then by their printed form, so values with
 * equal bounds still sort the same way everywhere.
 *
 * @example
 * ```ts
 * import { Array, Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * const values = ["1985", "1984?", "../1980", "1985-04"].map((s) => Result.getOrThrow(Edtf.parse(s)))
 * console.log(Array.sort(values, Edtf.Order).map(Edtf.format)) // [ "../1980", "1984?", "1985", "1985-04" ]
 * ```
 *
 * @category ordering
 * @since 0.11.0
 */
export const Order: Ord.Order<Value> = Ord.combine(
  Ord.combine(
    Ord.mapInput(Ord.BigInt, (value: Value) => sortKey(value)[0]),
    Ord.mapInput(Ord.BigInt, (value: Value) => sortKey(value)[1]),
  ),
  Ord.mapInput(Ord.String, format),
);

/**
 * Two values are equivalent when they are written the same way.
 *
 * @example
 * ```ts
 * import { Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * const parse = (s: string) => Result.getOrThrow(Edtf.parse(s))
 * console.log(Edtf.Equivalence(parse("1985-04"), parse("1985-04"))) // true
 * ```
 *
 * @category ordering
 * @since 0.11.0
 */
export const Equivalence: Equiv.Equivalence<Value> = Equiv.mapInput(Equiv.String, format);

// ---------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------

/**
 * How one date or period stands to another, from Allen's interval relations:
 *
 * - `before`, `after`: it ends before the other starts, or starts after the
 *   other ends, with no day in common.
 * - `overlaps`: the two have a day in common.
 * - `contains`, `during`: it covers every day of the other, or the reverse.
 * - `equals`: the two start on the same day and end on the same day.
 *
 * @category relations
 * @since 0.15.0
 */
export type Relation = "before" | "after" | "overlaps" | "contains" | "during" | "equals";

/**
 * Whether a {@link Relation} must hold on every reading of both values
 * (`certainly`) or on at least one (`possibly`).
 *
 * @category relations
 * @since 0.15.0
 */
export type Certainty = "certainly" | "possibly";

/**
 * The days a date or a period may start on, and the days it may end on, each
 * an inclusive range counted from 1970-01-01.
 *
 * @category relations
 * @since 0.15.0
 */
export interface Extent {
  readonly earliestStart: bigint;
  readonly latestStart: bigint;
  readonly earliestEnd: bigint;
  readonly latestEnd: bigint;
}

const endpointRange = (end: Endpoint, open: bigint): readonly [bigint, bigint] =>
  Match.valueTags(end, {
    Date: boundsOfDate,
    Open: (): readonly [bigint, bigint] => [open, open],
    Unknown: (): readonly [bigint, bigint] => [unboundedLower, unboundedUpper],
  });

/**
 * The start and end days a date or a period allows: what {@link relates}
 * compares, and what a storage adapter writes for a database to compare the
 * same way.
 *
 * A period starts on some day of its start and ends on some day of its end,
 * so `1964/2008` starts within 1964. A date is a period from itself to
 * itself: `1985` starts and ends within 1985, and `1985-04-12` is that day.
 * An open start or end is {@link unboundedLower} or {@link unboundedUpper};
 * an unknown one is any day the other end allows, unbounded included.
 *
 * As ranges of days, with the outer range from `earliestStart` to `latestEnd`
 * and the inner one from `latestStart` to `earliestEnd` (which may be empty),
 * `a` possibly overlaps `b` when their outer ranges meet (`&&`), and
 * certainly contains `b` when its inner range contains `b`'s outer one
 * (`@>`).
 *
 * @example
 * ```ts
 * import { Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * console.log(Edtf.extent(Result.getOrThrow(Edtf.parsePeriod("1970-01/1970-02-03"))))
 * // → { earliestStart: 0n, latestStart: 30n, earliestEnd: 33n, latestEnd: 33n }
 * ```
 *
 * @category relations
 * @since 0.15.0
 */
export const extent = (value: DateOrPeriod): Extent => {
  const period: Period = Predicate.isTagged(value, "Date")
    ? { _tag: "Period", start: value, end: value }
    : value;
  const [earliestStart, start] = endpointRange(period.start, unboundedLower);
  const [end, latestEnd] = endpointRange(period.end, unboundedUpper);
  // A period does not end before it starts, whatever its ends' own ranges say.
  return {
    earliestStart,
    latestStart: Ord.min(Ord.BigInt)(start, latestEnd),
    earliestEnd: Ord.max(Ord.BigInt)(end, earliestStart),
    latestEnd,
  };
};

type Test = (a: Extent, b: Extent) => boolean;

const flip =
  (test: Test): Test =>
  (left, right) =>
    test(right, left);

const certainlyBefore: Test = (left, right) => left.latestEnd < right.earliestStart;
const possiblyBefore: Test = (left, right) => left.earliestEnd < right.latestStart;
const certainlyContains: Test = (left, right) =>
  left.latestStart <= right.earliestStart && right.latestEnd <= left.earliestEnd;
const possiblyContains: Test = (left, right) =>
  left.earliestStart <= right.latestStart && right.earliestEnd <= left.latestEnd;

const tests: Readonly<Record<Certainty, Readonly<Record<Relation, Test>>>> = {
  certainly: {
    before: certainlyBefore,
    after: flip(certainlyBefore),
    overlaps: (left, right) =>
      left.latestStart <= right.earliestEnd && right.latestStart <= left.earliestEnd,
    contains: certainlyContains,
    during: flip(certainlyContains),
    equals: (left, right) => certainlyContains(left, right) && certainlyContains(right, left),
  },
  possibly: {
    before: possiblyBefore,
    after: flip(possiblyBefore),
    overlaps: (left, right) =>
      left.earliestStart <= right.latestEnd && right.earliestStart <= left.latestEnd,
    contains: possiblyContains,
    during: flip(possiblyContains),
    equals: (left, right) => possiblyContains(left, right) && possiblyContains(right, left),
  },
};

/**
 * Whether `self` stands in `relation` to `that`, certainly or possibly, by
 * their {@link extent}s. What is certain is always possible too.
 *
 * Two values written alike are not certainly equal unless they are exact: two
 * events of `1985` may fall on different days of it. Use {@link Equivalence}
 * to ask whether they are the same value.
 *
 * @example
 * ```ts
 * import { Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * const term = Result.getOrThrow(Edtf.parsePeriod("1983-03-11/1991-12-20"))
 * const review = Result.getOrThrow(Edtf.parsePeriod("1985/1991"))
 * console.log(Edtf.relates(term, "overlaps", "certainly", review)) // true
 * console.log(Edtf.relates(term, "contains", "certainly", review)) // false
 * console.log(Edtf.relates(term, "contains", "possibly", review)) // true
 * ```
 *
 * @category relations
 * @since 0.15.0
 */
export const relates: {
  (relation: Relation, certainty: Certainty, that: DateOrPeriod): (self: DateOrPeriod) => boolean;
  (self: DateOrPeriod, relation: Relation, certainty: Certainty, that: DateOrPeriod): boolean;
} = dual(
  4,
  (self: DateOrPeriod, relation: Relation, certainty: Certainty, that: DateOrPeriod): boolean =>
    tests[certainty][relation](extent(self), extent(that)),
);

/**
 * Whether `date` falls within `period`: that the period `contains` it. An
 * open end sets no limit; past an unknown end a date is possibly within the
 * period, never certainly.
 *
 * @example
 * ```ts
 * import { Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * const date = Result.getOrThrow(Edtf.parseDate("2020-06-01"))
 * const open = Result.getOrThrow(Edtf.parsePeriod("2010/.."))
 * const unknown = Result.getOrThrow(Edtf.parsePeriod("2010/"))
 * console.log(Edtf.asAt(open, date, "certainly")) // true
 * console.log(Edtf.asAt(unknown, date, "certainly"), Edtf.asAt(unknown, date, "possibly")) // false true
 * ```
 *
 * @category relations
 * @since 0.15.0
 */
export const asAt: {
  (date: Date, certainty: Certainty): (period: Period) => boolean;
  (period: Period, date: Date, certainty: Certainty): boolean;
} = dual(3, (period: Period, date: Date, certainty: Certainty): boolean =>
  relates(period, "contains", certainty, date),
);

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

const datePattern =
  /^([?~%])?(?:Y(-)?(\d+)(?:E(\d+))?|(-)?([\dX]{4}))(?:S(\d+))?([?~%])?(?:-([?~%])?([\dX]{2})([?~%])?(?:-([?~%])?([\dX]{2})([?~%])?(?:T(\d{2}):(\d{2}):(\d{2})(Z|[+-]\d{2}(?::\d{2})?)?)?)?)?$/;

const isQualifier = (text: string): text is Qualifier =>
  text === "?" || text === "~" || text === "%";

const qualifier = (option: Option.Option<string>): Option.Option<Qualifier> =>
  Option.filter(option, isQualifier);

const part = (
  before: Option.Option<string>,
  digits: Option.Option<string>,
  after: Option.Option<string>,
): Option.Option<Part> =>
  Option.map(digits, (text) => ({
    before: qualifier(before),
    digits: text,
    after: qualifier(after),
  }));

const isMarked = (marks: Marks): boolean =>
  Option.isSome(marks.before) || Option.isSome(marks.after);

const checkTime = (
  date: Date,
  hh: number,
  mm: number,
  ss: number,
  zone: Option.Option<string>,
): Option.Option<string> => {
  const unqualified =
    !isMarked(date.year) &&
    !Option.exists(date.month, isMarked) &&
    !Option.exists(date.day, isMarked);
  const offsetOk = Option.match(zone, {
    onNone: () => true,
    onSome: (offset) =>
      offset === "Z" ||
      (Number(offset.slice(1, 3)) <= 14 && (offset.length === 3 || Number(offset.slice(4)) <= 59)),
  });
  return !unqualified || date.year.digits.includes("X") || !Option.isSome(date.day)
    ? Option.some("a time needs a fully specified, unqualified date")
    : Option.exists(date.month, (match) => match.digits.includes("X")) ||
        Option.exists(date.day, (data) => data.digits.includes("X"))
      ? Option.some("a time needs a fully specified, unqualified date")
      : hh > 23 || mm > 59 || ss > 59 || !offsetOk
        ? Option.some("time of day out of range")
        : Option.none();
};

const firstFailed = (checks: ReadonlyArray<readonly [boolean, string]>): Option.Option<string> =>
  Option.map(
    Array.findFirst(checks, ([failed]) => failed),
    ([, reason]) => reason,
  );

/** The largest exponent of a year within {@link maxYear}. */
const maxExponent = 15;

const yearError = (date: Date): Option.Option<string> => {
  const { year } = date;
  const yearHasX = year.digits.includes("X");
  // Checked before the power is computed: `Y1E999999999` has a billion digits.
  if (Option.exists(year.exponent, (exponent) => exponent > maxExponent)) {
    return Option.some(`a year beyond ${maxYear} has no day count that fits 64 bits`);
  }
  const magnitude = yearHasX
    ? 0n
    : BigInt(year.digits) * 10n ** BigInt(Option.getOrElse(year.exponent, () => 0));
  return firstFailed([
    [
      year.extended && Option.isNone(year.exponent) && year.digits.length <= 4,
      "a Y year has more than four digits (or an exponent)",
    ],
    [year.extended && Option.isSome(date.month), "a Y year has no month or day"],
    [year.negative && !yearHasX && magnitude === 0n, "year zero has no sign"],
    [magnitude > maxYear, `a year beyond ${maxYear} has no day count that fits 64 bits`],
    [
      Option.exists(year.significant, (start) => start < 1 || start > totalDigits(year)),
      "significant digits must be from 1 to the number of digits in the year",
    ],
    [Option.isSome(year.significant) && yearHasX, "a year with significant digits has no X digits"],
    [
      Option.isSome(year.significant) && Option.isSome(date.month),
      "a year with significant digits has no month or day",
    ],
  ]);
};

const isMonthOrGrouping = (count: number): boolean =>
  (count >= 1 && count <= 12) || (count >= 21 && count <= 41);

const monthError = (date: Date): Option.Option<string> =>
  Option.flatMap(date.month, (month) =>
    month.digits.includes("X")
      ? Array.some(Array.range(1, 12), (size) => matches(month.digits, size))
        ? Option.none()
        : Option.some(`month ${month.digits} matches no month`)
      : firstFailed([
          [
            !isMonthOrGrouping(Number(month.digits)),
            `month ${month.digits} is neither 01 to 12 nor a grouping from 21 to 41`,
          ],
          [Number(month.digits) >= 21 && Option.isSome(date.day), "a grouping has no day"],
        ]),
  );

// Checks that apply to a date's components, before its days are counted.
const dateError = (date: Date): Option.Option<string> =>
  Option.orElse(yearError(date), () => monthError(date));

const parseMatch = (text: string, match: RegExpExecArray): Result.Result<Date, string> => {
  const group = (index: number): Option.Option<string> => Option.fromUndefinedOr(match[index]);
  const extended = Option.isSome(group(3));
  const time = group(15);
  const date: Date = {
    _tag: "Date",
    year: {
      before: qualifier(group(1)),
      negative: Option.contains(group(extended ? 2 : 5), "-"),
      digits: Option.getOrElse(group(extended ? 3 : 6), () => ""),
      extended,
      exponent: Option.map(group(4), Number),
      significant: Option.map(group(7), Number),
      after: qualifier(group(8)),
    },
    month: part(group(9), group(10), group(11)),
    day: part(group(12), group(13), group(14)),
    time: Option.map(time, () => text.slice(text.indexOf("T") + 1)),
  };
  const timeError = Option.flatMap(time, (hh) =>
    checkTime(date, Number(hh), Number(match[16]), Number(match[17]), group(18)),
  );
  return Option.match(
    Option.orElse(dateError(date), () => timeError),
    {
      onSome: (reason) => Result.fail(reason),
      onNone: () => Result.map(civilRange(date), () => date),
    },
  );
};

const parseDateText = (text: string): Result.Result<Date, string> =>
  Option.match(Option.fromNullishOr(datePattern.exec(text)), {
    onNone: () => Result.fail(`expected an EDTF date, got "${text}"`),
    onSome: (match) => parseMatch(text, match),
  });

interface Piece<A> {
  readonly value: A;
  readonly offset: number;
}

const failAt = (input: string, offset: number, reason: string): Result.Result<never, EdtfError> =>
  Result.fail(new EdtfError({ input, offset, reason }));

const dateAt = (input: string, text: string, offset: number): Result.Result<Date, EdtfError> =>
  Result.mapError(parseDateText(text), (reason) => new EdtfError({ input, offset, reason }));

const endpointAt = (
  input: string,
  text: string,
  offset: number,
): Result.Result<Endpoint, EdtfError> =>
  text === ".."
    ? Result.succeed({ _tag: "Open" })
    : text === ""
      ? Result.succeed({ _tag: "Unknown" })
      : dateAt(input, text, offset);

const elementAt = (input: string, piece: Piece<string>): Result.Result<Date | Range, EdtfError> => {
  const at = piece.value.indexOf("..");
  if (at < 0) {
    return dateAt(input, piece.value, piece.offset);
  }
  const fromText = piece.value.slice(0, at);
  const toText = piece.value.slice(at + 2);
  const side = (text: string, offset: number) =>
    text === ""
      ? Result.succeed(Option.none<Date>())
      : Result.map(dateAt(input, text, offset), Option.some);
  return Result.flatMap(side(fromText, piece.offset), (from) =>
    Result.flatMap(
      side(toText, piece.offset + at + 2),
      (to): Result.Result<Date | Range, EdtfError> => {
        const range: Range = { _tag: "Range", from, to };
        return Option.isNone(from) && Option.isNone(to)
          ? failAt(input, piece.offset, "a range needs at least one end")
          : Option.exists(lowerOf(from), (low) => Option.exists(upperOf(to), (high) => low > high))
            ? failAt(input, piece.offset, "a range's start is after its end")
            : Result.succeed(range);
      },
    ),
  );
};

// Splits `text` (starting at `offset` in the input) on commas.
const split = (text: string, offset: number): ReadonlyArray<Piece<string>> =>
  Array.reduce(text.split(","), Array.empty<Piece<string>>(), (pieces, value) => {
    const previous = Array.last(pieces);
    const start = Option.match(previous, {
      onNone: () => offset,
      onSome: (piece) => piece.offset + piece.value.length + 1,
    });
    return Array.append(pieces, { value, offset: start });
  });

const parseSet = (input: string): Result.Result<DateSet, EdtfError> => {
  const kind = input.startsWith("[") ? "oneOf" : "allOf";
  const close = kind === "oneOf" ? "]" : "}";
  if (!input.endsWith(close)) {
    return failAt(input, input.length, `expected "${close}"`);
  }
  const pieces = split(input.slice(1, -1), 1);
  return Result.flatMap(
    Result.all(Array.map(pieces, (piece) => elementAt(input, piece))),
    (elements) =>
      Array.isArrayNonEmpty(elements)
        ? Result.succeed({ _tag: "Set", kind, elements })
        : failAt(input, 1, "a set has at least one element"),
  );
};

const parseInterval = (input: string, slash: number): Result.Result<Period, EdtfError> =>
  Result.flatMap(endpointAt(input, input.slice(0, slash), 0), (start) =>
    Result.flatMap(
      endpointAt(input, input.slice(slash + 1), slash + 1),
      (end): Result.Result<Period, EdtfError> =>
        !Predicate.isTagged(start, "Date") && !Predicate.isTagged(end, "Date")
          ? failAt(input, 0, "an interval needs at least one date")
          : Option.exists(lowerOf(endpointDate(start)), (low) =>
                Option.exists(upperOf(endpointDate(end)), (high) => low > high),
              )
            ? failAt(input, slash + 1, "an interval's start is after its end")
            : Result.succeed({ _tag: "Period", start, end }),
    ),
  );

/**
 * Parses an EDTF string (levels 0 to 2) into a {@link Value}.
 *
 * Besides the grammar it checks that each date is a real one (`2004-02-30`
 * fails, `XXXX-02-29` does not), that an interval's start is not after its
 * end, and that years stay within ±10¹⁵, whose day counts fit 64 bits.
 *
 * @example
 * ```ts
 * import { Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * const value = Result.getOrThrow(Edtf.parse("1984?/2004-06~"))
 * console.log(value._tag) // "Period"
 * ```
 *
 * @category parsing
 * @since 0.11.0
 */
export const parse = (input: string): Result.Result<Value, EdtfError> => {
  if (input.startsWith("[") || input.startsWith("{")) {
    return parseSet(input);
  }
  const slash = input.indexOf("/");
  return slash >= 0 ? parseInterval(input, slash) : dateAt(input, input, 0);
};

/**
 * Parses a single EDTF date, failing on an interval or a set.
 *
 * @example
 * ```ts
 * import { Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * console.log(Result.isSuccess(Edtf.parseDate("156X-12-25"))) // true
 * console.log(Result.isSuccess(Edtf.parseDate("1964/2008"))) // false
 * ```
 *
 * @category parsing
 * @since 0.11.0
 */
export const parseDate = (input: string): Result.Result<Date, EdtfError> =>
  Result.flatMap(parse(input), (value) =>
    Predicate.isTagged(value, "Date")
      ? Result.succeed(value)
      : failAt(input, 0, "expected a single date"),
  );

/**
 * Parses an EDTF interval, failing on a single date or a set.
 *
 * @example
 * ```ts
 * import { Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * console.log(Result.isSuccess(Edtf.parsePeriod("1985-04-12/.."))) // true
 * ```
 *
 * @category parsing
 * @since 0.11.0
 */
export const parsePeriod = (input: string): Result.Result<Period, EdtfError> =>
  Result.flatMap(parse(input), (value) =>
    Predicate.isTagged(value, "Period")
      ? Result.succeed(value)
      : failAt(input, 0, "expected an interval"),
  );

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const fromString = <A extends Value>(
  name: string,
  is: Predicate.Refinement<unknown, A>,
  decode: (input: string) => Result.Result<A, EdtfError>,
) =>
  stringCodec({
    identifier: `Edtf${name}`,
    expected: `an EDTF ${name.toLowerCase()}`,
    is,
    decode,
    encode: (value) => Result.succeed(format(value)),
  });

// The declared side holds only values this module's decoders built.
const isDate: Predicate.Refinement<unknown, Date> = (input): input is Date =>
  Predicate.isTagged(input, "Date");
const isPeriod: Predicate.Refinement<unknown, Period> = (input): input is Period =>
  Predicate.isTagged(input, "Period");
const isDateOrPeriod: Predicate.Refinement<unknown, DateOrPeriod> = Predicate.or(isDate, isPeriod);
const isValue: Predicate.Refinement<unknown, Value> = (input): input is Value =>
  Predicate.isTagged(input, "Date") ||
  Predicate.isTagged(input, "Period") ||
  Predicate.isTagged(input, "Set");

/**
 * A `Schema` from an EDTF string to a single {@link Date}; encodes with
 * {@link format}.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * const born = Schema.decodeUnknownSync(Edtf.Date)("1985-04~")
 * console.log(Schema.encodeSync(Edtf.Date)(born)) // "1985-04~"
 * ```
 *
 * @category schemas
 * @since 0.11.0
 */
export const Date = fromString("Date", isDate, parseDate);

/**
 * A `Schema` from an EDTF interval string to a {@link Period}.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * const valid = Schema.decodeUnknownSync(Edtf.Period)("1964/2008")
 * console.log(valid.start._tag, valid.end._tag) // "Date" "Date"
 * ```
 *
 * @category schemas
 * @since 0.11.0
 */
export const Period = fromString("Period", isPeriod, parsePeriod);

/**
 * A `Schema` from an EDTF date or interval string to a {@link DateOrPeriod}.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * console.log(Schema.decodeUnknownSync(Edtf.DateOrPeriod)("1985/..")._tag) // "Period"
 * ```
 *
 * @category schemas
 * @since 0.15.0
 */
export const DateOrPeriod = fromString("DateOrPeriod", isDateOrPeriod, (input) =>
  Result.flatMap(parse(input), (value) =>
    Predicate.isTagged(value, "Set")
      ? failAt(input, 0, "expected a date or an interval")
      : Result.succeed(value),
  ),
);

/**
 * A `Schema` from any EDTF string (a date, an interval or a set) to a
 * {@link Value}.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * console.log(Schema.decodeUnknownSync(Edtf.Value)("[1667,1668,1670..1672]")._tag) // "Set"
 * ```
 *
 * @category schemas
 * @since 0.11.0
 */
export const Value = fromString("Value", isValue, parse);

// ---------------------------------------------------------------------------
// Dates with a precision
// ---------------------------------------------------------------------------

/**
 * The precisions of a date, numbered as Wikibase numbers them: 11 a day, 10
 * a month, 9 a year, 8 a decade, 7 a century, 6 a millennium, and 5 down to
 * 0 ten thousand years down to a billion years.
 *
 * @example
 * ```ts
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * console.log(Edtf.Precision.century) // 7
 * ```
 *
 * @category precision
 * @since 0.11.0
 */
export const Precision = {
  billionYears: 0,
  hundredMillionYears: 1,
  tenMillionYears: 2,
  millionYears: 3,
  hundredThousandYears: 4,
  tenThousandYears: 5,
  millennium: 6,
  century: 7,
  decade: 8,
  year: 9,
  month: 10,
  day: 11,
} as const;

/**
 * The calendar a date with a precision is written in.
 *
 * @category precision
 * @since 0.11.0
 */
export type Calendar = "gregorian" | "julian";

/**
 * A date with a precision and a calendar, as a Wikibase time value carries
 * one. Years are astronomical (year 0 is 1 BC). Below month precision the
 * month and day are 0, and below day precision the day is 0.
 *
 * @category precision
 * @since 0.11.0
 */
export interface Dated {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly precision: number;
  readonly calendar: Calendar;
}

const noMarks: Marks = { before: Option.none(), after: Option.none() };

const plainYear = (year: number, digits: string): Year => ({
  ...noMarks,
  negative: year < 0,
  digits,
  extended: false,
  exponent: Option.none(),
  significant: Option.none(),
});

const extendedYear = (year: number, significant: Option.Option<number>): Year => ({
  ...noMarks,
  negative: year < 0,
  digits: String(Math.abs(year)),
  extended: true,
  exponent: Option.none(),
  significant,
});

const makeDate = (year: Year, month: Option.Option<number>, day: Option.Option<number>): Date => ({
  _tag: "Date",
  year,
  month: Option.map(month, (size) => ({ ...noMarks, digits: String(size).padStart(2, "0") })),
  day: Option.map(day, (delta) => ({ ...noMarks, digits: String(delta).padStart(2, "0") })),
  time: Option.none(),
});

const conversionError = (dated: Dated, reason: string): EdtfError =>
  new EdtfError({
    input: `${dated.year}-${dated.month}-${dated.day} (precision ${dated.precision}, ${dated.calendar})`,
    offset: 0,
    reason,
  });

const datedError = ({ year, month, day, precision }: Dated): Option.Option<string> =>
  firstFailed([
    [
      !Number.isInteger(precision) || precision < 0 || precision > 11,
      `precision ${precision} is not one of 0 to 11`,
    ],
    [
      !Number.isSafeInteger(year) || BigInt(Math.abs(year)) > maxYear,
      `year ${year} is not an integer within ±${maxYear}`,
    ],
    [
      precision >= 10 && String(Math.abs(year)).length > 4,
      "EDTF writes a month or day only in a four-digit year",
    ],
    [
      precision >= 10 && (!Number.isInteger(month) || month < 1 || month > 12),
      `month ${month} is not one of 1 to 12`,
    ],
    [
      precision === 11 && (!Number.isInteger(day) || day < 1 || day > 31),
      `day ${day} is not one of 1 to 31`,
    ],
  ]);

// A day-precision date, converted from the Julian calendar if it is one.
const fromDatedDay = (dated: Dated): Result.Result<Date, string> => {
  const { year, month, day, calendar } = dated;
  const days =
    calendar === "julian"
      ? daysFromJulian(BigInt(year), month, day)
      : daysFromCivil(BigInt(year), month, day);
  const [yValue, size, delta] = civilFromDays(days);
  const roundTrips =
    calendar === "julian"
      ? Array.every(
          Array.zip(julianFromDays(days).slice(1), [month, day]),
          ([first, second]) => first === second,
        )
      : size === month && delta === day;
  if (!roundTrips) {
    return Result.fail(
      `${year}-${month}-${day} is not a ${calendar === "julian" ? "Julian" : "Gregorian"} date`,
    );
  }
  const written = String(Math.abs(Number(yValue)));
  return written.length > 4
    ? Result.fail("EDTF writes a month or day only in a four-digit year")
    : Result.succeed(
        makeDate(
          plainYear(Number(yValue), written.padStart(4, "0")),
          Option.some(size),
          Option.some(delta),
        ),
      );
};

// A month-precision or coarser date: the calendar only matters to days.
const fromDatedCoarse = ({ year, month, precision }: Dated): Result.Result<Date, string> => {
  const digits = String(Math.abs(year));
  const padded = digits.padStart(4, "0");
  if (precision === 10) {
    return Result.succeed(makeDate(plainYear(year, padded), Option.some(month), Option.none()));
  }
  if (precision === 9) {
    const written = digits.length > 4 ? extendedYear(year, Option.none()) : plainYear(year, padded);
    return Result.succeed(makeDate(written, Option.none(), Option.none()));
  }
  const hidden = 9 - precision;
  if (precision >= 6 && digits.length <= 4) {
    const masked = `${padded.slice(0, 4 - hidden)}${"X".repeat(hidden)}`;
    return Result.succeed(makeDate(plainYear(year, masked), Option.none(), Option.none()));
  }
  const significant = digits.length - hidden;
  return significant < 1
    ? Result.fail(`year ${year} has no digit left at precision ${precision}`)
    : Result.succeed(
        makeDate(extendedYear(year, Option.some(significant)), Option.none(), Option.none()),
      );
};

/**
 * Converts a date with a precision and a calendar to EDTF, as ISO 8601-2
 * writes it in the proleptic Gregorian calendar.
 *
 * - Day, month and year precision are level 0 (`1985-04-12`, `1985-04`,
 *   `1985`); a year beyond four digits is a `Y` year (`Y170000002`).
 * - Decade, century and millennium are unspecified digits (`201X`, `19XX`,
 *   `1XXX`), so a century is the years sharing its first two digits, not
 *   Wikibase's ordinal century (`19XX` is 1900 to 1999, not 1901 to 2000).
 * - Coarser precisions are `Y` years with significant digits:
 *   `-13798000000` at a billion years is `Y-13798000000S2`.
 * - A Julian date at day precision moves to the Gregorian day it fell on;
 *   at month precision and coarser its numbers are kept as they are, since a
 *   Julian month or year straddles two Gregorian ones.
 *
 * Fails for a precision outside 0 to 11 (EDTF has no hour or minute
 * precision), a month or day out of range, a day or month in a year beyond
 * four digits, and a value too small for its precision to keep a digit.
 *
 * @example
 * ```ts
 * import { Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * const date = Edtf.fromDated({ year: 1582, month: 10, day: 5, precision: 11, calendar: "julian" })
 * console.log(Edtf.format(Result.getOrThrow(date))) // "1582-10-15"
 * ```
 *
 * @category precision
 * @since 0.11.0
 */
export const fromDated = (dated: Dated): Result.Result<Date, EdtfError> =>
  Result.mapError(
    Option.match(datedError(dated), {
      onSome: (reason) => Result.fail(reason),
      onNone: () => (dated.precision === 11 ? fromDatedDay(dated) : fromDatedCoarse(dated)),
    }),
    (reason) => conversionError(dated, reason),
  );

/**
 * Converts an EDTF date back to a date with a precision, in the calendar
 * asked for: the inverse of {@link fromDated} on everything it writes.
 *
 * Fails for what a precision cannot say: a qualified date, a time of day,
 * a sub-year grouping, unspecified month or day digits, or unspecified year
 * digits other than trailing ones.
 *
 * @example
 * ```ts
 * import { Result } from "effect"
 * import * as Edtf from "@thomasfosterau/effect-ext/Edtf"
 *
 * const dated = Result.getOrThrow(Edtf.toDated(Result.getOrThrow(Edtf.parseDate("19XX")), "gregorian"))
 * console.log(dated.year, dated.precision) // 1900 7
 * ```
 *
 * @category precision
 * @since 0.11.0
 */
export const toDated = (date: Date, calendar: Calendar): Result.Result<Dated, EdtfError> => {
  const refuse = (reason: string) =>
    Result.fail(new EdtfError({ input: formatDate(date), offset: 0, reason }));
  const { year } = date;
  const marked =
    isMarked(year) || Option.exists(date.month, isMarked) || Option.exists(date.day, isMarked);
  if (marked || Option.isSome(date.time) || Option.isSome(grouping(date))) {
    return refuse("a precision has no qualification, time of day or sub-year grouping");
  }
  if (
    Option.exists(date.month, (match) => match.digits.includes("X")) ||
    Option.exists(date.day, (data) => data.digits.includes("X"))
  ) {
    return refuse("a precision has no unspecified month or day digits");
  }
  const value = Number(yearValue({ ...year, digits: year.digits.replaceAll("X", "0") }));
  const hidden = year.digits.length - year.digits.replace(/X+$/, "").length;
  if (year.digits.slice(0, year.digits.length - hidden).includes("X") || hidden > 3) {
    return refuse("a precision hides only the last one to three year digits");
  }
  if (Option.isSome(date.month) && Option.isSome(date.day)) {
    const [month, day] = [Number(date.month.value.digits), Number(date.day.value.digits)];
    const [yValue, size, delta] =
      calendar === "julian"
        ? julianFromDays(daysFromCivil(BigInt(value), month, day))
        : [BigInt(value), month, day];
    return Result.succeed({
      year: Number(yValue),
      month: size,
      day: delta,
      precision: 11,
      calendar,
    });
  }
  const precision = Option.isSome(date.month)
    ? 10
    : Option.match(year.significant, {
        onNone: () => 9 - hidden,
        onSome: (significant) => 9 - (totalDigits(year) - significant),
      });
  return precision < 0
    ? refuse("the precision is coarser than a billion years")
    : Result.succeed({
        year: value,
        month: Option.match(date.month, {
          onNone: () => 0,
          onSome: (match) => Number(match.digits),
        }),
        day: 0,
        precision,
        calendar,
      });
};
