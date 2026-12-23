import { describe, expect, it } from "vite-plus/test";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import * as fc from "fast-check";
import * as RationalExt from "@thomasfosterau/effect-ext/RationalExt";
import { DomainError } from "@thomasfosterau/effect-ext/ArithmeticError";
import { getSome } from "./helpers.ts";

const q = (n: bigint, d: bigint = 1n) => Rational.makeUnsafe(n, d);
const str = (r: Rational.Rational) =>
  r.denominator === 1n ? `${r.numerator}` : Rational.format(r);

const arbRational = fc
  .tuple(
    fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }),
    fc.bigInt({ min: 1n, max: 10n ** 12n }),
  )
  .map(([n, d]) => q(n, d));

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
      Arr.map(cases, ([n, d]) => {
        const r = q(n, d);
        return [
          RationalExt.floor(r),
          RationalExt.ceil(r),
          RationalExt.trunc(r),
          RationalExt.round(r),
        ];
      }),
    ).toEqual(Arr.map(cases, ([, , fl, ce, tr, ro]) => [fl, ce, tr, ro]));
  });

  it("fract keeps the sign; floor <= x <= ceil", () => {
    expect(str(RationalExt.fract(q(-7n, 2n)))).toBe("-1/2");
    fc.assert(
      fc.property(arbRational, (r) => {
        expect(Rational.isLessThanOrEqualTo(Rational.fromBigInt(RationalExt.floor(r)), r)).toBe(
          true,
        );
        expect(Rational.isLessThanOrEqualTo(r, Rational.fromBigInt(RationalExt.ceil(r)))).toBe(
          true,
        );
        expect(
          Rational.equals(
            Rational.sum(Rational.fromBigInt(RationalExt.trunc(r)), RationalExt.fract(r)),
            r,
          ),
        ).toBe(true);
      }),
    );
  });

  it("toFixed rounds half away from zero and rejects a bad digit count", () => {
    expect(RationalExt.toFixed(q(2n, 3n), 4)).toBe("0.6667");
    expect(RationalExt.toFixed(q(-1n, 8n), 2)).toBe("-0.13");
    expect(RationalExt.toFixed(q(5n, 2n), 0)).toBe("3");
    expect(RationalExt.toFixed(q(-5n, 2n), 0)).toBe("-3");
    expect(RationalExt.toFixed(q(1n, 200n), 2)).toBe("0.01");
    expect(RationalExt.toFixed(2)(q(1n, 3n))).toBe("0.33");
    expect(() => RationalExt.toFixed(q(1n), -1)).toThrow(/digits must be >= 0/);
    expect(() => RationalExt.toFixed(q(1n), 1.5)).toThrow(DomainError);
  });
});

describe("RationalExt approximation", () => {
  it("limitDenominator finds the closest fraction (brute-force reference)", () => {
    fc.assert(
      fc.property(arbRational, fc.bigInt({ min: 1n, max: 40n }), (r, max) => {
        const best = RationalExt.limitDenominator(r, max);
        expect(best.denominator <= max).toBe(true);
        const dist = (c: Rational.Rational) => Rational.abs(Rational.subtract(c, r));
        // Every p/d with d <= max is at least as far away; p is floor or ceil of r * d.
        const candidates = Arr.flatMap(
          Array.from({ length: Number(max) }, (_, i) => BigInt(i + 1)),
          (d) => {
            const scaled = Rational.multiply(r, q(d));
            return [q(RationalExt.floor(scaled), d), q(RationalExt.ceil(scaled), d)];
          },
        );
        const closest = Arr.reduce(candidates, best, (acc, c) =>
          Rational.Order(dist(c), dist(acc)) < 0 ? c : acc,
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
    expect(str(RationalExt.limitDenominator(q(1n, 3n), 2n))).toBe("1/2");
    const fits = q(3n, 7n);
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
    expect(Option.map(RationalExt.recip(q(-2n, 3n)), str)).toEqual(Option.some("-3/2"));
    expect(RationalExt.recip(q(0n))).toEqual(Option.none());
    expect(str(RationalExt.mediant(q(1n, 2n), q(2n, 3n)))).toBe("3/5");
    expect(str(RationalExt.mediant(q(2n, 3n))(q(1n, 2n)))).toBe("3/5");
  });

  it("the Field instance", () => {
    const F = RationalExt.Field;
    expect(F.isOne(q(2n, 2n))).toBe(true);
    expect(F.isOne(q(1n, 2n))).toBe(false);
    expect(F.isOne(q(2n))).toBe(false);
    expect(F.isZero(F.zero)).toBe(true);
    expect(str(F.add(q(1n, 2n), q(1n, 3n)))).toBe("5/6");
    expect(str(F.sub(q(1n, 2n))(q(1n, 3n)))).toBe("-1/6");
    expect(str(F.mul(q(2n, 3n), q(3n, 4n)))).toBe("1/2");
    expect(str(F.div(q(1n, 2n), q(3n, 4n)))).toBe("2/3");
    expect(str(F.recip(q(-2n, 3n)))).toBe("-3/2");
    expect(() => F.recip(F.zero)).toThrow(/by zero/);
    expect(() => F.div(F.one, F.zero)).toThrow(/by zero/);
    expect(str(F.signum(q(-7n, 3n)))).toBe("-1");
    expect(str(F.signum(F.zero))).toBe("0");
    expect(str(F.signum(q(7n, 3n)))).toBe("1");
    expect(str(F.negate(q(1n, 2n)))).toBe("-1/2");
    expect(str(F.abs(q(-1n, 2n)))).toBe("1/2");
  });
});
