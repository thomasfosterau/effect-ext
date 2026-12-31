/**
 * Complex numbers over IEEE 754 doubles (Rust's `num-complex`
 * `Complex64`).
 *
 * @example
 * ```ts
 * import * as Complex from "@thomasfosterau/effect-ext/Complex"
 *
 * const z = Complex.make(3, 4)
 * Complex.abs(z)                          // 5
 * Complex.toString(Complex.mul(z, Complex.i)) // "-4+3i"
 * Complex.exp(Complex.make(0, Math.PI))   // ≈ -1
 * ```
 *
 * @since 0.1.0
 */
import { DomainError } from "./ArithmeticError.ts";
import * as Equal from "effect/Equal";
import type * as Eqv from "effect/Equivalence";
import * as Hash from "effect/Hash";
import type { Pipeable } from "effect/Pipeable";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { powBySquaring } from "./internal/numeric/iterate.ts";
import { Value } from "./internal/numeric/value.ts";
import { type Fractional, type Operator, operator } from "./Num.ts";

const TypeId = "~effect-ext/Complex";

/**
 * A complex number `re + im·i`.
 *
 * Two complex numbers are `Equal` when both parts are identical according
 * to `Object.is` (so `NaN` equals `NaN`).
 *
 * @category models
 * @since 0.1.0
 */
export interface Complex extends Equal.Equal, Pipeable {
  readonly [TypeId]: typeof TypeId;
  readonly re: number;
  readonly im: number;
  /** The value's canonical text form, as returned by `toString` (and used by `String(value)`). */
  toString(): string;
}

/** Only `ComplexImpl` instances carry `TypeId`, so its presence identifies a {@link Complex}. */
const hasTypeId = <T>(input: T): input is T & Complex => Predicate.hasProperty(input, TypeId);

class ComplexImpl extends Value implements Complex {
  readonly [TypeId] = TypeId;
  readonly re: number;
  readonly im: number;
  constructor(re: number, im: number) {
    super();
    this.re = re;
    this.im = im;
  }
  [Equal.symbol](that: Equal.Equal): boolean {
    return hasTypeId(that) && Object.is(that.re, this.re) && Object.is(that.im, this.im);
  }
  [Hash.symbol](): number {
    return Hash.combine(Hash.number(this.re))(Hash.number(this.im));
  }
  toString(): string {
    const im = this.im;
    const sign = im < 0 || Object.is(im, -0) ? "-" : "+";
    return `${this.re}${sign}${Math.abs(im)}i`;
  }
  toJSON() {
    return { _id: "Complex", re: this.re, im: this.im };
  }
}

/**
 * @category guards
 * @since 0.1.0
 */
export const isComplex = (input: unknown): input is Complex => hasTypeId(input);

/**
 * @category constructors
 * @since 0.1.0
 */
export const make = (re: number, im = 0): Complex => new ComplexImpl(re, im);

/**
 * Builds a complex number from polar coordinates.
 *
 * @category constructors
 * @since 0.1.0
 */
export const fromPolar = (result: number, theta: number): Complex =>
  make(result * Math.cos(theta), result * Math.sin(theta));

/**
 * @category constants
 * @since 0.1.0
 */
export const zero: Complex = make(0, 0);

/**
 * @category constants
 * @since 0.1.0
 */
export const one: Complex = make(1, 0);

const imaginaryUnit: Complex = make(0, 1);

export {
  /**
   * The imaginary unit.
   *
   * @category constants
   * @since 0.1.0
   */
  imaginaryUnit as i,
};

// -----------------------------------------------------------------------------
// arithmetic
// -----------------------------------------------------------------------------

/**
 * Adds two complex numbers.
 *
 * @category math
 * @since 0.1.0
 */
export const add: Operator<Complex> = operator((left: Complex, right: Complex) =>
  make(left.re + right.re, left.im + right.im),
);

/**
 * Subtracts the second complex number from the first.
 *
 * @category math
 * @since 0.1.0
 */
export const sub: Operator<Complex> = operator((left: Complex, right: Complex) =>
  make(left.re - right.re, left.im - right.im),
);

/**
 * Multiplies two complex numbers.
 *
 * @category math
 * @since 0.1.0
 */
export const mul: Operator<Complex> = operator((left: Complex, right: Complex) =>
  make(left.re * right.re - left.im * right.im, left.re * right.im + left.im * right.re),
);

/**
 * Division using Smith's algorithm to avoid unnecessary overflow. Division
 * by zero yields non-finite components, as with IEEE floats.
 *
 * @category math
 * @since 0.1.0
 */
export const div: Operator<Complex> = operator((left: Complex, right: Complex) => {
  if (Math.abs(right.re) >= Math.abs(right.im)) {
    const result = right.im / right.re;
    const delta = right.re + right.im * result;
    return right.im === 0
      ? make(left.re / right.re, left.im / right.re)
      : make((left.re + left.im * result) / delta, (left.im - left.re * result) / delta);
  }
  const quotient = right.re / right.im;
  const sum = right.re * quotient + right.im;
  return make((left.re * quotient + left.im) / sum, (left.im * quotient - left.re) / sum);
});

/**
 * Multiplies by a real scalar.
 *
 * @category math
 * @since 0.1.0
 */
export const scale: Operator<Complex, number, Complex> = operator(
  (complex: Complex, position: number) => make(complex.re * position, complex.im * position),
);

/**
 * Negates both parts.
 *
 * @category math
 * @since 0.1.0
 */
export const negate = (complex: Complex): Complex => make(-complex.re, -complex.im);

/**
 * Complex conjugate.
 *
 * @category math
 * @since 0.1.0
 */
export const conj = (complex: Complex): Complex => make(complex.re, -complex.im);

/**
 * `1 / a`.
 *
 * @category math
 * @since 0.1.0
 */
export const recip = (complex: Complex): Complex => div(one, complex);

/**
 * The modulus `|a|` (Rust's `norm`).
 *
 * @category math
 * @since 0.1.0
 */
export const abs = (complex: Complex): number => Math.hypot(complex.re, complex.im);

/**
 * `|a|²`, cheaper than {@link abs}.
 *
 * @category math
 * @since 0.1.0
 */
export const normSqr = (complex: Complex): number =>
  complex.re * complex.re + complex.im * complex.im;

/**
 * The argument (phase) in `(-π, π]`.
 *
 * @category math
 * @since 0.1.0
 */
export const arg = (complex: Complex): number => Math.atan2(complex.im, complex.re);

/**
 * `[r, θ]`.
 *
 * @category conversions
 * @since 0.1.0
 */
export const toPolar = (complex: Complex): readonly [number, number] => [
  abs(complex),
  arg(complex),
];

/**
 * The complex exponential, `e^z`.
 *
 * @category math
 * @since 0.1.0
 */
export const exp = (complex: Complex): Complex => fromPolar(Math.exp(complex.re), complex.im);

/**
 * Principal natural logarithm.
 *
 * @category math
 * @since 0.1.0
 */
export const ln = (complex: Complex): Complex => make(Math.log(abs(complex)), arg(complex));

/**
 * Principal square root.
 *
 * @category math
 * @since 0.1.0
 */
export const sqrt = (complex: Complex): Complex => {
  if (complex.im === 0) {
    return complex.re >= 0
      ? make(Math.sqrt(complex.re), complex.im)
      : make(0, Math.sqrt(-complex.re) * (Object.is(complex.im, -0) ? -1 : 1));
  }
  // The stable form: `(m ± re) / 2` only ever adds two
  // non-negative terms, and the other part is recovered by division, so a
  // part that is tiny next to the other one is not lost to cancellation
  // (`sqrt(1 + 1e-10i)` is `1 + 5e-11i`, not `1 + 0i`).
  const root = Math.sqrt((abs(complex) + Math.abs(complex.re)) / 2);
  const other = Math.abs(complex.im) / (2 * root);
  const sign = complex.im < 0 ? -1 : 1;
  return complex.re >= 0 ? make(root, sign * other) : make(other, sign * root);
};

/**
 * Raises to an integer power by repeated squaring.
 *
 * @category math
 * @since 0.1.0
 */
export const powi: Operator<Complex, number, Complex> = operator(
  (complex: Complex, count: number) => {
    if (!Number.isSafeInteger(count)) {
      throw new DomainError({
        operation: "powi",
        type: "Complex",
        reason: `exponent must be a safe integer, got ${count}`,
      });
    }
    return powBySquaring(
      one,
      (left: Complex, right: Complex) => mul(left, right),
      count < 0 ? recip(complex) : complex,
      Math.abs(count),
    );
  },
);

/**
 * Raises to a real power (principal branch).
 *
 * @category math
 * @since 0.1.0
 */
export const powf: Operator<Complex, number, Complex> = operator(
  (complex: Complex, xValue: number) => {
    if (complex.re === 0 && complex.im === 0) return xValue === 0 ? one : zero;
    const [result, theta] = toPolar(complex);
    return fromPolar(result ** xValue, theta * xValue);
  },
);

/**
 * Raises to a complex power (principal branch).
 *
 * @category math
 * @since 0.1.0
 */
export const powc: Operator<Complex> = operator((left: Complex, right: Complex) => {
  if (left.re === 0 && left.im === 0) return right.re === 0 && right.im === 0 ? one : zero;
  return exp(mul(right, ln(left)));
});

/**
 * The complex sine.
 *
 * @category math
 * @since 0.1.0
 */
export const sin = (complex: Complex): Complex =>
  make(Math.sin(complex.re) * Math.cosh(complex.im), Math.cos(complex.re) * Math.sinh(complex.im));

/**
 * The complex cosine.
 *
 * @category math
 * @since 0.1.0
 */
export const cos = (complex: Complex): Complex =>
  make(Math.cos(complex.re) * Math.cosh(complex.im), -Math.sin(complex.re) * Math.sinh(complex.im));

/**
 * The complex tangent.
 *
 * @category math
 * @since 0.1.0
 */
export const tan = (complex: Complex): Complex => div(sin(complex), cos(complex));

/**
 * The complex hyperbolic sine.
 *
 * @category math
 * @since 0.1.0
 */
export const sinh = (complex: Complex): Complex =>
  make(Math.sinh(complex.re) * Math.cos(complex.im), Math.cosh(complex.re) * Math.sin(complex.im));

/**
 * The complex hyperbolic cosine.
 *
 * @category math
 * @since 0.1.0
 */
export const cosh = (complex: Complex): Complex =>
  make(Math.cosh(complex.re) * Math.cos(complex.im), Math.sinh(complex.re) * Math.sin(complex.im));

/**
 * The complex hyperbolic tangent.
 *
 * @category math
 * @since 0.1.0
 */
export const tanh = (complex: Complex): Complex => div(sinh(complex), cosh(complex));

// -----------------------------------------------------------------------------
// predicates & comparison
// -----------------------------------------------------------------------------

/**
 * Whether either part is `NaN`.
 *
 * @category predicates
 * @since 0.1.0
 */
export const isNaN = (complex: Complex): boolean =>
  Number.isNaN(complex.re) || Number.isNaN(complex.im);

/**
 * Whether both parts are finite.
 *
 * @category predicates
 * @since 0.1.0
 */
export const isFinite = (complex: Complex): boolean =>
  Number.isFinite(complex.re) && Number.isFinite(complex.im);

/**
 * Whether the imaginary part is zero.
 *
 * @category predicates
 * @since 0.1.0
 */
export const isReal = (complex: Complex): boolean => complex.im === 0;

/**
 * Exact equality of both parts (`+0` equals `-0`; `NaN` never equals anything).
 *
 * @category comparison
 * @since 0.1.0
 */
export const Equivalence: Eqv.Equivalence<Complex> = (left, right) =>
  left.re === right.re && left.im === right.im;

/**
 * Equality up to an absolute tolerance on the distance `|a - b|`.
 *
 * @category comparison
 * @since 0.1.0
 */
export const approxEquals =
  (epsilon = 1e-12): Eqv.Equivalence<Complex> =>
  (left, right) =>
    abs(sub(left, right)) <= epsilon;

/**
 * `"re+imi"`.
 *
 * @category conversions
 * @since 0.1.0
 */
export const toString = (complex: Complex): string => complex.toString();

// -----------------------------------------------------------------------------
// schemas & instances
// -----------------------------------------------------------------------------

/**
 * Schema for `Complex` values (no encoding).
 *
 * @category schemas
 * @since 0.1.0
 */
export const schema: Schema.Codec<Complex> = Schema.declare(isComplex, { identifier: "Complex" });

/**
 * The type {@link schema} decodes to.
 *
 * @category schemas
 * @since 0.1.0
 */
export type schema = typeof schema.Type;

/**
 * Schema encoding a complex number as `{ re, im }`.
 *
 * @category schemas
 * @since 0.1.0
 */
export const schemaFromStruct: Schema.Codec<Complex, { readonly re: number; readonly im: number }> =
  Schema.Struct({
    re: Schema.Number,
    im: Schema.Number,
  }).pipe(
    Schema.decodeTo(schema, {
      decode: SchemaGetter.transform((state: { readonly re: number; readonly im: number }) =>
        make(state.re, state.im),
      ),
      encode: SchemaGetter.transform((complex: Complex) => ({ re: complex.re, im: complex.im })),
    }),
  );

/**
 * The type {@link schemaFromStruct} decodes to.
 *
 * @category schemas
 * @since 0.1.0
 */
export type schemaFromStruct = typeof schemaFromStruct.Type;

/**
 * Type class instance for complex numbers.
 *
 * @category instances
 * @since 0.1.0
 */
export const Field: Fractional<Complex> = {
  zero,
  one,
  isZero: (complex) => complex.re === 0 && complex.im === 0,
  isOne: (complex) => complex.re === 1 && complex.im === 0,
  Equivalence,
  add,
  sub,
  mul,
  div,
  recip,
};
