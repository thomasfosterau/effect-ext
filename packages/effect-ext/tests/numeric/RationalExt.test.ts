import { describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import * as fc from "fast-check";
import * as RationalExt from "@thomasfosterau/effect-ext/RationalExt";
import { DomainError } from "@thomasfosterau/effect-ext/ArithmeticError";
import { getSome } from "./helpers.ts";

const callback = (count: bigint, delta: bigint = 1n) => Rational.makeUnsafe(count, delta);
const str = (rational: Rational.Rational) =>
  rational.denominator === 1n ? `${rational.numerator}` : Rational.format(rational);

const arbRational = fc
  .tuple(
    fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }),
    fc.bigInt({ min: 1n, max: 10n ** 12n }),
  )
  .map(([count, delta]) => callback(count, delta));

describe("RationalExt rounding", () => {
  it("floor, ceil, trunc and round (halves away from zero)", () => {
    const cases: ReadonlyArray<[bigint, bigint, bigint, bigint, bigint, bigint]> = [
      // n, d, floor, ceil, trunc, round
      [7n, 2n, 3n, 4n, 3n, 4n],
      [-7n, 2n, -4n, -3n, -3n, -4n],
      [5n, 3n, 1n, 2n, 1n, 2n],
      [-5n, 3n, -2n, -1n, -1n, -2n],
      [4n, 1n, 4n, 4n, 4n, 4n],
    ];
    expect(
      Array.map(cases, ([count, delta]) => {
        const rational = callback(count, delta);
        return [
          RationalExt.floor(rational),
          RationalExt.ceil(rational),
          RationalExt.trunc(rational),
          RationalExt.round(rational),
        ];
      }),
    ).toEqual(Array.map(cases, ([, , fl, ce, tr, ro]) => [fl, ce, tr, ro]));
  });

  it("fract keeps the sign; floor <= x <= ceil", () => {
    expect(str(RationalExt.fract(callback(-7n, 2n)))).toBe("-1/2");
    fc.assert(
      fc.property(arbRational, (rational) => {
        expect(
          Rational.isLessThanOrEqualTo(Rational.fromBigInt(RationalExt.floor(rational)), rational),
        ).toBe(true);
        expect(
          Rational.isLessThanOrEqualTo(rational, Rational.fromBigInt(RationalExt.ceil(rational))),
        ).toBe(true);
        expect(
          Rational.equals(
            Rational.sum(
              Rational.fromBigInt(RationalExt.trunc(rational)),
              RationalExt.fract(rational),
            ),
            rational,
          ),
        ).toBe(true);
      }),
    );
  });

  it("toFixed rounds half away from zero and rejects a bad digit count", () => {
    expect(RationalExt.toFixed(callback(2n, 3n), 4)).toBe("0.6667");
    expect(RationalExt.toFixed(callback(-1n, 8n), 2)).toBe("-0.13");
    expect(RationalExt.toFixed(callback(5n, 2n), 0)).toBe("3");
    expect(RationalExt.toFixed(callback(-5n, 2n), 0)).toBe("-3");
    expect(RationalExt.toFixed(callback(1n, 200n), 2)).toBe("0.01");
    expect(RationalExt.toFixed(2)(callback(1n, 3n))).toBe("0.33");
    expect(() => RationalExt.toFixed(callback(1n), -1)).toThrow(/digits must be >= 0/);
    expect(() => RationalExt.toFixed(callback(1n), 1.5)).toThrow(DomainError);
  });
});

describe("RationalExt approximation", () => {
  it("limitDenominator finds the closest fraction (brute-force reference)", () => {
    fc.assert(
      fc.property(arbRational, fc.bigInt({ min: 1n, max: 40n }), (rational, max) => {
        const best = RationalExt.limitDenominator(rational, max);
        expect(best.denominator <= max).toBe(true);
        const dist = (current: Rational.Rational) =>
          Rational.abs(Rational.subtract(current, rational));
        // Every p/d with d <= max is at least as far away; p is floor or ceil of r * d.
        const candidates = Array.flatMap(
          globalThis.Array.from({ length: Number(max) }, (_, index) => BigInt(index + 1)),
          (delta) => {
            const scaled = Rational.multiply(rational, callback(delta));
            return [
              callback(RationalExt.floor(scaled), delta),
              callback(RationalExt.ceil(scaled), delta),
            ];
          },
        );
        const closest = Array.reduce(candidates, best, (acc, candidate) =>
          Rational.Order(dist(candidate), dist(acc)) < 0 ? candidate : acc,
        );
        expect(Rational.Order(dist(best), dist(closest))).toBe(0);
      }),
      { numRuns: 300 },
    );
    // Python: Fraction('3.141592653589793').limit_denominator(10) == Fraction(22, 7).
    const pi = getSome(RationalExt.parse("3.141592653589793"));
    expect(str(RationalExt.limitDenominator(pi, 10n))).toBe("22/7");
    expect(str(RationalExt.limitDenominator(100n)(pi))).toBe("311/99");
    // Python: Fraction(1, 3).limit_denominator(2) == Fraction(1, 2).
    expect(str(RationalExt.limitDenominator(callback(1n, 3n), 2n))).toBe("1/2");
    const fits = callback(3n, 7n);
    expect(RationalExt.limitDenominator(fits, 7n)).toBe(fits);
    expect(() => RationalExt.limitDenominator(fits, 0n)).toThrow(/at least 1/);
  });

  it("approximate defaults to a 1e6 denominator bound", () => {
    expect(Option.map(RationalExt.approximate(Math.PI, 1000n), str)).toEqual(
      Option.some("355/113"),
    );
    expect(Option.map(RationalExt.approximate(0.333333, 100n), str)).toEqual(Option.some("1/3"));
    expect(Option.map(RationalExt.approximate(0.5), str)).toEqual(Option.some("1/2"));
    expect(Option.map(RationalExt.approximate(Math.PI), str)).toEqual(
      Option.some("3126535/995207"),
    );
    expect(RationalExt.approximate(Number.POSITIVE_INFINITY)).toEqual(Option.none());
    expect(Option.map(RationalExt.approximate(-0.75, 4n), str)).toEqual(Option.some("-3/4"));
  });
});

describe("RationalExt.parse", () => {
  it("refuses an exponent whose exact value would not fit in memory", () => {
    expect(RationalExt.parse("5e3111111111")).toEqual(Option.none());
    expect(RationalExt.parse("5e-3111111111")).toEqual(Option.none());
    expect(Option.isSome(RationalExt.parse("5e-6144"))).toBe(true);
  });

  it("reads fractions and decimals with exponents, exactly", () => {
    expect(Option.map(RationalExt.parse(" 6/-8 "), str)).toEqual(Option.some("-3/4"));
    expect(Option.map(RationalExt.parse("  1.5E+2 "), str)).toEqual(Option.some("150"));
    expect(Option.map(RationalExt.parse("+0.0"), str)).toEqual(Option.some("0"));
    expect(Option.map(RationalExt.parse("-12e-3"), str)).toEqual(Option.some("-3/250"));
    expect(Option.map(RationalExt.parse("5."), str)).toEqual(Option.some("5"));
  });

  it("rejects malformed input, a zero denominator and an unsafe exponent", () => {
    expect(RationalExt.parse("1/0")).toEqual(Option.none());
    expect(RationalExt.parse("1/x")).toEqual(Option.none());
    expect(RationalExt.parse("e5")).toEqual(Option.none());
    expect(RationalExt.parse("1e99999999999999999999")).toEqual(Option.none());
  });
});

describe("RationalExt arithmetic", () => {
  it("recip and mediant", () => {
    expect(Option.map(RationalExt.recip(callback(-2n, 3n)), str)).toEqual(Option.some("-3/2"));
    expect(RationalExt.recip(callback(0n))).toEqual(Option.none());
    expect(str(RationalExt.mediant(callback(1n, 2n), callback(2n, 3n)))).toBe("3/5");
    expect(str(RationalExt.mediant(callback(2n, 3n))(callback(1n, 2n)))).toBe("3/5");
  });

  it("the Field instance", () => {
    const field = RationalExt.Field;
    expect(field.isOne(callback(2n, 2n))).toBe(true);
    expect(field.isOne(callback(1n, 2n))).toBe(false);
    expect(field.isOne(callback(2n))).toBe(false);
    expect(field.isZero(field.zero)).toBe(true);
    expect(str(field.add(callback(1n, 2n), callback(1n, 3n)))).toBe("5/6");
    expect(str(field.sub(callback(1n, 2n))(callback(1n, 3n)))).toBe("-1/6");
    expect(str(field.mul(callback(2n, 3n), callback(3n, 4n)))).toBe("1/2");
    expect(str(field.div(callback(1n, 2n), callback(3n, 4n)))).toBe("2/3");
    expect(str(field.recip(callback(-2n, 3n)))).toBe("-3/2");
    expect(() => field.recip(field.zero)).toThrow(/by zero/);
    expect(() => field.div(field.one, field.zero)).toThrow(/by zero/);
    expect(str(field.signum(callback(-7n, 3n)))).toBe("-1");
    expect(str(field.signum(field.zero))).toBe("0");
    expect(str(field.signum(callback(7n, 3n)))).toBe("1");
    expect(str(field.negate(callback(1n, 2n)))).toBe("-1/2");
    expect(str(field.abs(callback(-1n, 2n)))).toBe("1/2");
  });
});
