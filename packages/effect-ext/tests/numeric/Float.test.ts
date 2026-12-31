import { describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { F32 } from "@thomasfosterau/effect-ext/F32";
import * as fc from "fast-check";
import * as Float from "@thomasfosterau/effect-ext/Float";

describe("Float.F64", () => {
  const f64 = Float.F64;
  it("total order", () => {
    const sorted = Array.sort(
      [3, Number.NaN, 0, -0, -1, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY],
      f64.Order,
    );
    expect(sorted.map((xValue) => (Object.is(xValue, -0) ? "-0" : String(xValue)))).toEqual([
      "-Infinity",
      "-1",
      "-0",
      "0",
      "3",
      "Infinity",
      "NaN",
    ]);
    expect(f64.Equivalence(Number.NaN, Number.NaN)).toBe(true);
    expect(f64.Equivalence(0, -0)).toBe(false);
  });
  it("rounding", () => {
    expect(f64.round(2.5)).toBe(3);
    expect(f64.round(-2.5)).toBe(-3);
    expect(f64.roundTiesEven(2.5)).toBe(2);
    expect(f64.roundTiesEven(3.5)).toBe(4);
    expect(f64.roundTiesEven(-2.5)).toBe(-2);
    expect(f64.roundTiesEven(2.4)).toBe(2);
    expect(f64.fract(-1.25)).toBe(-0.25);
    expect(f64.trunc(-1.7)).toBe(-1);
  });
  it("next representable values", () => {
    expect(f64.nextUp(1)).toBe(1 + Number.EPSILON);
    expect(f64.nextDown(1)).toBe(1 - Number.EPSILON / 2);
    expect(f64.nextUp(0)).toBe(Number.MIN_VALUE);
    expect(f64.nextUp(-Number.MIN_VALUE)).toBe(-0);
    expect(f64.nextDown(0)).toBe(-Number.MIN_VALUE);
    expect(f64.nextUp(Number.MAX_VALUE)).toBe(Number.POSITIVE_INFINITY);
    expect(f64.nextUp(Number.NEGATIVE_INFINITY)).toBe(-Number.MAX_VALUE);
  });
  it("classification and sign", () => {
    expect(f64.isSubnormal(Number.MIN_VALUE)).toBe(true);
    expect(f64.isNormal(1)).toBe(true);
    expect(f64.isNormal(0)).toBe(false);
    expect(f64.isSignNegative(-0)).toBe(true);
    expect(f64.signum(-0)).toBe(-1);
    expect(f64.signum(0)).toBe(1);
    expect(f64.copysign(3, -0)).toBe(-3);
    expect(f64.min(Number.NaN, 1)).toBe(1);
    expect(f64.max(2, Number.NaN)).toBe(2);
    expect(f64.log(8, 2)).toBeCloseTo(3);
    expect(f64.powi(2, 10)).toBe(1024);
    expect(f64.toDegrees(Math.PI)).toBe(180);
  });
});

describe("F32", () => {
  it("rounds to single precision", () => {
    const f32 = F32.from(0.1);
    expect(f32).toBe(Math.fround(0.1));
    expect(F32.add(f32, f32)).toBe(Math.fround(f32 + f32));
    expect(F32.is(0.1)).toBe(false);
    expect(F32.is(0.5)).toBe(true);
    expect(F32.nextUp(F32.from(1))).toBe(1 + 2 ** -23);
    expect(F32.nextDown(F32.from(1))).toBe(1 - 2 ** -24);
    expect(F32.from(1e39)).toBe(Number.POSITIVE_INFINITY);
    expect(F32.maxFinite).toBe(3.4028234663852886e38);
    expect(Result.isFailure(Schema.decodeResult(F32.schema)(0.1))).toBe(true);
    expect(Schema.decodeResult(F32.schemaRounding)(0.1)).toEqual(Result.succeed(Math.fround(0.1)));
  });
});

describe("NotNaN / Finite", () => {
  it("refines", () => {
    expect(Float.NotNaN.option(Number.NaN)).toEqual(Option.none());
    expect(Float.NotNaN(1)).toBe(1);
    expect(() => Float.NotNaN(Number.NaN)).toThrow(/not NaN/);
    const inf = Float.NotNaN(Number.POSITIVE_INFINITY);
    expect(Float.NotNaN.sub(inf, inf)).toEqual(Option.none());
    expect(Float.Finite.mul(Float.Finite(1e300), Float.Finite(1e300))).toEqual(Option.none());
    expect(Float.Finite.add(Float.Finite(1), Float.Finite(2))).toEqual(Option.some(3));
    expect(Float.Finite.is(Number.POSITIVE_INFINITY)).toBe(false);
    expect(Result.isFailure(Schema.decodeResult(Float.Finite.schema)(Number.NaN))).toBe(true);
    expect(Schema.decodeResult(Float.Finite.schema)(1.5)).toEqual(Result.succeed(1.5));
  });
});

const everyOperation = <A extends number>(
  name: string,
  frequencies: Float.Float<A>,
  round: (n: number) => number,
  minSubnormal: number,
) =>
  describe(`${name}: every operation`, () => {
    const nan = Number.NaN;
    const Inf = Number.POSITIVE_INFINITY;
    const finite = fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e30, max: 1e30 });
    const any = fc.oneof(
      fc.double(),
      fc.constantFrom(0, -0, nan, Inf, -Inf, minSubnormal, -minSubnormal),
    );

    it("constants and predicates", () => {
      expect([
        frequencies.zero,
        frequencies.one,
        frequencies.minValue,
        frequencies.maxValue,
      ]).toEqual([0, 1, -Inf, Inf]);
      expect(Object.is(frequencies.negZero, -0)).toBe(true);
      expect(frequencies.isZero(frequencies.negZero)).toBe(true);
      expect(frequencies.isZero(frequencies.minPositive)).toBe(false);
      expect(frequencies.isOne(frequencies.one)).toBe(true);
      expect(frequencies.isOne(frequencies.nextUp(frequencies.one))).toBe(false);
      expect(frequencies.isNaN(frequencies.nan)).toBe(true);
      expect(frequencies.isFinite(frequencies.infinity)).toBe(false);
      expect(frequencies.isFinite(frequencies.maxFinite)).toBe(true);
      expect(frequencies.isInfinite(frequencies.infinity)).toBe(true);
      expect(frequencies.isInfinite(frequencies.negInfinity)).toBe(true);
      expect(frequencies.isInfinite(frequencies.maxFinite)).toBe(false);
      expect(frequencies.isInfinite(frequencies.nan)).toBe(false);
      // Rust: `f64::NAN.is_sign_positive()` depends on the NaN's sign bit; here NaN is neither.
      expect([
        frequencies.isSignPositive(frequencies.zero),
        frequencies.isSignPositive(frequencies.negZero),
        frequencies.isSignPositive(frequencies.from(-1)),
      ]).toEqual([true, false, false]);
      expect([
        frequencies.isSignNegative(frequencies.zero),
        frequencies.isSignNegative(frequencies.negZero),
        frequencies.isSignNegative(frequencies.from(-1)),
        frequencies.isSignNegative(frequencies.one),
      ]).toEqual([false, true, true, false]);
      expect(frequencies.isSubnormal(frequencies.from(minSubnormal))).toBe(true);
      expect(frequencies.isNormal(frequencies.minPositive)).toBe(true);
      expect(frequencies.isSubnormal(frequencies.zero)).toBe(false);
      expect(frequencies.isNormal(frequencies.infinity)).toBe(false);
      expect(frequencies.epsilon).toBe(frequencies.nextUp(frequencies.one) - 1);
    });

    it("arithmetic rounds the exact double result to the type", () => {
      fc.assert(
        fc.property(any, any, (x0, y0) => {
          const firstValue = frequencies.from(x0);
          const secondValue = frequencies.from(y0);
          expect(frequencies.add(firstValue, secondValue)).toBe(round(firstValue + secondValue));
          expect(frequencies.sub(firstValue, secondValue)).toBe(round(firstValue - secondValue));
          expect(frequencies.mul(firstValue, secondValue)).toBe(round(firstValue * secondValue));
          expect(frequencies.div(firstValue, secondValue)).toBe(round(firstValue / secondValue));
          expect(frequencies.sub(secondValue)(firstValue)).toBe(round(firstValue - secondValue));
          expect(frequencies.recip(firstValue)).toBe(round(1 / firstValue));
          expect(frequencies.negate(firstValue)).toBe(-firstValue);
          expect(frequencies.abs(firstValue)).toBe(Math.abs(firstValue));
          expect(frequencies.hypot(firstValue, secondValue)).toBe(
            round(Math.hypot(firstValue, secondValue)),
          );
          expect(frequencies.atan2(firstValue, secondValue)).toBe(
            round(Math.atan2(firstValue, secondValue)),
          );
          expect(frequencies.powf(firstValue, secondValue)).toBe(round(firstValue ** secondValue));
          expect(frequencies.log(firstValue, secondValue)).toBe(
            round(Math.log(firstValue) / Math.log(secondValue)),
          );
          expect(frequencies.mulAdd(firstValue, secondValue, frequencies.one)).toBe(
            round(firstValue * secondValue + 1),
          );
        }),
        { numRuns: 300 },
      );
      // IEEE 754 specials.
      expect(frequencies.div(frequencies.one, frequencies.zero)).toBe(Inf);
      expect(frequencies.div(frequencies.one, frequencies.negZero)).toBe(-Inf);
      expect(frequencies.recip(frequencies.negZero)).toBe(-Inf);
      expect(frequencies.isNaN(frequencies.div(frequencies.zero, frequencies.zero))).toBe(true);
      expect(frequencies.isNaN(frequencies.mul(frequencies.infinity, frequencies.zero))).toBe(true);
      expect(frequencies.hypot(frequencies.infinity, frequencies.nan)).toBe(Inf);
      expect(frequencies.abs(frequencies.negZero)).toBe(0);
      expect(Object.is(frequencies.abs(frequencies.negZero), 0)).toBe(true);
    });

    it("unary functions agree with Math, rounded", () => {
      fc.assert(
        fc.property(any, (x0) => {
          const value = frequencies.from(x0);
          expect(frequencies.floor(value)).toBe(round(Math.floor(value)));
          expect(frequencies.ceil(value)).toBe(round(Math.ceil(value)));
          expect(frequencies.trunc(value)).toBe(round(Math.trunc(value)));
          expect(frequencies.sqrt(value)).toBe(round(Math.sqrt(value)));
          expect(frequencies.cbrt(value)).toBe(round(Math.cbrt(value)));
          expect(frequencies.exp(value)).toBe(round(Math.exp(value)));
          expect(frequencies.exp2(value)).toBe(round(2 ** value));
          expect(frequencies.expm1(value)).toBe(round(Math.expm1(value)));
          expect(frequencies.ln(value)).toBe(round(Math.log(value)));
          expect(frequencies.ln1p(value)).toBe(round(Math.log1p(value)));
          expect(frequencies.log2(value)).toBe(round(Math.log2(value)));
          expect(frequencies.log10(value)).toBe(round(Math.log10(value)));
          expect(frequencies.sin(value)).toBe(round(Math.sin(value)));
          expect(frequencies.cos(value)).toBe(round(Math.cos(value)));
          expect(frequencies.tan(value)).toBe(round(Math.tan(value)));
          expect(frequencies.asin(value)).toBe(round(Math.asin(value)));
          expect(frequencies.acos(value)).toBe(round(Math.acos(value)));
          expect(frequencies.atan(value)).toBe(round(Math.atan(value)));
          expect(frequencies.sinh(value)).toBe(round(Math.sinh(value)));
          expect(frequencies.cosh(value)).toBe(round(Math.cosh(value)));
          expect(frequencies.tanh(value)).toBe(round(Math.tanh(value)));
          expect(frequencies.asinh(value)).toBe(round(Math.asinh(value)));
          expect(frequencies.acosh(value)).toBe(round(Math.acosh(value)));
          expect(frequencies.atanh(value)).toBe(round(Math.atanh(value)));
          expect(frequencies.toRadians(value)).toBe(round((value * Math.PI) / 180));
          expect(frequencies.toDegrees(value)).toBe(round((value * 180) / Math.PI));
        }),
        { numRuns: 200 },
      );
      expect(frequencies.exp2(frequencies.from(10))).toBe(1024);
      expect(frequencies.toRadians(frequencies.from(180))).toBe(round(Math.PI));
      expect(frequencies.sqrt(frequencies.from(-1))).toBeNaN();
      expect(frequencies.ln(frequencies.zero)).toBe(-Inf);
    });

    it("signum and copysign (Rust semantics)", () => {
      // Rust: `f64::NAN.signum()` is NaN; `0.0.signum() == 1.0`; `(-0.0).signum() == -1.0`.
      expect(frequencies.signum(frequencies.nan)).toBeNaN();
      expect([
        frequencies.signum(frequencies.zero),
        frequencies.signum(frequencies.negZero),
        frequencies.signum(frequencies.from(-3)),
        frequencies.signum(frequencies.infinity),
      ]).toEqual([1, -1, -1, 1]);
      expect(frequencies.copysign(frequencies.from(3), frequencies.one)).toBe(3);
      expect(frequencies.copysign(frequencies.from(-3), frequencies.zero)).toBe(3);
      expect(frequencies.copysign(frequencies.from(3), frequencies.negInfinity)).toBe(-3);
      expect(Object.is(frequencies.copysign(frequencies.zero, frequencies.negZero), -0)).toBe(true);
      expect(frequencies.powi(frequencies.from(2), -2)).toBe(0.25);
      expect(frequencies.powi(frequencies.from(2), 3.9)).toBe(8);
    });

    it("min / max ignore NaN (IEEE minNum / maxNum); clamp keeps NaN", () => {
      fc.assert(
        fc.property(finite, finite, (x0, y0) => {
          const firstValue = frequencies.from(x0);
          const secondValue = frequencies.from(y0);
          expect(frequencies.min(firstValue, secondValue)).toBe(
            Math.min(firstValue, secondValue) === 0
              ? firstValue <= secondValue
                ? firstValue
                : secondValue
              : Math.min(firstValue, secondValue),
          );
          expect(frequencies.max(firstValue, secondValue)).toBe(
            Math.max(firstValue, secondValue) === 0
              ? firstValue >= secondValue
                ? firstValue
                : secondValue
              : Math.max(firstValue, secondValue),
          );
          expect(frequencies.min(frequencies.nan, firstValue)).toBe(firstValue);
          expect(frequencies.min(firstValue, frequencies.nan)).toBe(firstValue);
          expect(frequencies.max(frequencies.nan, firstValue)).toBe(firstValue);
          expect(frequencies.max(firstValue, frequencies.nan)).toBe(firstValue);
          const [lo, hi] =
            firstValue <= secondValue ? [firstValue, secondValue] : [secondValue, firstValue];
          const clampResult = frequencies.clamp(frequencies.from(0.5), lo, hi);
          expect(clampResult).toBe(0.5 < lo ? lo : 0.5 > hi ? hi : 0.5);
        }),
        { numRuns: 300 },
      );
      expect(frequencies.min(frequencies.from(1), frequencies.from(2))).toBe(1);
      expect(frequencies.min(frequencies.from(2), frequencies.from(1))).toBe(1);
      expect(frequencies.max(frequencies.from(1), frequencies.from(2))).toBe(2);
      expect(frequencies.max(frequencies.from(2), frequencies.from(1))).toBe(2);
      expect(frequencies.min(frequencies.nan, frequencies.nan)).toBeNaN();
      expect(
        frequencies.clamp(frequencies.from(-5), frequencies.from(-1), frequencies.from(1)),
      ).toBe(-1);
      expect(
        frequencies.clamp(frequencies.from(5), frequencies.from(-1), frequencies.from(1)),
      ).toBe(1);
      expect(
        frequencies.clamp(frequencies.from(0.5), frequencies.from(-1), frequencies.from(1)),
      ).toBe(0.5);
      expect(
        frequencies.clamp(frequencies.nan, frequencies.from(-1), frequencies.from(1)),
      ).toBeNaN();
    });

    it("nextUp / nextDown step one ulp, through zero and the subnormals", () => {
      expect(frequencies.nextUp(frequencies.zero)).toBe(minSubnormal);
      expect(frequencies.nextUp(frequencies.negZero)).toBe(minSubnormal);
      expect(frequencies.nextDown(frequencies.zero)).toBe(-minSubnormal);
      expect(frequencies.nextUp(frequencies.infinity)).toBe(Inf);
      expect(frequencies.nextUp(frequencies.nan)).toBeNaN();
      expect(frequencies.nextDown(frequencies.negInfinity)).toBe(-Inf);
      expect(frequencies.nextUp(frequencies.maxFinite)).toBe(Inf);
      expect(frequencies.nextDown(frequencies.infinity)).toBe(frequencies.maxFinite);
      fc.assert(
        fc.property(finite, (x0) => {
          const value = frequencies.from(x0);
          const up = frequencies.nextUp(value);
          expect(up > value).toBe(true);
          expect(frequencies.nextDown(up)).toBe(value === 0 ? 0 : value);
          // Nothing representable lies strictly between.
          expect(round((value + up) / 2) === value || round((value + up) / 2) === up).toBe(true);
        }),
        { numRuns: 300 },
      );
    });

    it("total order sorts -0 before +0 and NaN last", () => {
      expect(frequencies.Order(frequencies.negZero, frequencies.zero)).toBe(-1);
      expect(frequencies.Order(frequencies.zero, frequencies.negZero)).toBe(1);
      expect(frequencies.Order(frequencies.zero, frequencies.zero)).toBe(0);
      expect(frequencies.Order(frequencies.nan, frequencies.infinity)).toBe(1);
      expect(frequencies.Order(frequencies.infinity, frequencies.nan)).toBe(-1);
      expect(frequencies.Order(frequencies.nan, frequencies.nan)).toBe(0);
      expect(frequencies.Order(frequencies.from(1), frequencies.from(2))).toBe(-1);
      expect(frequencies.Order(frequencies.from(2), frequencies.from(1))).toBe(1);
      expect(frequencies.Equivalence(frequencies.one, frequencies.one)).toBe(true);
    });
  });

everyOperation("F64", Float.F64, (count) => count, 2 ** -1074);
everyOperation("F32", F32, Math.fround, 2 ** -149);

describe("Float.totalOrder", () => {
  it("is the IEEE 754 totalOrder on numbers", () => {
    expect(Float.totalOrder(-0, -0)).toBe(0);
    expect(Float.totalOrder(-0, 0)).toBe(-1);
    expect(Float.totalOrder(Number.NaN, 1)).toBe(1);
    expect(Float.totalOrder(1, Number.NaN)).toBe(-1);
    expect(Float.totalOrder(Number.NEGATIVE_INFINITY, -Number.MAX_VALUE)).toBe(-1);
  });
});

describe("NotNaN / Finite: remaining operations", () => {
  it("div, map, result and is", () => {
    const { Finite, NotNaN } = Float;
    expect(Finite.div(Finite(1), Finite(4))).toEqual(Option.some(0.25));
    // Division by zero leaves `Finite` but not `NotNaN` (unless it is 0/0).
    expect(Finite.div(Finite(1), Finite(0))).toEqual(Option.none());
    expect(NotNaN.div(NotNaN(1), NotNaN(0))).toEqual(Option.some(Number.POSITIVE_INFINITY));
    expect(NotNaN.div(NotNaN(0), NotNaN(0))).toEqual(Option.none());
    expect(Finite.sub(Finite(5), Finite(2))).toEqual(Option.some(3));
    expect(NotNaN.add(NotNaN(Number.POSITIVE_INFINITY), NotNaN(Number.NEGATIVE_INFINITY))).toEqual(
      Option.none(),
    );
    expect(NotNaN.mul(NotNaN(2), NotNaN(3))).toEqual(Option.some(6));
    expect(Finite.map(Finite(4), Math.sqrt)).toEqual(Option.some(2));
    expect(Finite.map(Finite(-1), Math.sqrt)).toEqual(Option.none());
    expect(Finite.map(Math.exp)(Finite(1000))).toEqual(Option.none());
    expect(NotNaN.map(NotNaN(-1), Math.log)).toEqual(Option.none());
    expect(NotNaN.map(NotNaN(0), Math.log)).toEqual(Option.some(Number.NEGATIVE_INFINITY));
    expect(Result.isSuccess(Finite.result(1))).toBe(true);
    expect(Result.isFailure(Finite.result(Number.NEGATIVE_INFINITY))).toBe(true);
    expect(Result.isFailure(NotNaN.result(Number.NaN))).toBe(true);
    expect(NotNaN.is(Number.POSITIVE_INFINITY)).toBe(true);
    expect(NotNaN.is(Number.NaN)).toBe(false);
    expect(Finite.is(-0)).toBe(true);
    expect(Finite.option(Number.NaN)).toEqual(Option.none());
    expect(Array.sort([Finite(3), Finite(-1), Finite(2)], Finite.Order)).toEqual([-1, 2, 3]);
    expect(Result.isFailure(Schema.decodeResult(NotNaN.schema)(Number.NaN))).toBe(true);
    expect(Schema.decodeResult(NotNaN.schema)(Number.POSITIVE_INFINITY)).toEqual(
      Result.succeed(Number.POSITIVE_INFINITY),
    );
  });
});

describe("F32 schemas", () => {
  it("schemaRounding encodes the f32 unchanged", () => {
    const f32 = F32.from(0.1);
    expect(Schema.encodeSync(F32.schemaRounding)(f32)).toBe(Math.fround(0.1));
    expect(Schema.encodeSync(F32.schema)(f32)).toBe(Math.fround(0.1));
    expect(F32.is(Number.NaN)).toBe(true);
    expect(F32.is("0.5")).toBe(false);
    expect(Schema.decodeResult(F32.schemaRounding)(1e39)).toEqual(
      Result.succeed(Number.POSITIVE_INFINITY),
    );
  });
});
