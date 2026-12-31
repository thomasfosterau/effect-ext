/**
 * Integer algorithms in the spirit of Rust's `num-integer` crate.
 *
 * The first group of functions is generic over any {@link Integral}
 * instance (native `bigint`, or the `Wrapping` / `Saturating` fixed-width
 * instances). The second group works on arbitrary precision `bigint`s.
 *
 * @example
 * ```ts
 * import * as Integer from "@thomasfosterau/effect-ext/Integer"
 * import * as Num from "@thomasfosterau/effect-ext/Num"
 *
 * Integer.gcd(Num.bigint)(12n, 18n)      // 6n
 * Integer.divFloor(Num.bigint)(-7n, 2n)  // -4n
 * Integer.binomial(50n, 25n)             // 126410606437752n
 * ```
 *
 * @since 0.1.0
 */
import * as Option from "effect/Option";
import { DivisionByZeroError, DomainError } from "./ArithmeticError.ts";
import * as big from "./internal/numeric/bigint.ts";
import { euclid, extendedEuclid } from "./internal/numeric/iterate.ts";
import { bigint as bigintIntegral, type Integral } from "./Num.ts";

// -----------------------------------------------------------------------------
// generic
// -----------------------------------------------------------------------------

const sign = <A>(integral: Integral<A>, value: A): number => integral.Order(value, integral.zero);
const absWith = <A>(integral: Integral<A>, value: A): A =>
  sign(integral, value) < 0 ? integral.sub(integral.zero, value) : value;

/**
 * Greatest common divisor (always non-negative).
 *
 * @category generic
 * @since 0.1.0
 */
export const gcd =
  <A>(integral: Integral<A>) =>
  (left: A, right: A): A =>
    euclid(integral, absWith(integral, left), absWith(integral, right));

/**
 * Least common multiple (always non-negative; zero if either argument is zero).
 *
 * @category generic
 * @since 0.1.0
 */
export const lcm =
  <A>(integral: Integral<A>) =>
  (left: A, right: A): A => {
    if (integral.isZero(left) || integral.isZero(right)) return integral.zero;
    return absWith(integral, integral.mul(integral.div(left, gcd(integral)(left, right)), right));
  };

/**
 * Extended Euclidean algorithm: returns `gcd` together with Bézout
 * coefficients `x` and `y` such that `a * x + b * y = gcd`.
 *
 * @category generic
 * @since 0.1.0
 */
export const extendedGcd =
  <A>(integral: Integral<A>) =>
  (left: A, right: A): { readonly gcd: A; readonly x: A; readonly y: A } => {
    const [result, state, target] = extendedEuclid(integral, left, right);
    return sign(integral, result) < 0
      ? {
          gcd: integral.sub(integral.zero, result),
          x: integral.sub(integral.zero, state),
          y: integral.sub(integral.zero, target),
        }
      : { gcd: result, x: state, y: target };
  };

/**
 * Truncated division and remainder at once.
 *
 * @category generic
 * @since 0.1.0
 */
export const divRem =
  <A>(integral: Integral<A>) =>
  (left: A, right: A): readonly [A, A] => [integral.div(left, right), integral.rem(left, right)];

/**
 * Floored division and modulo at once: the remainder has the sign of the
 * divisor.
 *
 * @category generic
 * @since 0.1.0
 */
export const divModFloor =
  <A>(integral: Integral<A>) =>
  (left: A, right: A): readonly [A, A] => {
    const divResult = integral.div(left, right);
    const remResult = integral.rem(left, right);
    if (!integral.isZero(remResult) && sign(integral, remResult) !== sign(integral, right))
      return [integral.sub(divResult, integral.one), integral.add(remResult, right)];
    return [divResult, remResult];
  };

/**
 * Division rounding toward negative infinity.
 *
 * @category generic
 * @since 0.1.0
 */
export const divFloor =
  <A>(integral: Integral<A>) =>
  (left: A, right: A): A =>
    divModFloor(integral)(left, right)[0];

/**
 * Modulo with the sign of the divisor (Python's `%`).
 *
 * @category generic
 * @since 0.1.0
 */
export const modFloor =
  <A>(integral: Integral<A>) =>
  (left: A, right: A): A =>
    divModFloor(integral)(left, right)[1];

/**
 * Division rounding toward positive infinity.
 *
 * @category generic
 * @since 0.1.0
 */
export const divCeil =
  <A>(integral: Integral<A>) =>
  (left: A, right: A): A => {
    const divResult = integral.div(left, right);
    const remResult = integral.rem(left, right);
    return !integral.isZero(remResult) && sign(integral, remResult) === sign(integral, right)
      ? integral.add(divResult, integral.one)
      : divResult;
  };

/**
 * @category generic
 * @since 0.1.0
 */
export const isMultipleOf =
  <A>(integral: Integral<A>) =>
  (left: A, right: A): boolean =>
    integral.isZero(right) ? integral.isZero(left) : integral.isZero(integral.rem(left, right));

/**
 * @category generic
 * @since 0.1.0
 */
export const isEven =
  <A>(integral: Integral<A>) =>
  (value: A): boolean =>
    integral.isZero(integral.rem(value, integral.add(integral.one, integral.one)));

/**
 * @category generic
 * @since 0.1.0
 */
export const isOdd =
  <A>(integral: Integral<A>) =>
  (value: A): boolean =>
    !isEven(integral)(value);

/**
 * The smallest multiple of `right` that is `>= a` (for positive `right`).
 *
 * @category generic
 * @since 0.1.0
 */
export const nextMultipleOf =
  <A>(integral: Integral<A>) =>
  (left: A, right: A): A => {
    const modFloorResult = modFloor(integral)(left, right);
    return integral.isZero(modFloorResult)
      ? left
      : integral.add(left, integral.sub(right, modFloorResult));
  };

/**
 * The largest multiple of `right` that is `<= a` (for positive `right`).
 *
 * @category generic
 * @since 0.1.0
 */
export const prevMultipleOf =
  <A>(integral: Integral<A>) =>
  (left: A, right: A): A =>
    integral.sub(left, modFloor(integral)(left, right));

// -----------------------------------------------------------------------------
// bigint
// -----------------------------------------------------------------------------

/**
 * Floor of the square root; `None` for negative input.
 *
 * @category bigint
 * @since 0.1.0
 */
export const sqrt = (count: bigint): Option.Option<bigint> =>
  count < 0n ? Option.none() : Option.some(big.isqrt(count));

/**
 * Integer cube root, rounding toward zero.
 *
 * @category bigint
 * @since 0.1.0
 */
export const cbrt = (count: bigint): bigint =>
  count < 0n ? -big.iroot(-count, 3) : big.iroot(count, 3);

/**
 * Integer `position`-th root rounding toward zero. `None` for an even root of a
 * negative number or a non-positive `position`.
 *
 * @category bigint
 * @since 0.1.0
 */
export const nthRoot = (count: bigint, position: number): Option.Option<bigint> => {
  if (!Number.isSafeInteger(position) || position < 1) return Option.none();
  if (count < 0n)
    return position % 2 === 0 ? Option.none() : Option.some(-big.iroot(-count, position));
  return Option.some(big.iroot(count, position));
};

/**
 * `n!`. `None` for negative `count`.
 *
 * @category bigint
 * @since 0.1.0
 */
export const factorial = (count: bigint): Option.Option<bigint> => {
  if (count < 0n) return Option.none();
  return Option.some(big.factorial(count));
};

/**
 * The binomial coefficient "n choose k" (zero when `k < 0` or `k > n`).
 *
 * @category bigint
 * @since 0.1.0
 */
export const binomial = (count: bigint, position: bigint): bigint => {
  if (position < 0n || count < 0n || position > count) return 0n;
  return big.binomial(count, position);
};

/**
 * `base ** exp mod modulus` for non-negative `exp`. The result is in
 * `[0, |modulus|)`.
 *
 * @category bigint
 * @since 0.1.0
 */
export const modPow = (base: bigint, exp: bigint, modulus: bigint): bigint => {
  if (modulus === 0n) throw new DivisionByZeroError({ operation: "modPow", type: "bigint" });
  if (exp < 0n) {
    throw new DomainError({
      operation: "modPow",
      type: "bigint",
      reason: "exponent must be non-negative",
    });
  }
  const absValue = big.abs(modulus);
  if (absValue === 1n) return 0n;
  return big.modPow(base, exp, absValue);
};

/**
 * The multiplicative inverse of `amount` modulo `modulus`, if `amount` and `modulus`
 * are coprime.
 *
 * @category bigint
 * @since 0.1.0
 */
export const modInverse = (amount: bigint, modulus: bigint): Option.Option<bigint> => {
  const absValue = big.abs(modulus);
  if (absValue === 0n) return Option.none();
  const { gcd: group, x: xValue } = extendedGcd(bigintIntegral)(
    ((amount % absValue) + absValue) % absValue,
    absValue,
  );
  return group === 1n ? Option.some(((xValue % absValue) + absValue) % absValue) : Option.none();
};

/**
 * Primality test using Miller–Rabin. The answer is deterministic (exact)
 * for every `n < 3.3 * 10^24`; beyond that it is probabilistic with an error
 * probability below `4^-13`.
 *
 * @category bigint
 * @since 0.1.0
 */
export const isPrime = (count: bigint): boolean => big.isPrime(count);
