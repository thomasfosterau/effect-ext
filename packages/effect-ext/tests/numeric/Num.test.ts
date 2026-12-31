import { describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as fc from "fast-check";
import * as Integer from "@thomasfosterau/effect-ext/Integer";
import * as Num from "@thomasfosterau/effect-ext/Num";
import * as Rational from "effect/Rational";
import * as RationalExt from "@thomasfosterau/effect-ext/RationalExt";
import { U8 } from "@thomasfosterau/effect-ext/U8";
import { U64 } from "@thomasfosterau/effect-ext/U64";
import { DomainError } from "@thomasfosterau/effect-ext/ArithmeticError";

/** Trial division up to the square root, as an obviously correct reference for `isPrime`. */
const isPrimeReference = (count: number) =>
  count >= 2 &&
  Array.every(
    Array.range(2, Math.max(2, Math.floor(Math.sqrt(count)))),
    (delta) => delta * delta > count || count % delta !== 0,
  );

describe("Num", () => {
  it("generic folds", () => {
    expect(Num.sum(Num.number)([1, 2, 3])).toBe(6);
    expect(Num.product(Num.bigint)([2n, 3n, 4n])).toBe(24n);
    expect(Num.pow(Num.bigint)(3n, 40)).toBe(3n ** 40n);
    expect(Num.pow(Num.bigint)(0)(3n)).toBe(1n);
    expect(() => Num.pow(Num.number)(2, -1)).toThrow(DomainError);
    expect(Num.square(Num.number)(5)).toBe(25);
    expect(Num.mulAdd(Num.number)(2, 3, 4)).toBe(10);
    expect(Num.isPositive(Num.bigint)(1n)).toBe(true);
    expect(Num.isNegative(Num.number)(-1)).toBe(true);
    expect(Num.clamp(Num.number.Order, 0, 10)(11)).toBe(10);
    expect(
      Rational.format(
        Num.sum(RationalExt.Field)([Rational.makeUnsafe(1n, 2n), Rational.makeUnsafe(1n, 3n)]),
      ),
    ).toBe("5/6");
  });
  it("instances", () => {
    expect(Num.number.signum(-3)).toBe(-1);
    expect(Num.number.div(1, 0)).toBe(Number.POSITIVE_INFINITY);
    expect(Num.bigint.signum(-3n)).toBe(-1n);
    expect(() => Num.bigint.div(1n, 0n)).toThrow(/divide by zero/);
    expect(() => Num.bigint.rem(1n, 0n)).toThrow(/by zero/);
  });
});

describe("Integer", () => {
  const bigint = Num.bigint;
  it("gcd / lcm", () => {
    expect(Integer.gcd(bigint)(12n, -18n)).toBe(6n);
    expect(Integer.gcd(bigint)(0n, 0n)).toBe(0n);
    expect(Integer.lcm(bigint)(4n, -6n)).toBe(12n);
    expect(Integer.lcm(bigint)(0n, 6n)).toBe(0n);
  });
  it.each([
    [240n, 46n],
    [-7n, 3n],
    [0n, 5n],
    [17n, -51n],
  ] as const)("extendedGcd(%s, %s) gives Bézout coefficients", (first, index) => {
    const { gcd, x: xValue, y: yValue } = Integer.extendedGcd(bigint)(first, index);
    expect(first * xValue + index * yValue).toBe(gcd);
    expect(gcd).toBe(Integer.gcd(bigint)(first, index));
  });
  it("floored / ceiled division", () => {
    expect(Integer.divFloor(bigint)(-7n, 2n)).toBe(-4n);
    expect(Integer.modFloor(bigint)(-7n, 2n)).toBe(1n);
    expect(Integer.modFloor(bigint)(7n, -2n)).toBe(-1n);
    expect(Integer.divCeil(bigint)(7n, 2n)).toBe(4n);
    expect(Integer.divCeil(bigint)(-7n, 2n)).toBe(-3n);
    expect(Integer.divRem(bigint)(-7n, 2n)).toEqual([-3n, -1n]);
    expect(Integer.nextMultipleOf(bigint)(10n, 4n)).toBe(12n);
    expect(Integer.nextMultipleOf(bigint)(12n, 4n)).toBe(12n);
    expect(Integer.prevMultipleOf(bigint)(10n, 4n)).toBe(8n);
    expect(Integer.isEven(bigint)(4n)).toBe(true);
    expect(Integer.isOdd(bigint)(-3n)).toBe(true);
    expect(Integer.isMultipleOf(bigint)(0n, 0n)).toBe(true);
    expect(Integer.isMultipleOf(bigint)(9n, 3n)).toBe(true);
  });
  it("roots", () => {
    expect(Integer.sqrt(10n ** 40n + 1n)).toEqual(Option.some(10n ** 20n));
    expect(Integer.sqrt(-1n)).toEqual(Option.none());
    expect(Integer.cbrt(-28n)).toBe(-3n);
    expect(Integer.nthRoot(2n ** 100n, 10)).toEqual(Option.some(1024n));
    expect(Integer.nthRoot(2n ** 100n - 1n, 10)).toEqual(Option.some(1023n));
    expect(Integer.nthRoot(-16n, 4)).toEqual(Option.none());
    expect(Integer.nthRoot(-27n, 3)).toEqual(Option.some(-3n));
  });
  it("combinatorics and modular arithmetic", () => {
    expect(Integer.factorial(20n)).toEqual(Option.some(2432902008176640000n));
    expect(Integer.factorial(-1n)).toEqual(Option.none());
    expect(Integer.binomial(50n, 25n)).toBe(126410606437752n);
    expect(Integer.binomial(5n, 6n)).toBe(0n);
    expect(Integer.modPow(4n, 13n, 497n)).toBe(445n);
    expect(Integer.modPow(-2n, 3n, 5n)).toBe(2n);
    expect(Integer.modInverse(3n, 11n)).toEqual(Option.some(4n));
    expect(Integer.modInverse(2n, 4n)).toEqual(Option.none());
  });
  it("isPrime", () => {
    const upTo5000 = Array.makeBy(5001, (index) => index);
    expect(Array.map(upTo5000, (index) => Integer.isPrime(BigInt(index)))).toEqual(
      Array.map(upTo5000, isPrimeReference),
    );
    expect(Integer.isPrime(2n ** 61n - 1n)).toBe(true);
    expect(Integer.isPrime(2n ** 61n + 1n)).toBe(false);
    expect(Integer.isPrime(3215031751n)).toBe(false); // strong pseudoprime to bases 2, 3, 5, 7
  });
});

describe("Num instances: every member", () => {
  it("number", () => {
    const numNumber = Num.number;
    expect([numNumber.zero, numNumber.one, numNumber.minValue, numNumber.maxValue]).toEqual([
      0,
      1,
      -Infinity,
      Infinity,
    ]);
    expect([numNumber.isZero(0), numNumber.isZero(-0), numNumber.isZero(1)]).toEqual([
      true,
      true,
      false,
    ]);
    expect([numNumber.isOne(1), numNumber.isOne(0)]).toEqual([true, false]);
    expect(numNumber.add(1, 2)).toBe(3);
    expect(numNumber.sub(1, 3)).toBe(-2);
    expect(numNumber.sub(3)(1)).toBe(-2);
    expect(numNumber.mul(2, 3)).toBe(6);
    expect(numNumber.recip(4)).toBe(0.25);
    expect(numNumber.recip(-0)).toBe(-Infinity);
    expect(numNumber.negate(2)).toBe(-2);
    expect(Object.is(numNumber.negate(0), -0)).toBe(true);
    expect(numNumber.abs(-2)).toBe(2);
    expect(numNumber.Equivalence(1, 1)).toBe(true);
    expect(numNumber.Order(1, 2)).toBe(-1);
    // Rust's f64::signum: NaN -> NaN; here ±0 keeps its sign (num-traits `Signed::signum`).
    expect(numNumber.signum(Number.NaN)).toBeNaN();
    expect([numNumber.signum(5), numNumber.signum(-5), numNumber.signum(Infinity)]).toEqual([
      1, -1, 1,
    ]);
    expect(Object.is(numNumber.signum(0), 0)).toBe(true);
    expect(Object.is(numNumber.signum(-0), -0)).toBe(true);
  });
  it("bigint", () => {
    const bigint = Num.bigint;
    expect([bigint.isZero(0n), bigint.isZero(1n)]).toEqual([true, false]);
    expect([bigint.isOne(1n), bigint.isOne(-1n), bigint.isOne(0n)]).toEqual([true, false, false]);
    expect(bigint.sub(5n, 7n)).toBe(-2n);
    expect(bigint.mul(-3n, 4n)).toBe(-12n);
    expect(bigint.div(-7n, 2n)).toBe(-3n);
    expect(bigint.rem(-7n, 2n)).toBe(-1n);
    expect(bigint.negate(5n)).toBe(-5n);
    expect(bigint.negate(-5n)).toBe(5n);
    expect([bigint.abs(-5n), bigint.abs(5n), bigint.abs(0n)]).toEqual([5n, 5n, 0n]);
    expect([bigint.signum(7n), bigint.signum(-7n), bigint.signum(0n)]).toEqual([1n, -1n, 0n]);
    fc.assert(
      fc.property(fc.bigInt(), (count) => {
        expect(bigint.mul(bigint.signum(count), bigint.abs(count))).toBe(count);
        expect(bigint.add(count, bigint.negate(count))).toBe(0n);
      }),
    );
  });
});

/** Floor of the k-th root of n >= 0 by bisection, an obviously correct reference. */
const rootRef = (count: bigint, position: bigint): bigint => {
  const go = (lo: bigint, hi: bigint): bigint => {
    if (lo >= hi) return lo;
    const mid = (lo + hi + 1n) / 2n;
    return mid ** position <= count ? go(mid, hi) : go(lo, mid - 1n);
  };
  return go(0n, count);
};

describe("Integer: remaining branches", () => {
  it("roots agree with a bisection reference", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 30n }),
        fc.integer({ min: 1, max: 7 }),
        (count, position) => {
          expect(Integer.nthRoot(count, position)).toEqual(
            Option.some(rootRef(count, BigInt(position))),
          );
          expect(Integer.nthRoot(-count, 3)).toEqual(Option.some(-rootRef(count, 3n)));
          expect(Integer.cbrt(count)).toBe(rootRef(count, 3n));
          expect(Integer.cbrt(-count)).toBe(-rootRef(count, 3n) + 0n);
        },
      ),
      { numRuns: 200 },
    );
    expect(Integer.nthRoot(0n, 5)).toEqual(Option.some(0n));
    expect(Integer.nthRoot(1n, 5)).toEqual(Option.some(1n));
    expect(Integer.nthRoot(99n, 1)).toEqual(Option.some(99n));
    expect(Integer.nthRoot(99n, 2)).toEqual(Option.some(9n));
    expect(Integer.nthRoot(8n, 0)).toEqual(Option.none());
    expect(Integer.nthRoot(8n, -3)).toEqual(Option.none());
    expect(Integer.nthRoot(8n, 1.5)).toEqual(Option.none());
    expect(Integer.cbrt(27n)).toBe(3n);
  });
  it("binomial is symmetric", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 60n }),
        fc.bigInt({ min: 0n, max: 60n }),
        (count, position) => {
          expect(Integer.binomial(count, position)).toBe(Integer.binomial(count, count - position));
        },
      ),
    );
    // C(10, 7) = C(10, 3) = 120
    expect(Integer.binomial(10n, 7n)).toBe(120n);
    expect(Integer.binomial(10n, -1n)).toBe(0n);
    expect(Integer.binomial(-3n, 1n)).toBe(0n);
  });
  it("modPow and modInverse edge cases", () => {
    expect(() => Integer.modPow(2n, 3n, 0n)).toThrow(/modPow by zero/);
    expect(() => Integer.modPow(2n, -1n, 5n)).toThrow(DomainError);
    expect(Integer.modPow(7n, 100n, 1n)).toBe(0n);
    expect(Integer.modPow(7n, 100n, -1n)).toBe(0n);
    // The result is in [0, |modulus|).
    expect(Integer.modPow(3n, 3n, -5n)).toBe(2n);
    expect(Integer.modPow(5n, 0n, 7n)).toBe(1n);
    expect(Integer.modInverse(3n, 0n)).toEqual(Option.none());
    expect(Integer.modInverse(-3n, 11n)).toEqual(Option.some(7n));
    expect(Integer.modInverse(3n, -11n)).toEqual(Option.some(4n));
  });
});

describe("integer literal parsing", () => {
  it("accepts upper- and lower-case digits up to radix 36", () => {
    expect(U8.parse("FF", 16)).toEqual(Result.succeed(255));
    expect(U8.parse("fF", 16)).toEqual(Result.succeed(255));
    expect(U8.parse("Z", 36)).toEqual(Result.succeed(35));
    expect(U64.parse("ZZZZ", 36)).toEqual(Result.succeed(36n ** 4n - 1n));
    expect(Result.isFailure(U8.parse("G", 16))).toBe(true);
    expect(Result.isFailure(U8.parse("1_0"))).toBe(true);
    expect(Result.isFailure(U8.parse("-"))).toBe(true);
  });
  it("rejects radixes outside 2..36", () => {
    expect(Result.isFailure(U8.parse("1", 1))).toBe(true);
    expect(Result.isFailure(U8.parse("1", 37))).toBe(true);
    expect(Result.isFailure(U8.parse("1", 2.5))).toBe(true);
    expect(Result.isSuccess(U8.parse("1", 2))).toBe(true);
  });
});
