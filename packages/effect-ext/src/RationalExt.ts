/**
 * What Effect's `Rational` lacks: rounding to integers, best approximations
 * with a bounded denominator, decimal parsing and formatting, the mediant,
 * and a `Num` `Field` instance for generic numeric code. Every function takes
 * and returns Effect's own `Rational` values.
 *
 * @example
 * ```ts
 * import { Option, Rational } from "effect"
 * import { RationalExt } from "@thomasfosterau/effect-ext"
 *
 * RationalExt.approximate(Math.PI, 1000n).pipe(Option.map(Rational.format)) // Option.some("355/113")
 * RationalExt.toFixed(Rational.makeUnsafe(2n, 3n), 4) // "0.6667"
 * ```
 *
 * @since 0.5.0
 */
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import * as String from "effect/String";
import { DivisionByZeroError, DomainError } from "./ArithmeticError.ts";
import * as big from "./internal/numeric/bigint.ts";
import { type Fractional, type Operator, type OrderedNum, operator, type Signed } from "./Num.ts";

const ZERO = /* @__PURE__ */ Rational.fromBigInt(0n);
const ONE = /* @__PURE__ */ Rational.fromBigInt(1n);

const floorDiv = (count: bigint, delta: bigint): bigint => {
  const quotient = count / delta;
  return count % delta !== 0n && count < 0n !== delta < 0n ? quotient - 1n : quotient;
};

const ratio = (count: bigint, delta: bigint): Rational.Rational =>
  Rational.makeUnsafe(count, delta);

/**
 * The largest integer at most `self`.
 *
 * @example
 * ```ts
 * import { Rational } from "effect"
 * import { RationalExt } from "@thomasfosterau/effect-ext"
 *
 * RationalExt.floor(Rational.makeUnsafe(-7n, 2n)) // -4n
 * ```
 *
 * @category rounding
 * @since 0.5.0
 */
export const floor = (self: Rational.Rational): bigint =>
  floorDiv(self.numerator, self.denominator);

/**
 * The smallest integer at least `self`.
 *
 * @example
 * ```ts
 * import { Rational } from "effect"
 * import { RationalExt } from "@thomasfosterau/effect-ext"
 *
 * RationalExt.ceil(Rational.makeUnsafe(-7n, 2n)) // -3n
 * ```
 *
 * @category rounding
 * @since 0.5.0
 */
export const ceil = (self: Rational.Rational): bigint =>
  -floorDiv(-self.numerator, self.denominator);

/**
 * `self` rounded toward zero.
 *
 * @example
 * ```ts
 * import { Rational } from "effect"
 * import { RationalExt } from "@thomasfosterau/effect-ext"
 *
 * RationalExt.trunc(Rational.makeUnsafe(-7n, 2n)) // -3n
 * ```
 *
 * @category rounding
 * @since 0.5.0
 */
export const trunc = (self: Rational.Rational): bigint => self.numerator / self.denominator;

/**
 * `self` rounded to the nearest integer, halves away from zero.
 *
 * @example
 * ```ts
 * import { Rational } from "effect"
 * import { RationalExt } from "@thomasfosterau/effect-ext"
 *
 * RationalExt.round(Rational.makeUnsafe(-5n, 2n)) // -3n
 * ```
 *
 * @category rounding
 * @since 0.5.0
 */
export const round = (self: Rational.Rational): bigint => {
  const quotient = (2n * big.abs(self.numerator) + self.denominator) / (2n * self.denominator);
  return self.numerator < 0n ? -quotient : quotient;
};

/**
 * The fractional part, `self - trunc(self)`, with `self`'s sign.
 *
 * @example
 * ```ts
 * import { Rational } from "effect"
 * import { RationalExt } from "@thomasfosterau/effect-ext"
 *
 * Rational.format(RationalExt.fract(Rational.makeUnsafe(-7n, 2n))) // "-1/2"
 * ```
 *
 * @category rounding
 * @since 0.5.0
 */
export const fract = (self: Rational.Rational): Rational.Rational =>
  ratio(self.numerator % self.denominator, self.denominator);

/**
 * `1 / self`, or `None` for zero.
 *
 * @example
 * ```ts
 * import { Option, Rational } from "effect"
 * import { RationalExt } from "@thomasfosterau/effect-ext"
 *
 * RationalExt.recip(Rational.makeUnsafe(-2n, 3n)).pipe(Option.map(Rational.format)) // Option.some("-3/2")
 * ```
 *
 * @category arithmetic
 * @since 0.5.0
 */
export const recip = (self: Rational.Rational): Option.Option<Rational.Rational> =>
  Rational.make(self.denominator, self.numerator);

/**
 * The mediant `(a.n + b.n) / (a.d + b.d)`, which lies between `left` and `right`
 * (the step of a Stern–Brocot search).
 *
 * @example
 * ```ts
 * import { Rational } from "effect"
 * import { RationalExt } from "@thomasfosterau/effect-ext"
 *
 * Rational.format(RationalExt.mediant(Rational.makeUnsafe(1n, 2n), Rational.makeUnsafe(2n, 3n))) // "3/5"
 * ```
 *
 * @category arithmetic
 * @since 0.5.0
 */
export const mediant: Operator<Rational.Rational> = operator(
  (left: Rational.Rational, right: Rational.Rational) =>
    ratio(left.numerator + right.numerator, left.denominator + right.denominator),
);

/**
 * The closest rational to `self` whose denominator is at most
 * `maxDenominator` (Python's `Fraction.limit_denominator`). Throws a
 * `DomainError` when `maxDenominator` is below 1.
 *
 * @example
 * ```ts
 * import { Rational } from "effect"
 * import { RationalExt } from "@thomasfosterau/effect-ext"
 *
 * Rational.format(RationalExt.limitDenominator(Rational.makeUnsafe(1n, 3n), 2n)) // "1/2"
 * ```
 *
 * @category approximation
 * @since 0.5.0
 */
export const limitDenominator: Operator<Rational.Rational, bigint, Rational.Rational> = operator(
  (self: Rational.Rational, maxDenominator: bigint) => {
    if (maxDenominator < 1n) {
      throw new DomainError({
        operation: "limitDenominator",
        type: "Rational",
        reason: "maxDenominator must be at least 1",
      });
    }
    if (self.denominator <= maxDenominator) return self;
    const [p0, q0, p1, q1] = big.convergents(
      self.numerator,
      self.denominator,
      maxDenominator,
      floorDiv,
    );
    const quotient = (maxDenominator - q0) / q1;
    const bound1 = ratio(p0 + quotient * p1, q0 + quotient * q1);
    const bound2 = ratio(p1, q1);
    const distance = (rational: Rational.Rational) =>
      Rational.abs(Rational.subtract(rational, self));
    return Rational.Order(distance(bound2), distance(bound1)) <= 0 ? bound2 : bound1;
  },
);

/**
 * The closest rational to the finite number `xValue` with a denominator of at most
 * `maxDenominator` (default one million); `None` for `NaN` and the infinities.
 *
 * @example
 * ```ts
 * import { Option, Rational } from "effect"
 * import { RationalExt } from "@thomasfosterau/effect-ext"
 *
 * RationalExt.approximate(0.333333, 100n).pipe(Option.map(Rational.format)) // Option.some("1/3")
 * ```
 *
 * @category approximation
 * @since 0.5.0
 */
export const approximate = (
  xValue: number,
  maxDenominator: bigint = 1_000_000n,
): Option.Option<Rational.Rational> =>
  Option.map(Rational.fromNumber(xValue), (rational) => limitDenominator(rational, maxDenominator));

/** The largest exponent, either way, that {@link parse} reads: past IEEE 754 decimal128's 6144. */
const MAX_EXPONENT = 10_000;

const DECIMAL = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/u;

/**
 * Parses a fraction (`"-3/4"`) or a decimal with an optional exponent
 * (`"1.5e-3"`) exactly, ignoring surrounding whitespace. Effect's
 * `Rational.fromString` reads only the fraction form. An exponent beyond
 * ±10,000 is refused, since the exact value would have that many digits.
 *
 * @example
 * ```ts
 * import { Option, Rational } from "effect"
 * import { RationalExt } from "@thomasfosterau/effect-ext"
 *
 * RationalExt.parse("-12e-3").pipe(Option.map(Rational.format)) // Option.some("-3/250")
 * ```
 *
 * @category constructors
 * @since 0.5.0
 */
export const parse = (input: string): Option.Option<Rational.Rational> => {
  const trimText = input.trim();
  const slash = trimText.indexOf("/");
  if (slash >= 0) {
    return Option.flatMap(
      Option.all([
        big.parse(trimText.slice(0, slash).trim(), 10),
        big.parse(trimText.slice(slash + 1).trim(), 10),
      ]),
      ([count, delta]) => Rational.make(count, delta),
    );
  }
  const match = DECIMAL.exec(trimText);
  if (match === null) return Option.none();
  const [, sign, intPart = "", fracPart = "", expPart] = match;
  if (String.isEmpty(intPart) && String.isEmpty(fracPart)) return Option.none();
  const digits = BigInt(`${intPart}${fracPart}` || "0") * (sign === "-" ? -1n : 1n);
  const exponent = expPart === undefined ? 0 : Number(expPart);
  if (Math.abs(exponent) > MAX_EXPONENT) return Option.none();
  const exp = exponent - fracPart.length;
  return Option.some(
    exp >= 0
      ? Rational.fromBigInt(digits * 10n ** BigInt(exp))
      : ratio(digits, 10n ** BigInt(-exp)),
  );
};

/**
 * `self` as a decimal string with exactly `digits` fractional digits, the
 * last rounded half away from zero. Throws a `DomainError` for a negative or
 * fractional `digits`.
 *
 * @example
 * ```ts
 * import { Rational } from "effect"
 * import { RationalExt } from "@thomasfosterau/effect-ext"
 *
 * RationalExt.toFixed(Rational.makeUnsafe(-1n, 8n), 2) // "-0.13"
 * ```
 *
 * @category conversions
 * @since 0.5.0
 */
export const toFixed: Operator<Rational.Rational, number, string> = operator(
  (self: Rational.Rational, digits: number) => {
    if (!Number.isSafeInteger(digits) || digits < 0) {
      throw new DomainError({
        operation: "toFixed",
        type: "Rational",
        reason: "digits must be >= 0",
      });
    }
    const scaled = round(ratio(self.numerator * 10n ** BigInt(digits), self.denominator));
    const padStartText = big
      .abs(scaled)
      .toString()
      .padStart(digits + 1, "0");
    const out =
      digits === 0
        ? padStartText
        : `${padStartText.slice(0, -digits)}.${padStartText.slice(-digits)}`;
    return scaled < 0n ? `-${out}` : out;
  },
);

const divideTotal = (left: Rational.Rational, right: Rational.Rational): Rational.Rational =>
  Option.getOrThrowWith(
    Rational.divide(left, right),
    () => new DivisionByZeroError({ operation: "divide", type: "Rational" }),
  );

/**
 * The `Num` field instance over Effect's `Rational`, for generic numeric code
 * (`Num.sum`, `Range.rangeInclusive`). `div` and `recip` throw a
 * `DivisionByZeroError` for a zero divisor, as every total instance does.
 *
 * @example
 * ```ts
 * import { Rational } from "effect"
 * import { Num, RationalExt } from "@thomasfosterau/effect-ext"
 *
 * const total = Num.sum(RationalExt.Field)([Rational.makeUnsafe(1n, 2n), Rational.makeUnsafe(1n, 3n)])
 * Rational.format(total) // "5/6"
 * ```
 *
 * @category instances
 * @since 0.5.0
 */
export const Field: OrderedNum<Rational.Rational> &
  Signed<Rational.Rational> &
  Fractional<Rational.Rational> = {
  zero: ZERO,
  one: ONE,
  isZero: Rational.isZero,
  isOne: (self) => self.numerator === 1n && self.denominator === 1n,
  Equivalence: Rational.Equivalence,
  Order: Rational.Order,
  add: operator((left: Rational.Rational, right: Rational.Rational) => Rational.sum(left, right)),
  sub: operator((left: Rational.Rational, right: Rational.Rational) =>
    Rational.subtract(left, right),
  ),
  mul: operator((left: Rational.Rational, right: Rational.Rational) =>
    Rational.multiply(left, right),
  ),
  div: operator(divideTotal),
  recip: (self) => divideTotal(ONE, self),
  negate: Rational.negate,
  abs: Rational.abs,
  signum: (self) => Rational.fromBigInt(BigInt(Rational.sign(self))),
};
