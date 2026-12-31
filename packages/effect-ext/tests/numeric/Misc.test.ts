import { inspect } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import * as ArithmeticError from "@thomasfosterau/effect-ext/ArithmeticError";
import * as Complex from "@thomasfosterau/effect-ext/Complex";
import * as Float from "@thomasfosterau/effect-ext/Float";
import { I8 } from "@thomasfosterau/effect-ext/I8";
import { U8 } from "@thomasfosterau/effect-ext/U8";
import { getFailure } from "./helpers.ts";

describe("value objects", () => {
  it("are pipeable and inspectable", () => {
    const complex = Complex.make(1, -0).pipe(Complex.scale(2));
    expect(inspect(complex)).toBe("2-0i");
    expect(JSON.stringify(complex)).toBe('{"_id":"Complex","re":2,"im":0}');
    expect(Complex.isComplex(complex)).toBe(true);
  });
});

describe("ArithmeticError", () => {
  it("guards", () => {
    const failure = getFailure(I8.add(I8.MAX, I8.one));
    expect(ArithmeticError.isArithmeticError(failure)).toBe(true);
    expect(ArithmeticError.isArithmeticError(new RangeError("x"))).toBe(false);
    expect(failure).toBeInstanceOf(Error);
    expect(ArithmeticError.isArithmeticError(getFailure(U8.parse("zz")))).toBe(true);
  });
});

describe("Float misc", () => {
  it("covers the remaining operations", () => {
    const f64 = Float.F64;
    expect(f64.clamp(5, 0, 1)).toBe(1);
    expect(f64.isInfinite(Number.NEGATIVE_INFINITY)).toBe(true);
    expect(f64.mulAdd(2, 3, 4)).toBe(10);
    expect(f64.hypot(3, 4)).toBe(5);
    expect(f64.recip(4)).toBe(0.25);
    expect(f64.toRadians(180)).toBe(Math.PI);
    expect(f64.exp2(3)).toBe(8);
    expect(f64.signum(Number.NaN)).toBeNaN();
    expect(Float.totalOrder(1, 1)).toBe(0);
    expect(Float.totalOrder(Number.NaN, 1)).toBe(1);
  });
});
