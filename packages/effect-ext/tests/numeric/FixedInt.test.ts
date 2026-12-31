import { describe, expect, it } from "vite-plus/test";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as fc from "fast-check";
import * as FixedInt from "@thomasfosterau/effect-ext/FixedInt";
import { I8 } from "@thomasfosterau/effect-ext/I8";
import { I16 } from "@thomasfosterau/effect-ext/I16";
import { I32 } from "@thomasfosterau/effect-ext/I32";
import { I64 } from "@thomasfosterau/effect-ext/I64";
import { I128 } from "@thomasfosterau/effect-ext/I128";
import { U8 } from "@thomasfosterau/effect-ext/U8";
import { U16 } from "@thomasfosterau/effect-ext/U16";
import { U32 } from "@thomasfosterau/effect-ext/U32";
import { U64 } from "@thomasfosterau/effect-ext/U64";
import { U128 } from "@thomasfosterau/effect-ext/U128";
import { getFailure, getSome } from "./helpers.ts";
import { DomainError } from "@thomasfosterau/effect-ext/ArithmeticError";

type Any = FixedInt.FixedInt<any, any>;

const all: ReadonlyArray<Any> = [I8, I16, I32, I64, I128, U8, U16, U32, U64, U128];

const bounds = (fixedInt: Any) => {
  const min = BigInt(fixedInt.MIN);
  const max = BigInt(fixedInt.MAX);
  return { min, max };
};

const arb = (fixedInt: Any): fc.Arbitrary<any> => {
  const { min, max } = bounds(fixedInt);
  const edges = [
    min,
    max,
    0n,
    1n,
    min + 1n,
    max - 1n,
    max / 2n,
    ...(fixedInt.signed ? [-1n, min / 2n] : []),
  ];
  return fc
    .oneof(fc.constantFrom(...edges), fc.bigInt({ min, max }))
    .map((bound) => fixedInt.make(bound));
};

const ref = (fixedInt: Any) => {
  const { min, max } = bounds(fixedInt);
  const inRange = (bound: bigint) => bound >= min && bound <= max;
  const wrap = (bound: bigint) =>
    fixedInt.signed ? BigInt.asIntN(fixedInt.bits, bound) : BigInt.asUintN(fixedInt.bits, bound);
  const clamp = (bound: bigint) => (bound < min ? min : bound > max ? max : bound);
  const opt = (bound: bigint) =>
    inRange(bound) ? Option.some(fixedInt.make(bound)) : Option.none();
  return { inRange, wrap, clamp, opt, min, max };
};

const callback = (xValue: number | bigint) => BigInt(xValue);
/** Floor of `log_3(n)` for `n >= 1`; recursion depth is at most ~81 for 128-bit inputs. */
const ilog3 = (count: bigint): number => (count < 3n ? 0 : 1 + ilog3(count / 3n));
/** Truncating division, the reference for `div` / `rem`. */
const quot = (left: bigint, right: bigint) => left / right;
/** Euclidean division (non-negative remainder), the reference for `divEuclid` / `remEuclid`. */
const euclid = (left: bigint, right: bigint) => {
  const remainder =
    ((left % right) + (right < 0n ? -right : right)) % (right < 0n ? -right : right);
  return [(left - remainder) / right, remainder] as const;
};
const runs = { numRuns: 300 };

describe.each(all.map((fixedInt) => [fixedInt.name, fixedInt] as const))(
  "%s",
  (_name, fixedInt) => {
    const refResult = ref(fixedInt);

    it("constants", () => {
      expect(fixedInt.repr).toBe(fixedInt.bits <= 32 ? "number" : "bigint");
      expect(callback(fixedInt.MIN)).toBe(
        fixedInt.signed ? -(1n << callback(fixedInt.bits - 1)) : 0n,
      );
      expect(callback(fixedInt.MAX)).toBe(
        fixedInt.signed
          ? (1n << callback(fixedInt.bits - 1)) - 1n
          : (1n << callback(fixedInt.bits)) - 1n,
      );
      expect(fixedInt.isZero(fixedInt.zero)).toBe(true);
      expect(fixedInt.isOne(fixedInt.one)).toBe(true);
    });

    it("from / make / is", () => {
      expect(Option.isSome(fixedInt.from(fixedInt.MAX))).toBe(true);
      expect(Option.isNone(fixedInt.from(refResult.max + 1n))).toBe(true);
      expect(Option.isNone(fixedInt.from(refResult.min - 1n))).toBe(true);
      expect(Option.isNone(fixedInt.from(0.5))).toBe(true);
      expect(Option.isNone(fixedInt.from(Number.NaN))).toBe(true);
      expect(() => fixedInt.make(refResult.max + 1n)).toThrow(/is not a valid value in range/);
      expect(Result.isFailure(fixedInt.fromResult(refResult.max + 1n))).toBe(true);
      expect(fixedInt.is(fixedInt.MAX)).toBe(true);
      expect(fixedInt.is(fixedInt.repr === "number" ? 0.5 : 0)).toBe(false);
      expect(fixedInt.is("1")).toBe(false);
    });

    it("wrappingFrom / saturatingFrom", () => {
      fc.assert(
        fc.property(fc.bigInt({ min: -(1n << 200n), max: 1n << 200n }), (bound) => {
          expect(callback(fixedInt.wrappingFrom(bound))).toBe(refResult.wrap(bound));
          expect(callback(fixedInt.saturatingFrom(bound))).toBe(refResult.clamp(bound));
        }),
        runs,
      );
      expect(callback(fixedInt.saturatingFrom(Number.POSITIVE_INFINITY))).toBe(refResult.max);
      expect(callback(fixedInt.saturatingFrom(Number.NEGATIVE_INFINITY))).toBe(refResult.min);
      expect(callback(fixedInt.saturatingFrom(Number.NaN))).toBe(0n);
      expect(callback(fixedInt.wrappingFrom(Number.NaN))).toBe(0n);
      expect(callback(fixedInt.wrappingFrom(-1.9))).toBe(refResult.wrap(-1n));
      expect(callback(fixedInt.saturatingFrom(1e300))).toBe(refResult.max);
    });

    const binary = [
      {
        op: "add",
        exact: (left: bigint, right: bigint) => left + right,
        checked: fixedInt.checkedAdd,
        wrapping: fixedInt.wrappingAdd,
        saturating: fixedInt.saturatingAdd,
        overflowing: fixedInt.overflowingAdd,
        strict: fixedInt.add,
      },
      {
        op: "sub",
        exact: (left: bigint, right: bigint) => left - right,
        checked: fixedInt.checkedSub,
        wrapping: fixedInt.wrappingSub,
        saturating: fixedInt.saturatingSub,
        overflowing: fixedInt.overflowingSub,
        strict: fixedInt.sub,
      },
      {
        op: "mul",
        exact: (left: bigint, right: bigint) => left * right,
        checked: fixedInt.checkedMul,
        wrapping: fixedInt.wrappingMul,
        saturating: fixedInt.saturatingMul,
        overflowing: fixedInt.overflowingMul,
        strict: fixedInt.mul,
      },
    ];
    it.each(binary)(
      "$op: checked / wrapping / saturating / overflowing / strict",
      ({ exact: transform, checked, wrapping, saturating, overflowing, strict }) => {
        fc.assert(
          fc.property(arb(fixedInt), arb(fixedInt), (left, right) => {
            const exact = transform(callback(left), callback(right));
            expect(checked(left, right)).toEqual(refResult.opt(exact));
            expect(callback(wrapping(left, right))).toBe(refResult.wrap(exact));
            expect(callback(saturating(left, right))).toBe(refResult.clamp(exact));
            const [writer, flag] = overflowing(left, right);
            expect([callback(writer), flag]).toEqual([
              refResult.wrap(exact),
              !refResult.inRange(exact),
            ]);
            expect(Result.isSuccess(strict(left, right))).toBe(refResult.inRange(exact));
            // data-last
            expect(checked(right)(left)).toEqual(refResult.opt(exact));
          }),
          runs,
        );
      },
    );

    it("division family", () => {
      fc.assert(
        fc.property(arb(fixedInt), (value) => {
          expect(Option.isNone(fixedInt.checkedDiv(value, fixedInt.zero))).toBe(true);
          expect(Option.isNone(fixedInt.checkedRem(value, fixedInt.zero))).toBe(true);
          expect(() => fixedInt.wrappingDiv(value, fixedInt.zero)).toThrow(/by zero/);
          expect(() => fixedInt.saturatingDiv(value, fixedInt.zero)).toThrow(/by zero/);
          expect(getFailure(fixedInt.div(value, fixedInt.zero))._tag).toBe("DivisionByZeroError");
        }),
        runs,
      );
      fc.assert(
        fc.property(
          arb(fixedInt),
          arb(fixedInt).filter((other) => callback(other) !== 0n),
          (left, right) => {
            const amount = callback(left);
            const Bb = callback(right);
            const quotValue = quot(amount, Bb);
            const overflowCase = fixedInt.signed && amount === refResult.min && Bb === -1n;
            expect(fixedInt.checkedDiv(left, right)).toEqual(refResult.opt(quotValue));
            expect(callback(fixedInt.wrappingDiv(left, right))).toBe(refResult.wrap(quotValue));
            expect(callback(fixedInt.saturatingDiv(left, right))).toBe(refResult.clamp(quotValue));
            const [wq, oq] = fixedInt.overflowingDiv(left, right);
            expect([callback(wq), oq]).toEqual([
              refResult.wrap(quotValue),
              !refResult.inRange(quotValue),
            ]);
            expect(callback(fixedInt.wrappingRem(left, right))).toBe(amount % Bb);
            expect(Option.isNone(fixedInt.checkedRem(left, right))).toBe(overflowCase);
            expect(fixedInt.overflowingRem(left, right)[1]).toBe(overflowCase);
            const [eq, er] = euclid(amount, Bb);
            expect(fixedInt.checkedDivEuclid(left, right)).toEqual(refResult.opt(eq));
            expect(callback(fixedInt.wrappingDivEuclid(left, right))).toBe(refResult.wrap(eq));
            expect(callback(fixedInt.wrappingRemEuclid(left, right))).toBe(er);
            expect(Option.isNone(fixedInt.checkedRemEuclid(left, right))).toBe(overflowCase);
            expect(callback(fixedInt.midpoint(left, right))).toBe((amount + Bb) / 2n);
            expect(fixedInt.absDiff(left, right)).toBe(amount > Bb ? amount - Bb : Bb - amount);
          },
        ),
        runs,
      );
    });

    it("neg / abs / signum", () => {
      fc.assert(
        fc.property(arb(fixedInt), (value) => {
          const amount = callback(value);
          expect(fixedInt.checkedNeg(value)).toEqual(refResult.opt(-amount));
          expect(callback(fixedInt.wrappingNeg(value))).toBe(refResult.wrap(-amount));
          expect(callback(fixedInt.saturatingNeg(value))).toBe(refResult.clamp(-amount));
          const absA = amount < 0n ? -amount : amount;
          expect(fixedInt.checkedAbs(value)).toEqual(refResult.opt(absA));
          expect(callback(fixedInt.wrappingAbs(value))).toBe(refResult.wrap(absA));
          expect(callback(fixedInt.saturatingAbs(value))).toBe(refResult.clamp(absA));
          expect(callback(fixedInt.signum(value))).toBe(amount > 0n ? 1n : amount < 0n ? -1n : 0n);
          expect(fixedInt.isNegative(value)).toBe(amount < 0n);
          expect(fixedInt.isPositive(value)).toBe(amount > 0n);
        }),
        runs,
      );
    });

    it("pow", () => {
      fc.assert(
        fc.property(
          arb(fixedInt),
          fc.oneof(fc.integer({ min: 0, max: 8 }), fc.integer({ min: 0, max: 300 })),
          (value, exponent) => {
            const exact = callback(value) ** callback(exponent);
            expect(fixedInt.checkedPow(value, exponent)).toEqual(refResult.opt(exact));
            expect(callback(fixedInt.wrappingPow(value, exponent))).toBe(refResult.wrap(exact));
            expect(callback(fixedInt.saturatingPow(value, exponent))).toBe(refResult.clamp(exact));
            const [writer, flag] = fixedInt.overflowingPow(value, exponent);
            expect([callback(writer), flag]).toEqual([
              refResult.wrap(exact),
              !refResult.inRange(exact),
            ]);
          },
        ),
        { numRuns: 200 },
      );
      // Square-and-multiply, recursing once per bit of `e` (depth ~30 here).
      const modPow = (base: bigint, exponent: bigint, size: bigint): bigint => {
        if (exponent === 0n) return 1n % size;
        const half = modPow(base, exponent >> 1n, size);
        const sq = (half * half) % size;
        return exponent & 1n ? (sq * (base % size)) % size : sq;
      };
      expect(callback(fixedInt.wrappingPow(fixedInt.make(3), 1_000_000_007))).toBe(
        refResult.wrap(modPow(3n, 1_000_000_007n, 1n << callback(fixedInt.bits))),
      );
      expect(Result.isFailure(fixedInt.pow(fixedInt.one, -1))).toBe(true);
      expect(() => fixedInt.checkedPow(fixedInt.one, 1.5)).toThrow(
        /exponent must be a non-negative integer/,
      );
    });

    it("shifts and rotations", () => {
      const mask = (1n << callback(fixedInt.bits)) - 1n;
      fc.assert(
        fc.property(
          arb(fixedInt),
          fc.integer({ min: 0, max: fixedInt.bits * 3 }),
          (value, count) => {
            const amount = callback(value);
            const position = callback(count % fixedInt.bits);
            expect(callback(fixedInt.wrappingShl(value, count))).toBe(
              refResult.wrap(amount << position),
            );
            expect(callback(fixedInt.wrappingShr(value, count))).toBe(amount >> position);
            expect(Option.isNone(fixedInt.checkedShl(value, count))).toBe(count >= fixedInt.bits);
            expect(fixedInt.overflowingShl(value, count)[1]).toBe(count >= fixedInt.bits);
            const uintN = BigInt.asUintN(fixedInt.bits, amount);
            const rot =
              position === 0n
                ? uintN
                : ((uintN << position) | (uintN >> (callback(fixedInt.bits) - position))) & mask;
            expect(callback(fixedInt.rotateLeft(value, count))).toBe(refResult.wrap(rot));
            expect(fixedInt.rotateRight(fixedInt.rotateLeft(value, count), count)).toBe(value);
          },
        ),
        runs,
      );
    });

    it("bit operations", () => {
      fc.assert(
        fc.property(arb(fixedInt), arb(fixedInt), (left, right) => {
          const amount = callback(left);
          const Bb = callback(right);
          expect(callback(fixedInt.bitAnd(left, right))).toBe(refResult.wrap(amount & Bb));
          expect(callback(fixedInt.bitOr(left, right))).toBe(refResult.wrap(amount | Bb));
          expect(callback(fixedInt.bitXor(left, right))).toBe(refResult.wrap(amount ^ Bb));
          expect(callback(fixedInt.bitNot(left))).toBe(refResult.wrap(~amount));
          const bin = BigInt.asUintN(fixedInt.bits, amount)
            .toString(2)
            .padStart(fixedInt.bits, "0");
          expect(fixedInt.countOnes(left)).toBe(
            bin.split("").filter((part) => part === "1").length,
          );
          expect(fixedInt.countZeros(left)).toBe(
            bin.split("").filter((part) => part === "0").length,
          );
          expect(fixedInt.leadingZeros(left)).toBe(bin.length - bin.replace(/^0+/, "").length);
          expect(fixedInt.trailingZeros(left)).toBe(bin.length - bin.replace(/0+$/, "").length);
          expect(fixedInt.leadingOnes(left)).toBe(bin.length - bin.replace(/^1+/, "").length);
          expect(fixedInt.reverseBits(fixedInt.reverseBits(left))).toBe(left);
          expect(callback(fixedInt.reverseBits(left))).toBe(
            refResult.wrap(BigInt(`0b${bin.split("").toReversed().join("")}`)),
          );
          expect(fixedInt.swapBytes(fixedInt.swapBytes(left))).toBe(left);
          expect(fixedInt.fromBeBytes(fixedInt.toBeBytes(left))).toEqual(Option.some(left));
          expect(fixedInt.fromLeBytes(fixedInt.toLeBytes(left))).toEqual(Option.some(left));
          expect(Array.from(fixedInt.toBeBytes(left))).toEqual(
            Array.from(fixedInt.toLeBytes(left)).toReversed(),
          );
        }),
        runs,
      );
    });

    it("isqrt / ilog / powers of two", () => {
      fc.assert(
        fc.property(arb(fixedInt), (value) => {
          const amount = callback(value);
          // `None` exactly for negative inputs; otherwise the floor of the root.
          expect(
            Option.match(fixedInt.checkedIsqrt(value), {
              onNone: () => amount < 0n,
              onSome: (root) => {
                const radius = callback(root);
                return (
                  amount >= 0n &&
                  radius * radius <= amount &&
                  (radius + 1n) * (radius + 1n) > amount
                );
              },
            }),
          ).toBe(true);
          // Logarithms are defined for positive inputs only.
          const positive = (count: number) => (amount > 0n ? Option.some(count) : Option.none());
          expect(fixedInt.checkedIlog2(value)).toEqual(positive(amount.toString(2).length - 1));
          expect(fixedInt.checkedIlog10(value)).toEqual(positive(amount.toString().length - 1));
          expect(fixedInt.checkedIlog(value, fixedInt.make(3))).toEqual(positive(ilog3(amount)));
          expect(Result.isFailure(fixedInt.ilog10(value))).toBe(amount <= 0n);
          expect(fixedInt.isPowerOfTwo(value)).toBe(amount > 0n && (amount & (amount - 1n)) === 0n);
          const next = amount <= 1n ? 1n : 1n << callback((amount - 1n).toString(2).length);
          expect(fixedInt.checkedNextPowerOfTwo(value)).toEqual(refResult.opt(next));
        }),
        runs,
      );
    });

    it("parse / toString", () => {
      fc.assert(
        fc.property(arb(fixedInt), fc.integer({ min: 2, max: 36 }), (value, radix) => {
          expect(fixedInt.parse(fixedInt.toString(value, radix), radix)).toEqual(
            Result.succeed(value),
          );
        }),
        runs,
      );
      expect(Result.getFailure(fixedInt.parse("")).pipe(Option.map((error) => error._tag))).toEqual(
        Option.some("ParseError"),
      );
      expect(
        Result.getFailure(fixedInt.parse("12x")).pipe(Option.map((error) => error._tag)),
      ).toEqual(Option.some("ParseError"));
      expect(
        Result.getFailure(fixedInt.parse((refResult.max + 1n).toString())).pipe(
          Option.map((error) => error._tag),
        ),
      ).toEqual(Option.some("OutOfRangeError"));
      expect(fixedInt.parse("+1")).toEqual(Result.succeed(fixedInt.one));
    });

    it("schemas", () => {
      const decode = Schema.decodeUnknownResult(fixedInt.schema);
      expect(Result.isSuccess(decode(fixedInt.MAX))).toBe(true);
      expect(
        Result.isFailure(
          decode(fixedInt.repr === "number" ? Number(refResult.max) + 1 : refResult.max + 1n),
        ),
      ).toBe(true);
      expect(Result.isFailure(decode("1"))).toBe(true);
      const fromString = Schema.decodeUnknownResult(fixedInt.schemaFromString);
      expect(fromString(refResult.max.toString())).toEqual(Result.succeed(fixedInt.MAX));
      expect(Result.isFailure(fromString((refResult.max + 1n).toString()))).toBe(true);
      expect(Result.isFailure(fromString("Infinity"))).toBe(true);
      expect(Result.isFailure(fromString("NaN"))).toBe(true);
      expect(Schema.encodeSync(fixedInt.schemaFromString)(fixedInt.MAX)).toBe(
        refResult.max.toString(),
      );
    });

    it("order, min/max/clamp, ranges", () => {
      const one = fixedInt.one;
      const two = fixedInt.make(2);
      expect(fixedInt.Order(one, two)).toBe(-1);
      expect(fixedInt.min(one, two)).toBe(one);
      expect(fixedInt.max(two)(one)).toBe(two);
      expect(fixedInt.clamp(fixedInt.MAX, one, two)).toBe(two);
      expect([...fixedInt.range(fixedInt.zero, fixedInt.make(3))].map(callback)).toEqual([
        0n,
        1n,
        2n,
      ]);
      expect(
        [...fixedInt.rangeInclusive(fixedInt.make(refResult.max - 1n), fixedInt.MAX)].map(callback),
      ).toEqual([refResult.max - 1n, refResult.max]);
    });
  },
);

describe("custom widths", () => {
  it("U4", () => {
    const U4 = FixedInt.make<number & { readonly U4: unique symbol }>({
      name: "U4",
      bits: 4,
      signed: false,
    });
    expect(U4.MAX).toBe(15);
    expect(U4.wrappingAdd(U4.make(15), U4.make(1))).toBe(0);
    expect(() => U4.swapBytes(U4.one)).toThrow(/multiple of 8/);
  });
  it("I256", () => {
    const I256 = FixedInt.makeBig<bigint & { readonly I256: unique symbol }>({
      name: "I256",
      bits: 256,
      signed: true,
    });
    expect(I256.MAX).toBe((1n << 255n) - 1n);
    expect(Option.isNone(I256.checkedAdd(I256.MAX, I256.one))).toBe(true);
  });
  it("rejects invalid widths", () => {
    expect(() => FixedInt.make({ name: "X", bits: 33, signed: true })).toThrow(DomainError);
    expect(() => FixedInt.makeBig({ name: "X", bits: 0, signed: true })).toThrow(DomainError);
  });
  it("convert", () => {
    expect(FixedInt.convert(U8)(I16.make(255))).toEqual(Option.some(255));
    expect(FixedInt.convert(U8)(I16.make(-1))).toEqual(Option.none());
    expect(FixedInt.convert(I64)(U32.MAX)).toEqual(Option.some(4294967295n));
  });
  it("normalises negative zero", () => {
    expect(Object.is(I32.wrappingMul(I32.zero, I32.make(-3)), 0)).toBe(true);
    expect(Object.is(I32.make(-0), 0)).toBe(true);
    expect(Object.is(getSome(I32.checkedMul(I32.zero, I32.make(-3))), 0)).toBe(true);
    expect(Object.is(I32.wrappingRem(I32.make(-4), I32.make(2)), 0)).toBe(true);
  });
});

/** The success as a `bigint`, or the failure's tag: one comparable value per outcome. */
const outcome = <A extends number | bigint, E extends { readonly _tag: string }>(
  result: Result.Result<A, E>,
): bigint | string =>
  Result.match(result, {
    onSuccess: callback,
    onFailure: (value) => value._tag,
  });
const tagOf = <A, E extends { readonly _tag: string }>(result: Result.Result<A, E>) =>
  getFailure(result)._tag;
const messageOf = <A, E extends { readonly _tag: string; readonly message: string }>(
  result: Result.Result<A, E>,
) => {
  const failure = getFailure(result);
  return [failure._tag, failure.message];
};
const OVERFLOW = "OverflowError";

describe.each(all.map((fixedInt) => [fixedInt.name, fixedInt] as const))(
  "%s strict and remaining forms",
  (_name, fixedInt) => {
    const refResult = ref(fixedInt);
    const strictOf = (exact: bigint) => (refResult.inRange(exact) ? exact : OVERFLOW);

    it("neg / abs fail with OverflowError exactly when the exact result is out of range", () => {
      fc.assert(
        fc.property(arb(fixedInt), (value) => {
          const amount = callback(value);
          const absA = amount < 0n ? -amount : amount;
          expect(outcome(fixedInt.neg(value))).toEqual(strictOf(-amount));
          expect(outcome(fixedInt.abs(value))).toEqual(strictOf(absA));
          const [writer, flag] = fixedInt.overflowingAbs(value);
          expect([callback(writer), flag]).toEqual([
            refResult.wrap(absA),
            !refResult.inRange(absA),
          ]);
        }),
        runs,
      );
      // Rust: `i8::MIN.checked_abs() == None`, `i8::MIN.overflowing_abs() == (i8::MIN, true)`;
      // unsigned negation overflows for every non-zero value, `0u8.checked_neg() == Some(0)`.
      expect(outcome(fixedInt.abs(fixedInt.MIN))).toEqual(fixedInt.signed ? OVERFLOW : 0n);
      expect(outcome(fixedInt.neg(fixedInt.MIN))).toEqual(fixedInt.signed ? OVERFLOW : 0n);
      expect(outcome(fixedInt.neg(fixedInt.one))).toEqual(fixedInt.signed ? -1n : OVERFLOW);
      expect(fixedInt.overflowingAbs(fixedInt.MIN)).toEqual([fixedInt.MIN, fixedInt.signed]);
      expect(outcome(fixedInt.abs(fixedInt.MAX))).toEqual(refResult.max);
    });

    it("strict division, Euclidean division and remainders", () => {
      fc.assert(
        fc.property(
          arb(fixedInt),
          arb(fixedInt).filter((other) => callback(other) !== 0n),
          (left, right) => {
            const amount = callback(left);
            const Bb = callback(right);
            const overflowCase = fixedInt.signed && amount === refResult.min && Bb === -1n;
            const [eq, er] = euclid(amount, Bb);
            expect([
              outcome(fixedInt.div(left, right)),
              outcome(fixedInt.divEuclid(left, right)),
              outcome(fixedInt.rem(left, right)),
              outcome(fixedInt.remEuclid(left, right)),
            ]).toEqual(
              overflowCase
                ? [OVERFLOW, OVERFLOW, OVERFLOW, OVERFLOW]
                : [quot(amount, Bb), eq, amount % Bb, er],
            );
            expect(outcome(fixedInt.divEuclid(right)(left))).toEqual(overflowCase ? OVERFLOW : eq);
          },
        ),
        runs,
      );
      expect(tagOf(fixedInt.divEuclid(fixedInt.one, fixedInt.zero))).toBe("DivisionByZeroError");
      expect(messageOf(fixedInt.rem(fixedInt.one, fixedInt.zero))).toEqual([
        "DivisionByZeroError",
        `${fixedInt.name}: attempt to calculate the remainder by zero`,
      ]);
      expect(tagOf(fixedInt.remEuclid(fixedInt.one, fixedInt.zero))).toBe("DivisionByZeroError");
      expect(Option.isNone(fixedInt.checkedDivEuclid(fixedInt.one, fixedInt.zero))).toBe(true);
      expect(Option.isNone(fixedInt.checkedDivEuclid(fixedInt.MAX, fixedInt.zero))).toBe(true);
    });

    it("strict pow fails with OverflowError past the type's range", () => {
      expect(outcome(fixedInt.pow(fixedInt.make(2), fixedInt.bits - 2))).toBe(
        1n << callback(fixedInt.bits - 2),
      );
      expect(messageOf(fixedInt.pow(fixedInt.make(2), fixedInt.bits))).toEqual([
        OVERFLOW,
        `${fixedInt.name}: attempt to pow with overflow`,
      ]);
      expect(tagOf(fixedInt.pow(fixedInt.one, 1.5))).toBe("DomainError");
      expect(outcome(fixedInt.pow(fixedInt.zero, 0))).toBe(1n);
      expect(outcome(fixedInt.pow(3)(fixedInt.make(2)))).toBe(8n);
    });

    it("strict and checked shifts", () => {
      fc.assert(
        fc.property(
          arb(fixedInt),
          fc.integer({ min: 0, max: fixedInt.bits * 2 }),
          (value, count) => {
            const amount = callback(value);
            const tooFar = count >= fixedInt.bits;
            expect(outcome(fixedInt.shl(value, count))).toEqual(
              tooFar ? OVERFLOW : refResult.wrap(amount << callback(count)),
            );
            expect(outcome(fixedInt.shr(value, count))).toEqual(
              tooFar ? OVERFLOW : amount >> callback(count),
            );
            expect(Option.map(fixedInt.checkedShr(value, count), callback)).toEqual(
              tooFar ? Option.none() : Option.some(amount >> callback(count)),
            );
            const [state, flag] = fixedInt.overflowingShr(value, count);
            expect([callback(state), flag]).toEqual([
              amount >> callback(count % fixedInt.bits),
              tooFar,
            ]);
          },
        ),
        runs,
      );
      expect(tagOf(fixedInt.shl(fixedInt.one, -1))).toBe("DomainError");
      expect(tagOf(fixedInt.shr(fixedInt.one, 0.5))).toBe("DomainError");
      expect(() => fixedInt.checkedShr(fixedInt.one, -1)).toThrow(
        /shift amount must be a non-negative integer/,
      );
      expect(() => fixedInt.overflowingShr(fixedInt.one, -1)).toThrow(/shift amount/);
    });

    it("ilog2 / ilog / isqrt in strict form", () => {
      fc.assert(
        fc.property(arb(fixedInt), (value) => {
          const amount = callback(value);
          const positive = (count: number) =>
            amount > 0n ? Result.succeed(count) : Result.fail("DomainError");
          expect(Result.mapError(fixedInt.ilog2(value), (error) => error._tag)).toEqual(
            positive(amount.toString(2).length - 1),
          );
          expect(
            Result.mapError(fixedInt.ilog(value, fixedInt.make(3)), (error) => error._tag),
          ).toEqual(positive(ilog3(amount)));
          expect(Result.isSuccess(fixedInt.isqrt(value))).toBe(amount >= 0n);
        }),
        runs,
      );
      // Rust panics on `ilog` with a base below 2.
      expect(messageOf(fixedInt.ilog(fixedInt.make(8), fixedInt.one))).toEqual([
        "DomainError",
        `${fixedInt.name}: ilog: base must be at least 2, got 1`,
      ]);
      expect(Option.isNone(fixedInt.checkedIlog(fixedInt.make(8), fixedInt.zero))).toBe(true);
    });

    it("trailingOnes, toNumber, default radix, min/max/clamp", () => {
      fc.assert(
        fc.property(arb(fixedInt), arb(fixedInt), (left, right) => {
          const amount = callback(left);
          const bin = BigInt.asUintN(fixedInt.bits, amount)
            .toString(2)
            .padStart(fixedInt.bits, "0");
          expect(fixedInt.trailingOnes(left)).toBe(bin.length - bin.replace(/1+$/, "").length);
          expect(fixedInt.toNumber(left)).toBe(Number(amount));
          expect(fixedInt.toString(left)).toBe(amount.toString());
          const Bb = callback(right);
          expect(callback(fixedInt.min(left, right))).toBe(amount < Bb ? amount : Bb);
          expect(callback(fixedInt.max(left, right))).toBe(amount > Bb ? amount : Bb);
          const [lo, hi] = amount <= Bb ? [left, right] : [right, left];
          expect(fixedInt.clamp(fixedInt.MIN, lo, hi)).toBe(lo);
          expect(fixedInt.clamp(fixedInt.MAX, lo, hi)).toBe(hi);
        }),
        runs,
      );
      expect(fixedInt.trailingOnes(fixedInt.MAX)).toBe(
        fixedInt.signed ? fixedInt.bits - 1 : fixedInt.bits,
      );
    });

    it("fromLeBytes / fromBeBytes reject the wrong length", () => {
      const quotient = fixedInt.bits / 8;
      expect(Option.isNone(fixedInt.fromLeBytes(new Uint8Array(quotient + 1)))).toBe(true);
      expect(Option.isNone(fixedInt.fromLeBytes(new Uint8Array(quotient - 1)))).toBe(true);
      expect(Option.isNone(fixedInt.fromBeBytes(new Uint8Array(0)))).toBe(true);
    });

    it("ParseError message quotes the input as JSON", () => {
      expect(messageOf(fixedInt.parse('1"x'))).toEqual([
        "ParseError",
        `${fixedInt.name}: cannot parse "1\\"x"`,
      ]);
    });
  },
);

describe("strict error messages", () => {
  it("name the type and the operation", () => {
    expect(messageOf(I8.abs(I8.MIN))).toEqual([
      OVERFLOW,
      "I8: attempt to take the absolute value with overflow",
    ]);
    expect(messageOf(I128.neg(I128.MIN))).toEqual([
      OVERFLOW,
      "I128: attempt to negate with overflow",
    ]);
    expect(messageOf(U8.neg(U8.one))).toEqual([OVERFLOW, "U8: attempt to negate with overflow"]);
    expect(messageOf(U16.shl(U16.one, 16))).toEqual([
      OVERFLOW,
      "U16: attempt to shift left with overflow",
    ]);
    expect(messageOf(I32.shr(I32.one, -1))).toEqual([
      "DomainError",
      "I32: shift right: shift amount must be a non-negative integer, got -1",
    ]);
    expect(messageOf(U64.ilog2(U64.zero))).toEqual([
      "DomainError",
      "U64: ilog2: argument must be positive, got 0",
    ]);
  });
});

const signedTypes: ReadonlyArray<Any> = [I8, I16, I32, I64, I128];

describe.each(signedTypes.map((signedType) => [signedType.name, signedType] as const))(
  "%s Euclidean division (Rust's examples)",
  (_name, fixedInt) => {
    it("rounds so the remainder is non-negative", () => {
      // Rust: `(-7i8).div_euclid(2) == -4`, `(-7i8).rem_euclid(2) == 1`, `7i8.div_euclid(-2) == -3`.
      expect([
        outcome(fixedInt.divEuclid(fixedInt.make(-7), fixedInt.make(2))),
        outcome(fixedInt.remEuclid(fixedInt.make(-7), fixedInt.make(2))),
        outcome(fixedInt.divEuclid(fixedInt.make(7), fixedInt.make(-2))),
        outcome(fixedInt.remEuclid(fixedInt.make(7), fixedInt.make(-2))),
        outcome(fixedInt.div(fixedInt.make(-7), fixedInt.make(2))),
        outcome(fixedInt.rem(fixedInt.make(-7), fixedInt.make(2))),
      ]).toEqual([-4n, 1n, -3n, 1n, -3n, -1n]);
    });
  },
);
