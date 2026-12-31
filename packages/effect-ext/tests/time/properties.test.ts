/** Property tests for the time formats: every grammar is total over any input, and what a printer writes parses back. */
import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as fc from "fast-check";
import * as Parser from "@thomasfosterau/effect-parse/Parser";
import * as CronExpression from "@thomasfosterau/effect-ext/CronExpression";
import * as IsoDuration from "@thomasfosterau/effect-ext/IsoDuration";
import * as PosixTz from "@thomasfosterau/effect-ext/PosixTz";
import * as RRule from "@thomasfosterau/effect-ext/RRule";
import * as Rfc3339 from "@thomasfosterau/effect-ext/Rfc3339";
import * as Rfc9557 from "@thomasfosterau/effect-ext/Rfc9557";
import * as Tzif from "@thomasfosterau/effect-ext/Tzif";
import * as Zoneinfo from "./fixtures/zoneinfo.ts";

/** Arbitrary text, and text made of the characters each grammar is written in. */
const text = fc.oneof(
  fc.string(),
  fc.string({
    unit: fc.constantFrom(
      ..."0123456789-:+TZtz.,/*?LW#PYMWDHS =;[]!<>_".split(""),
      "FREQ",
      "BYDAY",
      "MO",
    ),
    maxLength: 40,
  }),
);

/** Each grammar, run to a `Result`: a defect would throw out of the property. */
const grammars: ReadonlyArray<
  readonly [string, (input: string) => Result.Result<unknown, unknown>]
> = [
  ["Rfc3339", (input) => Parser.parse(Rfc3339.parser, input)],
  ["Rfc9557", (input) => Parser.parse(Rfc9557.parser, input)],
  ["IsoDuration", (input) => Parser.parse(IsoDuration.parser, input)],
  ["CronExpression", (input) => Parser.parse(CronExpression.parser, input)],
  ["RRule", (input) => Parser.parse(RRule.parser, input)],
  ["PosixTz", (input) => Parser.parse(PosixTz.parser, input)],
];

/** 0001-01-01T00:00:00Z to 9999-12-31T00:00:00Z, the years RFC 3339 can write. */
const FIRST_MILLIS = -62_135_596_800_000;
const LAST_MILLIS = 253_402_214_400_000;

/** The printer folds weeks into days and milliseconds into seconds. */
const normalise = (partsForMath: IsoDuration.IsoDuration) =>
  [
    partsForMath.years,
    partsForMath.months,
    partsForMath.weeks * 7 + partsForMath.days,
    partsForMath.hours,
    partsForMath.minutes,
    partsForMath.seconds * 1000 + partsForMath.milliseconds,
  ].map((count) => count + 0);

const negate = (partsForMath: IsoDuration.IsoDuration): IsoDuration.IsoDuration => ({
  years: -partsForMath.years,
  months: -partsForMath.months,
  weeks: -partsForMath.weeks,
  days: -partsForMath.days,
  hours: -partsForMath.hours,
  minutes: -partsForMath.minutes,
  seconds: -partsForMath.seconds,
  milliseconds: -partsForMath.milliseconds,
});

const amount = fc.nat(10_000);
const duration = fc.record({
  years: amount,
  months: amount,
  weeks: amount,
  days: amount,
  hours: amount,
  minutes: amount,
  seconds: amount,
  milliseconds: fc.nat(999),
});

const parsesTzif = (bytes: Uint8Array) => Result.isResult(Parser.parse(Tzif.parser, bytes));

const parseDuration = (printed: string) => Parser.parse(IsoDuration.parser, printed);

describe("time format properties", () => {
  it.each(grammars)("%s parses any string to a Result", (_, parse) => {
    fc.assert(
      fc.property(text, (input) => {
        expect(Result.isResult(parse(input))).toBe(true);
      }),
    );
  });

  it("Tzif parses arbitrary or truncated bytes to a Result", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 128 }), (bytes) => {
        expect(parsesTzif(bytes)).toBe(true);
      }),
    );
    fc.assert(
      fc.property(
        fc.constantFrom(Zoneinfo.tokyo, Zoneinfo.sydney, Zoneinfo.utc),
        fc.nat(),
        (file, cut) => {
          expect(parsesTzif(file.subarray(0, cut % (file.length + 1)))).toBe(true);
        },
      ),
    );
  });

  it("Rfc3339 parses back what it formats, to the millisecond", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: FIRST_MILLIS, max: LAST_MILLIS }),
        fc.integer({ min: -23 * 60, max: 23 * 60 }),
        (millis, offsetMinutes) => {
          const zoned = DateTime.setZone(
            DateTime.makeUnsafe(millis),
            DateTime.zoneMakeOffset(offsetMinutes * 60_000),
          );
          const parsed = Parser.parse(Rfc3339.parser, Rfc3339.format(zoned));
          expect(Result.map(parsed, DateTime.toEpochMillis)).toStrictEqual(Result.succeed(millis));
        },
      ),
    );
  });

  it("IsoDuration parses back what it formats, as the same amount", () => {
    fc.assert(
      fc.property(duration, fc.boolean(), (magnitude, negative) => {
        const signed = negative ? negate(magnitude) : magnitude;
        const printed = IsoDuration.format(signed);
        const parsed = Option.flatMap(printed, (path) => Result.getSuccess(parseDuration(path)));
        expect(Option.map(parsed, normalise)).toStrictEqual(Option.some(normalise(signed)));
        expect(Option.flatMap(parsed, IsoDuration.format)).toStrictEqual(printed);
      }),
    );
  });
});
