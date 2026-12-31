import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as String from "effect/String";
import { powBySquaring } from "./iterate.ts";

/** @internal */
export const abs = (count: bigint): bigint => (count < 0n ? -count : count);

/** Number of bits needed to represent `n >= 0` (0 for 0). @internal */
export const bitLength = (count: bigint): number => (count === 0n ? 0 : count.toString(2).length);

/** Floor of the square root of `n >= 0`. @internal */
export const isqrt = (count: bigint): bigint => {
  if (count < 2n) return count;
  if (count < 9007199254740992n) {
    let bigIntValue = BigInt(Math.floor(Math.sqrt(Number(count))));
    while (bigIntValue * bigIntValue > count) bigIntValue--;
    while ((bigIntValue + 1n) * (bigIntValue + 1n) <= count) bigIntValue++;
    return bigIntValue;
  }
  // Newton's method starting from a power of two above the root.
  let shifted = 1n << BigInt(Math.ceil(bitLength(count) / 2));
  for (;;) {
    const yValue = (shifted + count / shifted) >> 1n;
    if (yValue >= shifted) return shifted;
    shifted = yValue;
  }
};

/** Floor of the `position`-th root of `n >= 0`, `k >= 1`. @internal */
export const iroot = (count: bigint, position: number): bigint => {
  if (position === 1 || count < 2n) return count;
  if (position === 2) return isqrt(count);
  const bigIntValue = BigInt(position);
  let shifted = 1n << BigInt(Math.ceil(bitLength(count) / position));
  for (;;) {
    const quotient =
      ((bigIntValue - 1n) * shifted + count / shifted ** (bigIntValue - 1n)) / bigIntValue;
    if (quotient >= shifted) return shifted;
    shifted = quotient;
  }
};

/** Floor of `log_base(n)` for `n >= 1`, `base >= 2`. @internal */
export const ilog = (total: bigint, base: bigint): number => {
  if (base === 2n) return bitLength(total) - 1;
  if (base === 10n) return total.toString().length - 1;
  let count = 0;
  let xValue = total;
  while (xValue >= base) {
    xValue /= base;
    count++;
  }
  return count;
};

/**
 * Exponentiation by squaring that gives up as soon as the magnitude of the
 * result exceeds `limit`. `None` on overflow. @internal
 */
export const powBounded = (base: bigint, exp: number, limit: bigint): Option.Option<bigint> => {
  let result = 1n;
  let currentBase = base;
  let currentExp = exp;
  for (;;) {
    if (currentExp % 2 === 1) {
      result *= currentBase;
      if (abs(result) > limit) return Option.none();
    }
    currentExp = Math.floor(currentExp / 2);
    if (currentExp === 0) return Option.some(result);
    currentBase *= currentBase;
    if (currentBase > limit) return Option.none();
  }
};

/** `base ** exp mod 2^bits`, as an unsigned value. @internal */
export const powMod2 = (base: bigint, exp: number, bits: number): bigint =>
  BigInt.asUintN(
    bits,
    powBySquaring(
      1n,
      (left: bigint, right: bigint) => BigInt.asUintN(bits, left * right),
      BigInt.asUintN(bits, base),
      exp,
    ),
  );

/**
 * Exact conversion of a `number | bigint` to a `bigint`; `None` if the
 * number is not an integer. @internal
 */
export const toBigIntExact = (value: number | bigint): Option.Option<bigint> =>
  Predicate.isBigInt(value)
    ? Option.some(value)
    : Number.isInteger(value)
      ? Option.some(BigInt(value))
      : Option.none();

/** Digit value of a character code in bases up to 36 (`Infinity` if none). */
const digitValue = (code: number): number =>
  code >= 48 && code <= 57
    ? code - 48
    : code >= 97 && code <= 122
      ? code - 87
      : code >= 65 && code <= 90
        ? code - 55
        : Number.POSITIVE_INFINITY;

/** Parses an integer literal with optional sign in the given radix. @internal */
export const parse = (input: string, radix: number): Option.Option<bigint> => {
  if (!Number.isInteger(radix) || radix < 2 || radix > 36) return Option.none();
  const negative = input.startsWith("-");
  const currentInput = negative || input.startsWith("+") ? input.slice(1) : input;
  if (String.isEmpty(currentInput)) return Option.none();
  const bigIntValue = BigInt(radix);
  let acc = 0n;
  for (let index = 0; index < currentInput.length; index++) {
    const digitValueValue = digitValue(currentInput.charCodeAt(index));
    if (digitValueValue >= radix) return Option.none();
    acc = acc * bigIntValue + BigInt(digitValueValue);
  }
  return Option.some(negative ? -acc : acc);
};

/** @internal */
export const isNonNegativeInteger = (count: number): boolean =>
  Number.isSafeInteger(count) && count >= 0;

/** Number of trailing zero bits of `u > 0`. @internal */
export const trailingZeros = (unit: bigint): number => {
  let xValue = unit;
  let count = 0;
  while ((xValue & 1n) === 0n) {
    xValue >>= 1n;
    count++;
  }
  return count;
};

/** `n!` for `n >= 0`. @internal */
export const factorial = (count: bigint): bigint => {
  let acc = 1n;
  for (let index = 2n; index <= count; index++) acc *= index;
  return acc;
};

/** "n choose k" for `0 <= k <= n`. @internal */
export const binomial = (count: bigint, position: bigint): bigint => {
  const kk = position > count - position ? count - position : position;
  let acc = 1n;
  for (let index = 1n; index <= kk; index++) acc = (acc * (count - kk + index)) / index;
  return acc;
};

/** `base ** exp mod m` for `exp >= 0`, `m >= 2`; the result is in `[0, m)`. @internal */
export const modPow = (base: bigint, exp: bigint, size: bigint): bigint => {
  let result = 1n;
  let remainder = ((base % size) + size) % size;
  let currentExp = exp;
  while (currentExp > 0n) {
    if (currentExp & 1n) result = (result * remainder) % size;
    currentExp >>= 1n;
    remainder = (remainder * remainder) % size;
  }
  return result;
};

/** Euclid's algorithm on bigints (always non-negative). @internal */
export const gcd = (left: bigint, right: bigint): bigint => {
  let xValue = abs(left);
  let yValue = abs(right);
  while (yValue !== 0n) [xValue, yValue] = [yValue, xValue % yValue];
  return xValue;
};

const SMALL_PRIMES = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n, 41n];

/**
 * Trial division by the small primes: `Some(verdict)` when it settles `n`
 * (`n >= 2`), `None` when Miller–Rabin has to decide.
 */
const smallPrimeVerdict = (count: bigint): Option.Option<boolean> =>
  Option.match(
    Array.findFirst(
      SMALL_PRIMES,
      (smallprime) => count === smallprime || count % smallprime === 0n,
    ),
    {
      onNone: () => Option.none(),
      onSome: (point) => Option.some(count === point),
    },
  );

/** `n - 1 = d * 2^s` with `d` odd, for odd `n >= 3`. */
const oddPart = (count: bigint): readonly [d: bigint, s: number] => {
  let difference = count - 1n;
  let scale = 0;
  while ((difference & 1n) === 0n) {
    difference >>= 1n;
    scale++;
  }
  return [difference, scale];
};

/** Whether `n` passes the Miller–Rabin round for witness `a` (`n - 1 = d * 2^s`). */
const passesWitness = (count: bigint, delta: bigint, scale: number, first: bigint): boolean => {
  let xValue = modPow(first, delta, count);
  if (xValue === 1n || xValue === count - 1n) return true;
  for (let index = 1; index < scale; index++) {
    xValue = (xValue * xValue) % count;
    if (xValue === count - 1n) return true;
  }
  return false;
};

/** Miller–Rabin over the first 13 primes as witnesses. @internal */
export const isPrime = (count: bigint): boolean => {
  if (count < 2n) return false;
  return Option.getOrElse(smallPrimeVerdict(count), () => {
    const [delta, scale] = oddPart(count);
    return Array.every(SMALL_PRIMES, (smallprime) =>
      passesWitness(count, delta, scale, smallprime),
    );
  });
};

/**
 * The last two continued-fraction convergents `p0/q0`, `p1/q1` of `n/d`
 * (`d > 0`) whose denominators stay at most `maxDenominator`, as used by
 * `RationalExt.limitDenominator`. `floorDiv` is floor division. @internal
 */
export const convergents = (
  n0: bigint,
  d0: bigint,
  maxDenominator: bigint,
  floorDiv: (a: bigint, b: bigint) => bigint,
): readonly [p0: bigint, q0: bigint, p1: bigint, q1: bigint] => {
  let [p0, q0, p1, q1] = [0n, 1n, 1n, 0n];
  let [count, delta] = [n0, d0];
  for (;;) {
    const floorDivValue = floorDiv(count, delta);
    const q2 = q0 + floorDivValue * q1;
    if (q2 > maxDenominator) break;
    [p0, q0, p1, q1] = [p1, q1, p0 + floorDivValue * p1, q2];
    [count, delta] = [delta, count - floorDivValue * delta];
  }
  return [p0, q0, p1, q1];
};
