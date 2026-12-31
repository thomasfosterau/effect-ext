/**
 * EDTF: every level 0 to 2 example of the Library of Congress specification
 * round-trips, the bounds the specification's reading implies, ordering
 * against the integer encoding, and the date-with-precision conversion.
 */
import * as fc from "fast-check";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import * as Edtf from "@thomasfosterau/effect-ext/Edtf";
import { daysFromCivil } from "../../src/internal/time/edtf-calendar.ts";
import { certainty, nearbyText, relatesByReadings, relation } from "./edtf-readings.ts";

const getOrFail = Result.getOrThrowWith((error: Edtf.EdtfError) => error);

// fast-check's `assert` throws on a counterexample, which fails the test.
const assertProperty = <Ts>(property: fc.IProperty<Ts>): void => fc.assert(property);

const parse = (input: string): Edtf.Value => getOrFail(Edtf.parse(input));

const reason = (input: string): string =>
  Result.match(Edtf.parse(input), { onSuccess: () => "", onFailure: (error) => error.reason });

const day = (year: number, month: number, delta: number): bigint =>
  daysFromCivil(BigInt(year), month, delta);

const unbounded = "unbounded";
type End = bigint | typeof unbounded;

const range = (input: string): readonly [End, End] => {
  const { lower, upper } = Edtf.bounds(parse(input));
  const end = Option.getOrElse((): End => unbounded);
  return [end(lower), end(upper)];
};

// https://www.loc.gov/standards/datetime/ (2019), every example by level.
const level0 = [
  "1985-04-12",
  "1985-04",
  "1985",
  "1985-04-12T23:20:30",
  "1985-04-12T23:20:30Z",
  "1985-04-12T23:20:30-04",
  "1985-04-12T23:20:30+04:30",
  "1964/2008",
  "2004-06/2006-08",
  "2004-02-01/2005-02-08",
  "2004-02-01/2005-02",
  "2004-02-01/2005",
  "2005/2006-02",
];

const level1 = [
  "Y170000002",
  "Y-170000002",
  "2001-21",
  "2003-22",
  "2000-23",
  "2010-24",
  "1984?",
  "2004-06~",
  "2004-06-11%",
  "201X",
  "20XX",
  "2004-XX",
  "1985-04-XX",
  "1985-XX-XX",
  "1985-04-12/..",
  "1985-04/..",
  "1985/..",
  "../1985-04-12",
  "../1985-04",
  "../1985",
  "1985-04-12/",
  "1985-04/",
  "1985/",
  "/1985-04-12",
  "/1985-04",
  "/1985",
  "-1985",
  "1984~/2004-06",
  "1984/2004-06~",
  "1984~/2004~",
  "1984?/2004%",
  "1984-06?/2004-08?",
  "1984-06-02?/2004-08-08~",
  "1984-06-02?/..",
];

const level2 = [
  "Y-17E7",
  "1950S2",
  "Y171010000S3",
  "Y3388E2S3",
  "2001-34",
  "[1667,1668,1670..1672]",
  "[..1760-12-03]",
  "[1760-12..]",
  "[1667,1760-12]",
  "[1760-01,1760-02,1760-12..]",
  "{1667,1668,1670..1672}",
  "{1960,1961-12}",
  "{..1984}",
  "2004?-06-11",
  "2004-06~-11",
  "?2004-06-~11",
  "2004-%06-11",
  "156X-12-25",
  "15XX-12-25",
  "XXXX-12-XX",
  "1XXX-XX",
  "1XXX-12",
  "1984-1X",
  "2004-06-~01/2004-06-~20",
  "2004-06-XX/2004-07-03",
];

describe("Edtf.parse and Edtf.format", () => {
  it.each([...level0, ...level1, ...level2])("round-trips %s", (input) => {
    expect(Edtf.format(parse(input))).toBe(input);
  });

  it.each([
    ["2004-13", "neither 01 to 12"],
    ["2004-02-30", "no calendar date"],
    ["2003-02-29", "no calendar date"],
    ["XXXX-02-30", "no calendar date"],
    ["1985-04-12T24:00:00", "out of range"],
    ["1985-04-XXT10:00:00", "fully specified"],
    ["1985-04-12?T10:00:00", "fully specified"],
    ["-0000", "year zero"],
    ["Y1985", "more than four digits"],
    ["Y17000-01", "no month or day"],
    ["1950S5", "significant digits"],
    ["19XXS1", "no X digits"],
    ["2001-21-03", "grouping has no day"],
    ["2004-2X", "matches no month"],
    ["2008/1964", "start is after its end"],
    ["/", "at least one date"],
    ["../..", "at least one date"],
    ["[1670..1667]", "start is after its end"],
    ["[..]", "at least one end"],
    ["[1667", 'expected "]"'],
    ["Y-1000000000000000000", "fits 64 bits"],
    ["1985-4-12", "expected an EDTF date"],
  ])("rejects %s", (input, expected) => {
    expect(reason(input)).toContain(expected);
  });

  it("points at the offending element", () => {
    const error = Result.getFailure(Edtf.parse("[1667,2004-13]"));
    expect(Option.map(error, (entry) => entry.offset)).toEqual(Option.some(6));
  });

  it("keeps an unspecified year that has a leap day", () => {
    expect(range("XXXX-02-29")).toEqual([day(0, 2, 29), day(9996, 2, 29)]);
  });
});

describe("Edtf.parse on a huge exponent", () => {
  it.each(["Y1E16", "Y-17E777777777", "Y1E0440404040440404", "[Y0E999999999S1]"])(
    "refuses %s without computing the year",
    (input) => {
      expect(Result.isFailure(Edtf.parse(input))).toBe(true);
    },
  );
});

describe("Edtf.bounds", () => {
  it.each<[string, readonly [End, End]]>([
    ["1985-04-12", [day(1985, 4, 12), day(1985, 4, 12)]],
    ["1985-04", [day(1985, 4, 1), day(1985, 4, 30)]],
    ["1985", [day(1985, 1, 1), day(1985, 12, 31)]],
    ["1985-04-12T23:20:30+04:30", [day(1985, 4, 12), day(1985, 4, 12)]],
    ["-1985", [day(-1985, 1, 1), day(-1985, 12, 31)]],
    ["201X", [day(2010, 1, 1), day(2019, 12, 31)]],
    ["-201X", [day(-2019, 1, 1), day(-2010, 12, 31)]],
    ["1985-XX-XX", [day(1985, 1, 1), day(1985, 12, 31)]],
    ["1984-1X", [day(1984, 10, 1), day(1984, 12, 31)]],
    ["156X-12-25", [day(1560, 12, 25), day(1569, 12, 25)]],
    ["1950S2", [day(1900, 1, 1), day(1999, 12, 31)]],
    ["Y-17E7", [day(-170000000, 1, 1), day(-170000000, 12, 31)]],
    ["Y171010000S3", [day(171000000, 1, 1), day(171999999, 12, 31)]],
    ["2001-21", [day(2001, 3, 1), day(2001, 11, 30)]],
    ["2001-22", [day(2001, 6, 1), day(2002, 2, 28)]],
    ["2001-28", [day(2001, 12, 1), day(2002, 2, 28)]],
    ["2001-34", [day(2001, 4, 1), day(2001, 6, 30)]],
    ["2001-41", [day(2001, 7, 1), day(2001, 12, 31)]],
    ["1984?", [day(1983, 1, 1), day(1985, 12, 31)]],
    ["2004-06~", [day(2003, 6, 1), day(2005, 6, 30)]],
    ["2004-?06", [day(2004, 5, 1), day(2004, 7, 31)]],
    ["2004-06-11%", [day(2003, 6, 11), day(2005, 6, 11)]],
    ["2004?-06-11", [day(2003, 6, 11), day(2005, 6, 11)]],
    ["2004-%06-11", [day(2004, 5, 11), day(2004, 7, 11)]],
    ["2004-06-~11", [day(2004, 6, 10), day(2004, 6, 12)]],
    ["2001-21~", [day(2000, 3, 1), day(2002, 11, 30)]],
    ["2001-?21", [day(2000, 6, 1), day(2002, 8, 31)]],
    ["2003-02?", [day(2002, 2, 1), day(2004, 2, 29)]],
    ["1964/2008", [day(1964, 1, 1), day(2008, 12, 31)]],
    ["1985-04-12/..", [day(1985, 4, 12), unbounded]],
    ["/1985", [unbounded, day(1985, 12, 31)]],
    ["[1667,1668,1670..1672]", [day(1667, 1, 1), day(1672, 12, 31)]],
    ["[..1760-12-03]", [unbounded, day(1760, 12, 3)]],
    ["{1960,1961-12}", [day(1960, 1, 1), day(1961, 12, 31)]],
  ])("%s", (input, expected) => {
    expect(range(input)).toEqual(expected);
  });

  it("puts every bound of an in-range year inside 64 bits", () => {
    const [lower, upper] = Edtf.sortKey(parse("Y-1000000000000000"));
    expect(lower > Edtf.unboundedLower && upper < Edtf.unboundedUpper).toBe(true);
  });
});

// Arbitrary values: dates with every optional feature, intervals and sets.
const qualifier = fc.option(fc.constantFrom("?", "~", "%"), { nil: "" });
const year4 = fc.integer({ min: 0, max: 9999 }).map((count) => String(count).padStart(4, "0"));
const plainDate = fc
  .tuple(
    fc.boolean(),
    year4,
    fc.option(fc.integer({ min: 1, max: 12 }), { nil: undefined }),
    fc.integer({ min: 1, max: 28 }),
    fc.boolean(),
    qualifier,
    qualifier,
    fc.integer({ min: 0, max: 4 }),
  )
  .map(([negative, year, month, delta, withDay, q1, q2, xs]) => {
    const sign = negative && year !== "0000" ? "-" : "";
    const masked = `${year.slice(0, 4 - xs)}${"X".repeat(xs)}`;
    const message = month === undefined ? "" : `-${q1}${String(month).padStart(2, "0")}`;
    const dd = month !== undefined && withDay ? `-${String(delta).padStart(2, "0")}` : "";
    return `${sign}${masked}${message}${dd}${q2}`;
  });
const deepDate = fc
  .tuple(fc.boolean(), fc.bigInt({ min: 10000n, max: 10n ** 14n }), fc.integer({ min: 1, max: 5 }))
  .map(
    ([negative, magnitude, significant]) => `Y${negative ? "-" : ""}${magnitude}S${significant}`,
  );
const anyDate = fc.oneof({ weight: 4, arbitrary: plainDate }, { weight: 1, arbitrary: deepDate });
const endpoint = fc.oneof({ weight: 4, arbitrary: anyDate }, fc.constant(".."), fc.constant(""));
const anyValue = fc.oneof(
  anyDate,
  fc.tuple(endpoint, endpoint).map(([left, right]) => `${left}/${right}`),
  fc.array(anyDate, { minLength: 1, maxLength: 4 }).map((dates) => `[${dates.join(",")}]`),
);
const parsed = anyValue
  .map((input) => Edtf.parse(input))
  .filter(Result.isSuccess)
  .map((result) => result.success);

const compareKeys = (left: readonly [bigint, bigint], right: readonly [bigint, bigint]): number =>
  left[0] !== right[0]
    ? left[0] < right[0]
      ? -1
      : 1
    : left[1] !== right[1]
      ? left[1] < right[1]
        ? -1
        : 1
      : 0;

describe("Edtf.Order", () => {
  it("agrees with the integer encoding wherever the keys differ", () => {
    assertProperty(
      fc.property(parsed, parsed, (left, right) => {
        const byKey = compareKeys(Edtf.sortKey(left), Edtf.sortKey(right));
        return byKey === 0 || Edtf.Order(left, right) === byKey;
      }),
    );
  });

  it("is a total order that matches Equivalence", () => {
    assertProperty(
      fc.property(parsed, parsed, (left, right) => {
        const ab = Edtf.Order(left, right);
        return ab === -Edtf.Order(right, left) && (ab === 0) === Edtf.Equivalence(left, right);
      }),
    );
  });

  it("round-trips every value it generates", () => {
    assertProperty(
      fc.property(parsed, (value) => Edtf.format(parse(Edtf.format(value))) === Edtf.format(value)),
    );
  });

  it("keeps lower at or below upper", () => {
    assertProperty(
      fc.property(parsed, (value) => {
        const [lower, upper] = Edtf.sortKey(value);
        return lower <= upper;
      }),
    );
  });

  it("sorts open-ended and qualified values around plain ones", () => {
    const sorted = Array.sort(
      Array.map(["1985", "1984?", "../1980", "1985-04", "1985/.."], parse),
      Edtf.Order,
    );
    expect(Array.map(sorted, Edtf.format)).toEqual([
      "../1980",
      "1984?",
      "1985",
      "1985/..",
      "1985-04",
    ]);
  });
});

describe("Edtf schemas", () => {
  it("decodes and encodes through the string", () => {
    const decoded = Schema.decodeSync(Edtf.Value)("{1960,1961-12}");
    expect(Schema.encodeSync(Edtf.Value)(decoded)).toBe("{1960,1961-12}");
  });

  it("refuses a value of the wrong kind", () => {
    expect(() => Schema.decodeSync(Edtf.Date)("1964/2008")).toThrow("expected a single date");
    expect(() => Schema.decodeSync(Edtf.Period)("1964")).toThrow("expected an interval");
    expect(() => Schema.decodeSync(Edtf.Value)("1964-13")).toThrow("neither 01 to 12");
  });
});

const dated = (
  year: number,
  month: number,
  delta: number,
  precision: number,
  calendar: Edtf.Calendar = "gregorian",
): Edtf.Dated => ({ year, month, day: delta, precision, calendar });

const written = (input: Edtf.Dated): string =>
  Result.match(Edtf.fromDated(input), {
    onSuccess: Edtf.format,
    onFailure: (error) => `error: ${error.reason}`,
  });

describe("Edtf.fromDated and Edtf.toDated", () => {
  it.each<[Edtf.Dated, string]>([
    [dated(1985, 4, 12, 11), "1985-04-12"],
    [dated(1985, 4, 0, 10), "1985-04"],
    [dated(1985, 0, 0, 9), "1985"],
    [dated(-44, 0, 0, 9), "-0044"],
    [dated(170000002, 0, 0, 9), "Y170000002"],
    [dated(2010, 0, 0, 8), "201X"],
    [dated(1900, 0, 0, 7), "19XX"],
    [dated(1000, 0, 0, 6), "1XXX"],
    [dated(-500, 0, 0, 7), "-05XX"],
    [dated(12340, 0, 0, 8), "Y12340S4"],
    [dated(-13798000000, 0, 0, 0), "Y-13798000000S2"],
    [dated(-65500000, 0, 0, 3), "Y-65500000S2"],
    [dated(-10000, 0, 0, 5), "Y-10000S1"],
    [dated(1582, 10, 5, 11, "julian"), "1582-10-15"],
    [dated(1582, 10, 4, 11, "julian"), "1582-10-14"],
    [dated(1700, 2, 29, 11, "julian"), "1700-03-11"],
    [dated(1752, 9, 2, 11, "julian"), "1752-09-13"],
    [dated(1918, 1, 31, 11, "julian"), "1918-02-13"],
    [dated(2000, 1, 1, 11, "julian"), "2000-01-14"],
    [dated(1, 1, 1, 11, "julian"), "0000-12-30"],
    [dated(-44, 3, 15, 11, "julian"), "-0044-03-13"],
    [dated(1000, 0, 0, 9, "julian"), "1000"],
  ])("writes %o as %s", (input, expected) => {
    expect(written(input)).toBe(expected);
  });

  it.each<[Edtf.Dated, string]>([
    [dated(1985, 4, 12, 12), "precision 12"],
    [dated(1985, 13, 0, 10), "month 13"],
    [dated(1985, 2, 30, 11), "not a Gregorian date"],
    [dated(1985, 2, 29, 11, "julian"), "not a Julian date"],
    [dated(12345, 1, 1, 10), "four-digit year"],
    [dated(-9999, 1, 1, 11, "julian"), "four-digit year"],
    [dated(5000, 0, 0, 4), "no digit left"],
    [dated(0.5, 0, 0, 9), "not an integer"],
  ])("refuses %o", (input, expected) => {
    expect(written(input)).toContain(expected);
  });

  it.each(["1984?", "1985-04-12T10:00:00", "2001-21", "1985-XX", "1X85", "XXXX"])(
    "has no precision for %s",
    (input) => {
      const date = getOrFail(Edtf.parseDate(input));
      expect(Result.isFailure(Edtf.toDated(date, "gregorian"))).toBe(true);
    },
  );

  // A Wikibase time value as it stores one: the year floored to its
  // precision, the month and day zero below their precisions.
  const normalised = fc
    .tuple(
      fc.integer({ min: 0, max: 11 }),
      fc.integer({ min: -9_000_000_000_000, max: 9_000_000_000_000 }),
      fc.integer({ min: -9999, max: 9999 }),
      fc.integer({ min: 1, max: 12 }),
      fc.integer({ min: 1, max: 28 }),
      fc.constantFrom<Edtf.Calendar>("gregorian", "julian"),
    )
    .map(([precision, bigYear, smallYear, month, delta, calendar]) => {
      const year = precision >= 10 ? smallYear : precision >= 6 ? smallYear : bigYear;
      const unit = 10 ** Math.max(0, 9 - precision);
      const floored = Math.sign(year) * Math.floor(Math.abs(year) / unit) * unit;
      return dated(
        precision >= 9 ? year : floored,
        precision >= 10 ? month : 0,
        precision === 11 ? delta : 0,
        precision,
        calendar,
      );
    });

  it("converts every precision in both calendars back without loss", () => {
    assertProperty(
      fc.property(normalised, (input) =>
        Result.match(Edtf.fromDated(input), {
          // Values too small to keep a digit at their precision have no form,
          // nor has a Julian day near -9999 that falls in Gregorian -10000.
          onFailure: (error) =>
            error.reason.includes("no digit left") ||
            (input.calendar === "julian" && error.reason.includes("only in a four-digit year")),
          onSuccess: (date) => {
            const back = getOrFail(Edtf.toDated(date, input.calendar));
            return (
              back.year === input.year &&
              back.month === input.month &&
              back.day === input.day &&
              back.precision === input.precision
            );
          },
        }),
      ),
    );
  });
});

const parsePeriod = (input: string) => getOrFail(Edtf.parsePeriod(input));
const parseDate = (input: string) => getOrFail(Edtf.parseDate(input));
const either = Schema.decodeSync(Edtf.DateOrPeriod);

const answers = (period: string, date: string) => [
  Edtf.asAt(parsePeriod(period), parseDate(date), "certainly"),
  Edtf.asAt(parsePeriod(period), parseDate(date), "possibly"),
];

describe("relations", () => {
  const dateOrPeriod = Schema.decodeOption(Edtf.DateOrPeriod);
  // The other strings the generators make are sets, or intervals that end before they start.
  const operand = (text: fc.Arbitrary<string>) =>
    text
      .map((input) => dateOrPeriod(input))
      .filter(Option.isSome)
      .map((some) => some.value);
  const [yes, maybe, no] = [
    [true, true],
    [false, true],
    [false, false],
  ];

  it.each([
    // Open ends set no limit.
    ["2010-01-01/..", "9999-12-31", yes],
    ["2010-01-01/..", "2010-01-01", yes],
    ["2010-01-01/..", "2009-12-31", no],
    ["../2010-01-01", "-9999-01-01", yes],
    ["../2010-01-01", "2010-01-02", no],
    // An unknown end may be any day from the start on.
    ["2010-01-01/", "2010-01-01", yes],
    ["2010-01-01/", "2010-01-02", maybe],
    ["2010-01-01/", "2009-12-31", no],
    ["/2010-01-01", "2010-01-01", yes],
    ["/2010-01-01", "1900-01-01", maybe],
    ["/2010-01-01", "2010-01-02", no],
    // A coarse end falls on some day of it.
    ["1985/1990", "1985-06-01", maybe],
    ["1985/1990", "1986-01-01", yes],
    ["1985/1990", "1990-12-31", maybe],
    ["1985/1990", "1991-01-01", no],
    ["1985/1990", "1987", yes],
    ["1985/1990", "1990", maybe],
    // Uncertain ends reach a year further.
    ["1985?/1990", "1984-06-01", maybe],
    ["1985?/1990", "1986-12-30", maybe],
    ["1985?/1990", "1986-12-31", yes],
    ["1985?/1990", "1983-12-31", no],
    // Unspecified digits.
    ["198X/2001-XX-XX", "1989-12-31", yes],
    ["198X/2001-XX-XX", "1979-12-31", no],
    ["198X/2001-XX-XX", "2001-06-01", maybe],
    ["1985-01-01/1990-01-01", "19XX", maybe],
    // Deep time.
    ["Y-13800000000S3/..", "Y-13000000000", yes],
    ["Y-13800000000S3/..", "Y-13800000000", maybe],
    ["Y-13800000000S3/..", "Y-14000000000", no],
    ["Y-66000000/", "1985", maybe],
    ["../Y-1E15", "Y-1E14", no],
  ])("%s as at %s", (period, date, expected) => {
    expect(answers(period, date)).toEqual(expected);
  });

  it("reads its arguments last-first when piped", () => {
    expect(Edtf.relates("before", "certainly", either("1990"))(either("1985"))).toBe(true);
    expect(Edtf.asAt(parseDate("1987"), "certainly")(parsePeriod("1985/1990"))).toBe(true);
  });

  it("is certain that a value equals itself only when it is exact", () => {
    const values = Array.map(["1985-04-12", "1985", "1985-04-12/..", "1985-04-12/"], (input) =>
      either(input),
    );
    expect(Array.map(values, (value) => Edtf.relates(value, "equals", "certainly", value))).toEqual(
      [true, false, true, false],
    );
  });

  it("answers as trying every reading does", () => {
    const nearby = operand(nearbyText);
    assertProperty(
      fc.property(
        nearby,
        relation,
        certainty,
        nearby,
        (first, result, third, second) =>
          Edtf.relates(first, result, third, second) ===
          relatesByReadings(first, result, third, second),
      ),
    );
  });

  it("finds possible whatever is certain", () => {
    const any = operand(anyValue);
    assertProperty(
      fc.property(
        any,
        relation,
        any,
        (first, result, second) =>
          !Edtf.relates(first, result, "certainly", second) ||
          Edtf.relates(first, result, "possibly", second),
      ),
    );
  });

  it("refuses a set where a date or an interval is needed", () => {
    expect(Option.isNone(dateOrPeriod("[1985,1986]"))).toBe(true);
  });
});
