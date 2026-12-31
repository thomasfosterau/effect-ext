import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { pipe } from "effect/Function";
import * as Result from "effect/Result";
import * as fc from "fast-check";
import * as Checked from "@thomasfosterau/effect-ext/Checked";
import { I8 } from "@thomasfosterau/effect-ext/I8";
import { I64 } from "@thomasfosterau/effect-ext/I64";
import * as Integer from "@thomasfosterau/effect-ext/Integer";
import * as Num from "@thomasfosterau/effect-ext/Num";
import * as Overflowing from "@thomasfosterau/effect-ext/Overflowing";
import * as Saturating from "@thomasfosterau/effect-ext/Saturating";
import { U8 } from "@thomasfosterau/effect-ext/U8";
import { U64 } from "@thomasfosterau/effect-ext/U64";
import * as Wrapping from "@thomasfosterau/effect-ext/Wrapping";

describe("Wrapping", () => {
  it("is a lawful ring modulo 2^bits", () => {
    const i8 = Wrapping.I8;
    const arb = fc.integer({ min: -128, max: 127 }).map(I8.make);
    fc.assert(
      fc.property(arb, arb, arb, (first, second, third) => {
        expect(i8.add(i8.add(first, second), third)).toBe(i8.add(first, i8.add(second, third)));
        expect(i8.mul(i8.mul(first, second), third)).toBe(i8.mul(first, i8.mul(second, third)));
        expect(i8.mul(first, i8.add(second, third))).toBe(
          i8.add(i8.mul(first, second), i8.mul(first, third)),
        );
        expect(i8.add(first, i8.negate(first))).toBe(i8.zero);
        expect(i8.sub(first, second)).toBe(i8.add(first, i8.negate(second)));
      }),
    );
  });
  it("works with generic algorithms", () => {
    expect(Num.sum(Wrapping.U8)([U8.make(200), U8.make(100)])).toBe(44);
    expect(Num.pow(Wrapping.U8)(U8.make(2), 9)).toBe(0);
    expect(pipe(U8.make(250), Wrapping.U8.add(U8.make(10)))).toBe(4);
    expect(Wrapping.U8.from(-1)).toBe(255);
    expect(Wrapping.sum(U64)([U64.MAX, U64.one])).toBe(0n);
    expect(Integer.gcd(Wrapping.I64)(I64.make(-12n), I64.make(18n))).toBe(6n);
  });
  it("throws on division by zero", () => {
    expect(() => Wrapping.I8.div(I8.one, I8.zero)).toThrow(/divide by zero/);
  });
});

describe("Saturating", () => {
  it("clamps", () => {
    const i8 = Saturating.I8;
    expect(i8.add(I8.make(100), I8.make(100))).toBe(127);
    expect(i8.sub(I8.make(-100), I8.make(100))).toBe(-128);
    expect(i8.mul(I8.make(-100), I8.make(2))).toBe(-128);
    expect(i8.div(I8.MIN, I8.make(-1))).toBe(127);
    expect(i8.rem(I8.MIN, I8.make(-1))).toBe(0);
    expect(i8.negate(I8.MIN)).toBe(127);
    expect(i8.abs(I8.MIN)).toBe(127);
    expect(i8.pow(I8.make(-2), 9)).toBe(-128);
    expect(i8.from(1e9)).toBe(127);
    expect(Saturating.sum(U8)([U8.make(200), U8.make(100), U8.make(1)])).toBe(255);
    expect(Saturating.U8.negate(U8.make(5))).toBe(0);
  });
});

describe("Checked", () => {
  it("returns options", () => {
    expect(Checked.U8.add(U8.make(200), U8.make(100))).toEqual(Option.none());
    expect(Checked.U8.add(U8.make(1), U8.make(2))).toEqual(Option.some(3));
    expect(Checked.U8.sum([U8.make(100), U8.make(100), U8.make(100)])).toEqual(Option.none());
    expect(Checked.sum(U8)([U8.make(100), U8.make(100)])).toEqual(Option.some(200));
    expect(Checked.product(I64)([I64.make(1n << 31n), I64.make(1n << 31n), I64.make(2n)])).toEqual(
      Option.none(),
    );
    expect(Checked.U8.div(U8.one, U8.zero)).toEqual(Option.none());
    expect(Checked.I8.neg(I8.MIN)).toEqual(Option.none());
    expect(Checked.I8.shl(I8.one, 8)).toEqual(Option.none());
  });
});

describe("Overflowing", () => {
  it("reports overflow", () => {
    expect(Overflowing.U8.add(U8.MAX, U8.one)).toEqual([0, true]);
    expect(Overflowing.U8.add(U8.one, U8.one)).toEqual([2, false]);
    expect(Overflowing.U8.sum([U8.MAX, U8.one, U8.one])).toEqual([1, true]);
    expect(Overflowing.I8.neg(I8.MIN)).toEqual([-128, true]);
  });
});

describe("Result-returning arithmetic in Effect", () => {
  it.effect("fails with typed errors", () =>
    Effect.gen(function* () {
      const ok = yield* Effect.fromResult(U8.add(U8.make(1), U8.make(2)));
      expect(ok).toBe(3);
      const exit = yield* Effect.exit(Effect.fromResult(U8.add(U8.MAX, U8.one)));
      expect(Exit.isFailure(exit)).toBe(true);
      const tag = yield* Effect.fromResult(U8.div(U8.one, U8.zero)).pipe(
        Effect.catchTag("DivisionByZeroError", (error) => Effect.succeed(error.message)),
      );
      expect(tag).toBe("U8: attempt to divide by zero");
    }),
  );
  it("errors are yieldable and structurally equal", () => {
    const failure = Result.getFailure(I8.add(I8.MAX, I8.one));
    expect(
      Option.map(failure, (error) => [error._tag, error.operation, error.type, error.message]),
    ).toEqual(Option.some(["OverflowError", "add", "I8", "I8: attempt to add with overflow"]));
  });
});
