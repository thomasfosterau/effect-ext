// Keeps the examples in the numeric guide (`guides/numeric.md`) honest: a
// change to one updates the other in the same commit.
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { pipe } from "effect/Function";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Checked from "@thomasfosterau/effect-ext/Checked";
import * as Clamped from "@thomasfosterau/effect-ext/Clamped";
import * as Complex from "@thomasfosterau/effect-ext/Complex";
import { F32 } from "@thomasfosterau/effect-ext/F32";
import * as Float from "@thomasfosterau/effect-ext/Float";
import { I8 } from "@thomasfosterau/effect-ext/I8";
import { I64 } from "@thomasfosterau/effect-ext/I64";
import * as Integer from "@thomasfosterau/effect-ext/Integer";
import * as Num from "@thomasfosterau/effect-ext/Num";
import * as Overflowing from "@thomasfosterau/effect-ext/Overflowing";
import * as Range from "@thomasfosterau/effect-ext/Range";
import * as Rational from "effect/Rational";
import * as RationalExt from "@thomasfosterau/effect-ext/RationalExt";
import * as Saturating from "@thomasfosterau/effect-ext/Saturating";
import { U8 } from "@thomasfosterau/effect-ext/U8";
import { U64 } from "@thomasfosterau/effect-ext/U64";
import * as Wrapping from "@thomasfosterau/effect-ext/Wrapping";

/** The guide's "generic code" example, at module scope as it is there. */
const mean =
  <A>(fractional: Num.Fractional<A>, fromCount: (n: number) => A) =>
  (xs: ReadonlyArray<A>) =>
    fractional.div(Num.sum(fractional)(xs), fromCount(xs.length));

describe("numeric guide", () => {
  it("fixed-width integers", () => {
    const first = U8.make(200);
    const second = U8.make(100);
    expect(Result.isFailure(U8.add(first, second))).toBe(true);
    expect(U8.checkedAdd(first, second)).toEqual(Option.none());
    expect(U8.wrappingAdd(first, second)).toBe(44);
    expect(U8.saturatingAdd(first, second)).toBe(255);
    expect(U8.overflowingAdd(first, second)).toEqual([44, true]);
    expect(pipe(first, U8.saturatingSub(second))).toBe(100);
    expect(U8.from(256)).toEqual(Option.none());
    expect(U8.wrappingFrom(-1)).toBe(255);
    expect(U8.saturatingFrom(1e9)).toBe(255);
    expect(I8.checkedDiv(I8.MIN, I8.make(-1))).toEqual(Option.none());
    expect(I8.remEuclid(I8.make(-7), I8.make(3))).toEqual(Result.succeed(2));
    expect(U64.wrappingMul(U64.MAX, U64.MAX)).toBe(1n);
    expect(Schema.decodeSync(U8.schema)(42)).toBe(42);
    expect(Schema.decodeSync(U64.schemaFromString)("18446744073709551615")).toBe(U64.MAX);
  });

  it.effect("Effect integration", () =>
    Effect.gen(function* () {
      const first = U8.make(200);
      const second = U8.make(100);
      const program = Effect.gen(function* () {
        const total = yield* Effect.fromResult(U8.add(first, second));

        return total;
      }).pipe(Effect.catchTag("OverflowError", () => Effect.succeed(U8.MAX)));
      expect(yield* program).toBe(255);
    }),
  );

  it("strategies", () => {
    expect(Wrapping.U8.add(U8.make(250), U8.make(10))).toBe(4);
    expect(Num.sum(Wrapping.U8)([U8.make(200), U8.make(100)])).toBe(44);
    expect(Saturating.I8.mul(I8.make(-100), I8.make(2))).toBe(-128);
    expect(Checked.U8.sum([U8.make(100), U8.make(200)])).toEqual(Option.none());
    expect(Overflowing.U8.add(U8.MAX, U8.one)).toEqual([0, true]);
    expect(Integer.gcd(Wrapping.I64)(I64.make(-12n), I64.make(18n))).toBe(6n);
  });

  it("clamped", () => {
    const Volume = Clamped.int({ min: 0, max: 11 });
    expect(Volume.make(42)).toBe(11);
    expect(Volume.from(42)).toEqual(Option.none());
    expect(Volume.add(Volume.make(10), 5)).toBe(11);
    const Hue = Clamped.make({ min: 0, max: 360 });
    expect(Hue.wrap(370)).toBe(10);
    expect(Hue.rescale(Clamped.Percentage)(Hue.make(90))).toBe(25);
    expect(Clamped.UnitInterval.make(1.5)).toBe(1);
  });

  it("floats", () => {
    expect(Array.sort([3, Number.NaN, -0, 0, -1], Float.F64.Order)).toEqual([
      -1,
      -0,
      0,
      3,
      Number.NaN,
    ]);
    expect(Float.F64.roundTiesEven(2.5)).toBe(2);
    expect(Float.F64.nextUp(1)).toBe(1.0000000000000002);
    expect(F32.add(F32.from(0.1), F32.from(0.2))).toBe(
      Math.fround(Math.fround(0.1) + Math.fround(0.2)),
    );
    expect(Float.Finite.mul(Float.Finite(1e300), Float.Finite(1e300))).toEqual(Option.none());
    expect(Float.NotNaN.option(Number.NaN)).toEqual(Option.none());
  });

  it("rational and complex", () => {
    expect(Option.map(RationalExt.approximate(Math.PI, 1000n), Rational.format)).toEqual(
      Option.some("355/113"),
    );
    expect(RationalExt.toFixed(Rational.makeUnsafe(2n, 3n), 4)).toBe("0.6667");
    expect(Option.map(RationalExt.parse("1.5e-3"), Rational.format)).toEqual(Option.some("3/2000"));
    const complex = Complex.make(3, 4);
    expect(Complex.abs(complex)).toBe(5);
    expect(Complex.toString(Complex.mul(complex, Complex.i))).toBe("-4+3i");
  });

  it("generic code", () => {
    expect(
      Rational.format(
        mean(RationalExt.Field, (count) => Rational.fromBigInt(BigInt(count)))([
          Rational.fromBigInt(1n),
          Rational.fromBigInt(2n),
        ]),
      ),
    ).toBe("3/2");
    expect(Integer.extendedGcd(Num.bigint)(240n, 46n)).toEqual({ gcd: 2n, x: -9n, y: 47n });
    expect(Integer.divFloor(Num.bigint)(-7n, 2n)).toBe(-4n);
    expect(Integer.isPrime(2n ** 61n - 1n)).toBe(true);
    expect(Integer.modPow(4n, 13n, 497n)).toBe(445n);
    expect(globalThis.Array.from(Range.rangeStep(Num.bigint)(10n, 0n, -3n))).toEqual([
      10n,
      7n,
      4n,
      1n,
    ]);
  });
});
