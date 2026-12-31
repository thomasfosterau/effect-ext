import { describe, expect, it } from "vite-plus/test";
import * as Equal from "effect/Equal";
import * as Hash from "effect/Hash";
import * as Schema from "effect/Schema";
import * as fc from "fast-check";
import * as Complex from "@thomasfosterau/effect-ext/Complex";
import * as Num from "@thomasfosterau/effect-ext/Num";
import { DomainError } from "@thomasfosterau/effect-ext/ArithmeticError";

const close = Complex.approxEquals(1e-9);

describe("Complex", () => {
  const complex = Complex.make(3, 4);
  it("basic arithmetic", () => {
    expect(Complex.abs(complex)).toBe(5);
    expect(Complex.toString(Complex.mul(complex, Complex.i))).toBe("-4+3i");
    expect(Complex.toString(Complex.conj(complex))).toBe("3-4i");
    expect(
      close(Complex.mul(Complex.div(complex, Complex.make(1, -2)), Complex.make(1, -2)), complex),
    ).toBe(true);
    expect(close(Complex.mul(complex, Complex.recip(complex)), Complex.one)).toBe(true);
    expect(Complex.normSqr(complex)).toBe(25);
    expect(Equal.equals(Complex.make(1, 2), Complex.make(1, 2))).toBe(true);
    expect(Num.sum(Complex.Field)([complex, complex])).toEqual(Complex.make(6, 8));
  });
  it("transcendental functions", () => {
    expect(close(Complex.exp(Complex.make(0, Math.PI)), Complex.make(-1, 0))).toBe(true);
    expect(close(Complex.exp(Complex.ln(complex)), complex)).toBe(true);
    expect(close(Complex.mul(Complex.sqrt(complex), Complex.sqrt(complex)), complex)).toBe(true);
    expect(Complex.sqrt(Complex.make(-4))).toEqual(Complex.make(0, 2));
    expect(
      close(Complex.powi(complex, 3), Complex.mul(complex, Complex.mul(complex, complex))),
    ).toBe(true);
    expect(close(Complex.powi(complex, -1), Complex.recip(complex))).toBe(true);
    expect(close(Complex.powf(complex, 0.5), Complex.sqrt(complex))).toBe(true);
    expect(close(Complex.powc(Complex.i, Complex.i), Complex.make(Math.exp(-Math.PI / 2)))).toBe(
      true,
    );
    const firstComplex = Complex.sin(complex);
    const secondComplex = Complex.cos(complex);
    expect(
      close(
        Complex.add(
          Complex.mul(firstComplex, firstComplex),
          Complex.mul(secondComplex, secondComplex),
        ),
        Complex.one,
      ),
    ).toBe(true);
    expect(close(Complex.tanh(Complex.zero), Complex.zero)).toBe(true);
    const [radius, time] = Complex.toPolar(complex);
    expect(close(Complex.fromPolar(radius, time), complex)).toBe(true);
  });
  it("schemas", () => {
    const decoded = Schema.decodeSync(Complex.schemaFromStruct)({ re: 1, im: -1 });
    expect(Complex.toString(decoded)).toBe("1-1i");
    expect(Schema.encodeSync(Complex.schemaFromStruct)(complex)).toEqual({ re: 3, im: 4 });
  });
});

const arbPart = fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e6, max: 1e6 });
const arbComplex = fc.tuple(arbPart, arbPart).map(([re, im]) => Complex.make(re, im));
const relClose = (left: Complex.Complex, right: Complex.Complex) =>
  Complex.abs(Complex.sub(left, right)) <=
  1e-9 * Math.max(1, Complex.abs(left), Complex.abs(right));

describe("Complex: remaining operations", () => {
  it("negate, conj, scale and division agree with the field laws", () => {
    fc.assert(
      fc.property(arbComplex, arbComplex, (left, right) => {
        expect(Complex.negate(left)).toEqual(Complex.make(-left.re, -left.im));
        expect(relClose(Complex.add(left, Complex.negate(left)), Complex.zero)).toBe(true);
        expect(Complex.scale(left, 2)).toEqual(Complex.make(left.re * 2, left.im * 2));
        expect(Complex.scale(3)(left)).toEqual(Complex.make(left.re * 3, left.im * 3));
        // a * conj(a) = |a|^2 (real)
        const complex = Complex.mul(left, Complex.conj(left));
        expect(Math.abs(complex.re - Complex.normSqr(left))).toBeLessThanOrEqual(
          1e-9 * Math.max(1, complex.re),
        );
        // (a / b) * b = a whenever b != 0 (both branches of Smith's algorithm)
        fc.pre(Complex.abs(right) > 1e-3);
        expect(relClose(Complex.mul(Complex.div(left, right), right), left)).toBe(true);
      }),
      { numRuns: 300 },
    );
    // Smith's algorithm, |re| >= |im| with a non-zero imaginary part.
    expect(close(Complex.div(Complex.make(5, 5), Complex.make(2, 1)), Complex.make(3, 1))).toBe(
      true,
    );
    // ... and |re| < |im|.
    expect(close(Complex.div(Complex.make(5, 5), Complex.make(1, 2)), Complex.make(3, -1))).toBe(
      true,
    );
    // Division by a real.
    expect(Complex.div(Complex.make(4, -6), Complex.make(2))).toEqual(Complex.make(2, -3));
    // Division by zero yields non-finite parts, as IEEE floats do.
    expect(Complex.isFinite(Complex.div(Complex.one, Complex.zero))).toBe(false);
  });

  it("principal square root on every branch", () => {
    expect(Complex.sqrt(Complex.make(9))).toEqual(Complex.make(3, 0));
    expect(Object.is(Complex.sqrt(Complex.make(4, -0)).im, -0)).toBe(true);
    expect(Complex.sqrt(Complex.make(-4, -0))).toEqual(Complex.make(0, -2));
    expect(Complex.sqrt(Complex.make(-4, 0))).toEqual(Complex.make(0, 2));
    // num-complex: sqrt(-2i) = 1 - i, sqrt(2i) = 1 + i.
    expect(close(Complex.sqrt(Complex.make(0, -2)), Complex.make(1, -1))).toBe(true);
    expect(close(Complex.sqrt(Complex.make(0, 2)), Complex.make(1, 1))).toBe(true);
    // A part tiny next to the other must survive cancellation. Expected values are num-complex's.
    expect(Complex.sqrt(Complex.make(1, 1e-10))).toEqual(Complex.make(1, 5e-11));
    expect(Complex.sqrt(Complex.make(-1, 1e-10))).toEqual(Complex.make(5e-11, 1));
    expect(Complex.sqrt(Complex.make(-1, -1e-10))).toEqual(Complex.make(5e-11, -1));
    const tiny = Complex.sqrt(Complex.make(0.054794158005943776, 1.0000000000000003e-9));
    expect(Math.abs(tiny.im - 2.1360080026736956e-9)).toBeLessThanOrEqual(
      1e-15 * 2.1360080026736956e-9 * 4,
    );
    // Any finite parts, ill-conditioned ones included (subnormal-scale parts
    // are left out: their square underflows). Each part of `r * r` must match
    // its own part of `a` relative to that part's size, so a lost small part
    // fails even when the other part is large.
    const part = fc
      .double({ min: -1e100, max: 1e100, noNaN: true })
      .filter((xValue) => xValue === 0 || Math.abs(xValue) > 1e-100);
    fc.assert(
      fc.property(fc.tuple(part, part), ([re, im]) => {
        const firstComplex = Complex.make(re, im);
        const secondComplex = Complex.sqrt(firstComplex);
        const squared = Complex.mul(secondComplex, secondComplex);
        expect(secondComplex.re).toBeGreaterThanOrEqual(0);
        expect(Math.abs(squared.re - re)).toBeLessThanOrEqual(1e-12 * Complex.abs(firstComplex));
        expect(Math.abs(squared.im - im)).toBeLessThanOrEqual(1e-12 * Math.abs(im));
      }),
      { numRuns: 2000 },
    );
  });

  it("powers: zero bases, real and complex exponents, bad exponents", () => {
    // Rust num-complex: `0^0 = 1`, `0^x = 0` otherwise.
    expect(Complex.powf(Complex.zero, 0)).toBe(Complex.one);
    expect(Complex.powf(Complex.zero, 2.5)).toBe(Complex.zero);
    expect(Complex.powf(Complex.make(0, 1), 0)).toEqual(Complex.make(1, 0));
    expect(close(Complex.powf(Complex.make(0, 1), 2), Complex.make(-1, 0))).toBe(true);
    expect(close(Complex.powf(Complex.make(-8), 1 / 3), Complex.make(1, Math.sqrt(3)))).toBe(true);
    expect(Complex.powc(Complex.zero, Complex.zero)).toBe(Complex.one);
    expect(Complex.powc(Complex.zero, Complex.i)).toBe(Complex.zero);
    expect(Complex.powc(Complex.zero, Complex.one)).toBe(Complex.zero);
    expect(close(Complex.powc(Complex.make(2), Complex.make(3)), Complex.make(8))).toBe(true);
    expect(close(Complex.powc(Complex.i, Complex.zero), Complex.one)).toBe(true);
    expect(Complex.powi(Complex.i, 0)).toEqual(Complex.one);
    expect(close(Complex.powi(Complex.i, 4), Complex.one)).toBe(true);
    expect(() => Complex.powi(Complex.i, 1.5)).toThrow(DomainError);
    expect(() => Complex.powi(Complex.i, Number.POSITIVE_INFINITY)).toThrow(/safe integer/);
  });

  it("tan, tanh, sinh and cosh satisfy their identities", () => {
    fc.assert(
      fc.property(
        fc.tuple(
          fc.double({ min: -3, max: 3, noNaN: true }),
          fc.double({ min: -3, max: 3, noNaN: true }),
        ),
        ([re, im]) => {
          const firstComplex = Complex.make(re, im);
          const secondComplex = Complex.cos(firstComplex);
          fc.pre(Complex.abs(secondComplex) > 1e-3);
          expect(
            relClose(
              Complex.mul(Complex.tan(firstComplex), secondComplex),
              Complex.sin(firstComplex),
            ),
          ).toBe(true);
          // cosh² − sinh² = 1
          const ch = Complex.cosh(firstComplex);
          const sh = Complex.sinh(firstComplex);
          expect(relClose(Complex.sub(Complex.mul(ch, ch), Complex.mul(sh, sh)), Complex.one)).toBe(
            true,
          );
          fc.pre(Complex.abs(ch) > 1e-3);
          expect(relClose(Complex.mul(Complex.tanh(firstComplex), ch), sh)).toBe(true);
        },
      ),
      { numRuns: 200 },
    );
    expect(close(Complex.tan(Complex.make(Math.PI / 4)), Complex.one)).toBe(true);
    // tan(i) = i·tanh(1)
    expect(close(Complex.tan(Complex.i), Complex.make(0, Math.tanh(1)))).toBe(true);
  });

  it("predicates", () => {
    expect(Complex.isNaN(Complex.make(Number.NaN, 0))).toBe(true);
    expect(Complex.isNaN(Complex.make(0, Number.NaN))).toBe(true);
    expect(Complex.isNaN(Complex.make(1, 2))).toBe(false);
    expect(Complex.isFinite(Complex.make(1, 2))).toBe(true);
    expect(Complex.isFinite(Complex.make(Number.POSITIVE_INFINITY, 0))).toBe(false);
    expect(Complex.isFinite(Complex.make(0, Number.NEGATIVE_INFINITY))).toBe(false);
    expect(Complex.isFinite(Complex.make(0, Number.NaN))).toBe(false);
    expect(Complex.isReal(Complex.make(3))).toBe(true);
    expect(Complex.isReal(Complex.make(3, -0))).toBe(true);
    expect(Complex.isReal(Complex.i)).toBe(false);
    expect(Complex.isComplex(Complex.i)).toBe(true);
    expect(Complex.isComplex({ re: 0, im: 1 })).toBe(false);
  });

  it("Equivalence is ===-based; Equal is Object.is-based", () => {
    expect(Complex.Equivalence(Complex.make(1, 2), Complex.make(1, 2))).toBe(true);
    expect(Complex.Equivalence(Complex.make(0, 0), Complex.make(-0, -0))).toBe(true);
    expect(Complex.Equivalence(Complex.make(1, 2), Complex.make(1, 3))).toBe(false);
    expect(Complex.Equivalence(Complex.make(2, 2), Complex.make(1, 2))).toBe(false);
    const nan = Complex.make(Number.NaN, 0);
    expect(Complex.Equivalence(nan, nan)).toBe(false);
    expect(Equal.equals(nan, Complex.make(Number.NaN, 0))).toBe(true);
    expect(Equal.equals(Complex.make(0, 0), Complex.make(-0, 0))).toBe(false);
    expect(Hash.hash(Complex.make(1, 2))).toBe(Hash.hash(Complex.make(1, 2)));
    // The default tolerance is 1e-12.
    const eq = Complex.approxEquals();
    expect(eq(Complex.one, Complex.make(1 + 1e-13))).toBe(true);
    expect(eq(Complex.one, Complex.make(1 + 1e-11))).toBe(false);
  });

  it("toString signs the imaginary part, -0 included", () => {
    expect(Complex.toString(Complex.make(1, -0))).toBe("1-0i");
    expect(Complex.toString(Complex.make(-1.5, 0))).toBe("-1.5+0i");
    expect(String(Complex.make(0, -2))).toBe("0-2i");
  });

  it("the Field instance", () => {
    const field = Complex.Field;
    expect(field.isZero(Complex.zero)).toBe(true);
    expect(field.isZero(Complex.make(-0, -0))).toBe(true);
    expect(field.isZero(Complex.make(0, 1))).toBe(false);
    expect(field.isZero(Complex.make(1, 0))).toBe(false);
    expect(field.isOne(Complex.make(1, 0))).toBe(true);
    expect(field.isOne(Complex.make(1, 1))).toBe(false);
    expect(field.isOne(Complex.make(2, 0))).toBe(false);
    expect(field.isOne(Complex.i)).toBe(false);
    expect(field.Equivalence(field.one, Complex.one)).toBe(true);
    expect(close(field.div(Complex.make(2, 2), Complex.make(1, 1)), Complex.make(2))).toBe(true);
    expect(close(field.recip(Complex.i), Complex.make(0, -1))).toBe(true);
    expect(field.sub(Complex.i, Complex.i)).toEqual(Complex.zero);
    expect(Num.product(field)([Complex.i, Complex.i])).toEqual(Complex.make(-1, 0));
  });

  it("schema accepts only Complex values", () => {
    expect(Schema.is(Complex.schema)(Complex.i)).toBe(true);
    expect(Schema.is(Complex.schema)({ re: 0, im: 1 })).toBe(false);
  });
});
