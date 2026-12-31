/**
 * Fixed-width two's complement integers, modelled on Rust's primitive integer
 * types (`i8` … `u128`).
 *
 * A {@link FixedInt} is a module of operations for a branded integer type. It
 * offers every overflow strategy Rust does:
 *
 * | prefix          | on overflow                             | returns            |
 * | --------------- | --------------------------------------- | ------------------ |
 * | _(none)_        | fails with a typed error                | `Result<A, E>`     |
 * | `checked`       | returns `None`                          | `Option<A>`        |
 * | `wrapping`      | wraps around modulo 2^bits              | `A`                |
 * | `saturating`    | clamps to `MIN` / `MAX`                 | `A`                |
 * | `overflowing`   | wraps and reports whether it overflowed | `[A, boolean]`     |
 *
 * Types of up to 32 bits are represented as `number`, wider types as
 * `bigint`. Use {@link make} / {@link makeBig} to define integers of any other
 * width (for example a 24-bit or 4-bit integer).
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Equivalence from "effect/Equivalence";
import * as Iterable from "effect/Iterable";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  type ArithmeticError,
  DivisionByZeroError,
  DomainError,
  OutOfRangeError,
  OverflowError,
  ParseError,
} from "./ArithmeticError.ts";
import type { CheckedOps } from "./Checked.ts";
import * as big from "./internal/numeric/bigint.ts";
import { brandAs, unsafeBrand } from "./internal/numeric/brand.ts";
import { iterateWhile } from "./internal/numeric/iterate.ts";
import { type Bounded, type One, type Operator, operator, type Zero } from "./Num.ts";
import type { OverflowingOps } from "./Overflowing.ts";
import type { SaturatingOps } from "./Saturating.ts";
import type { WrappingOps } from "./Wrapping.ts";

/**
 * Description of a fixed-width integer type.
 *
 * @category models
 * @since 0.1.0
 */
export interface Spec {
  /** Name of the type, used for the brand, error messages and schemas. */
  readonly name: string;
  /** Width in bits. */
  readonly bits: number;
  /** Whether the type is signed (two's complement) or unsigned. */
  readonly signed: boolean;
}

/**
 * The operations available on a fixed-width integer type `A`, represented at
 * runtime by `R` (`number` or `bigint`).
 *
 * @category models
 * @since 0.1.0
 */
export interface FixedInt<A extends R, R extends number | bigint = number | bigint>
  extends
    Spec,
    Zero<A>,
    One<A>,
    Bounded<A>,
    CheckedOps<A>,
    WrappingOps<A>,
    SaturatingOps<A>,
    OverflowingOps<A> {
  /** The runtime representation, `"number"` or `"bigint"`. */
  readonly repr: R extends bigint ? "bigint" : "number";
  /** The smallest value of the type. */
  readonly MIN: A;
  /** The largest value of the type. */
  readonly MAX: A;
  readonly Order: Order.Order<A>;
  readonly Equivalence: Equivalence.Equivalence<A>;

  // --- schemas ------------------------------------------------------------

  /** Schema validating a `number`/`bigint` as a member of this type. */
  readonly schema: Schema.Codec<A, R>;
  /** Schema decoding this type from its decimal string representation. */
  readonly schemaFromString: Schema.Codec<A, string>;

  // --- construction & conversion -----------------------------------------

  /** Type guard: is `u` a valid value of this type? */
  readonly is: (u: unknown) => u is A;
  /** Converts a value if it is an integer within range (Rust's `TryFrom`). */
  readonly from: (value: number | bigint) => Option.Option<A>;
  /** Like {@link from} but describes the failure. */
  readonly fromResult: (value: number | bigint) => Result.Result<A, OutOfRangeError>;
  /** Like {@link from} but throws an {@link OutOfRangeError} on failure. */
  readonly make: (value: number | bigint) => A;
  /**
   * Truncates toward zero, then wraps modulo 2^bits (Rust's `as` between
   * integers). Non-finite numbers become zero.
   */
  readonly wrappingFrom: (value: number | bigint) => A;
  /**
   * Truncates toward zero, then clamps to `[MIN, MAX]` (Rust's `as` from a
   * float). `NaN` becomes zero.
   */
  readonly saturatingFrom: (value: number | bigint) => A;
  /** Converts to a `number`. Values beyond 2^53 lose precision. */
  readonly toNumber: (self: A) => number;
  readonly toBigInt: (self: A) => bigint;
  readonly toString: (self: A, radix?: number) => string;
  /** Parses an integer literal with optional sign (radix 2 to 36, default 10). */
  readonly parse: (input: string, radix?: number) => Result.Result<A, ParseError | OutOfRangeError>;

  // --- strict arithmetic (Result) -----------------------------------------

  readonly add: Operator<A, A, Result.Result<A, OverflowError>>;
  readonly sub: Operator<A, A, Result.Result<A, OverflowError>>;
  readonly mul: Operator<A, A, Result.Result<A, OverflowError>>;
  /** Division rounding toward zero. */
  readonly div: Operator<A, A, Result.Result<A, OverflowError | DivisionByZeroError>>;
  /** Remainder with the sign of the dividend. */
  readonly rem: Operator<A, A, Result.Result<A, OverflowError | DivisionByZeroError>>;
  /** Euclidean division: the quotient such that the remainder is non-negative. */
  readonly divEuclid: Operator<A, A, Result.Result<A, OverflowError | DivisionByZeroError>>;
  /** Euclidean remainder: always non-negative. */
  readonly remEuclid: Operator<A, A, Result.Result<A, OverflowError | DivisionByZeroError>>;
  readonly neg: (self: A) => Result.Result<A, OverflowError>;
  readonly abs: (self: A) => Result.Result<A, OverflowError>;
  readonly pow: Operator<A, number, Result.Result<A, ArithmeticError>>;
  readonly shl: Operator<A, number, Result.Result<A, ArithmeticError>>;
  readonly shr: Operator<A, number, Result.Result<A, ArithmeticError>>;
  /** Floor of the square root; fails for negative values. */
  readonly isqrt: (self: A) => Result.Result<A, DomainError>;
  /** Floor of the base 2 logarithm; fails for values `<= 0`. */
  readonly ilog2: (self: A) => Result.Result<number, DomainError>;
  /** Floor of the base 10 logarithm; fails for values `<= 0`. */
  readonly ilog10: (self: A) => Result.Result<number, DomainError>;
  /** Floor of the logarithm in the given base; fails for values `<= 0` or a base `< 2`. */
  readonly ilog: Operator<A, A, Result.Result<number, DomainError>>;

  // --- additional checked operations -------------------------------------

  readonly checkedAbs: (self: A) => Option.Option<A>;
  readonly checkedDivEuclid: Operator<A, A, Option.Option<A>>;
  readonly checkedRemEuclid: Operator<A, A, Option.Option<A>>;
  readonly checkedIsqrt: (self: A) => Option.Option<A>;
  readonly checkedIlog2: (self: A) => Option.Option<number>;
  readonly checkedIlog10: (self: A) => Option.Option<number>;
  readonly checkedIlog: Operator<A, A, Option.Option<number>>;
  /** The smallest power of two `>= self`, if representable. */
  readonly checkedNextPowerOfTwo: (self: A) => Option.Option<A>;

  // --- additional wrapping / saturating / overflowing operations ----------

  readonly wrappingAbs: (self: A) => A;
  readonly wrappingDivEuclid: Operator<A>;
  readonly wrappingRemEuclid: Operator<A>;
  readonly saturatingNeg: (self: A) => A;
  readonly saturatingAbs: (self: A) => A;
  readonly overflowingAbs: (self: A) => readonly [A, boolean];

  // --- comparison & misc ---------------------------------------------------

  readonly min: Operator<A>;
  readonly max: Operator<A>;
  readonly clamp: (self: A, minimum: A, maximum: A) => A;
  readonly signum: (self: A) => A;
  readonly isPositive: (self: A) => boolean;
  readonly isNegative: (self: A) => boolean;
  readonly isPowerOfTwo: (self: A) => boolean;
  /** `(self + that) / 2` rounded toward zero, computed without overflow. */
  readonly midpoint: Operator<A>;
  /** `|self - that|` computed without overflow, as a `bigint`. */
  readonly absDiff: Operator<A, A, bigint>;

  // --- bit manipulation ------------------------------------------------------

  readonly bitAnd: Operator<A>;
  readonly bitOr: Operator<A>;
  readonly bitXor: Operator<A>;
  readonly bitNot: (self: A) => A;
  readonly countOnes: (self: A) => number;
  readonly countZeros: (self: A) => number;
  readonly leadingZeros: (self: A) => number;
  readonly trailingZeros: (self: A) => number;
  readonly leadingOnes: (self: A) => number;
  readonly trailingOnes: (self: A) => number;
  readonly rotateLeft: Operator<A, number, A>;
  readonly rotateRight: Operator<A, number, A>;
  readonly reverseBits: (self: A) => A;
  /** Reverses the byte order. Requires a width that is a multiple of 8. */
  readonly swapBytes: (self: A) => A;
  /** Big-endian bytes. Requires a width that is a multiple of 8. */
  readonly toBeBytes: (self: A) => Uint8Array;
  /** Little-endian bytes. Requires a width that is a multiple of 8. */
  readonly toLeBytes: (self: A) => Uint8Array;
  readonly fromBeBytes: (bytes: Uint8Array) => Option.Option<A>;
  readonly fromLeBytes: (bytes: Uint8Array) => Option.Option<A>;

  // --- iteration -----------------------------------------------------------

  /** Values in `[start, end)`. */
  readonly range: (start: A, end: A) => IterableIterator<A>;
  /** Values in `[start, end]`. */
  readonly rangeInclusive: (start: A, end: A) => IterableIterator<A>;
}

// -----------------------------------------------------------------------------
// primitive adapters
// -----------------------------------------------------------------------------

interface Prim<R> {
  readonly zero: R;
  readonly one: R;
  readonly two: R;
  readonly min: R;
  readonly max: R;
  readonly isRepr: (u: unknown) => u is R;
  readonly fromBig: (b: bigint) => R;
  readonly toBig: (r: R) => bigint;
  readonly toNum: (r: R) => number;
  /** Exact. */
  readonly add: (a: R, b: R) => R;
  /** Exact. */
  readonly sub: (a: R, b: R) => R;
  /** Exact when the result is in range; otherwise monotone (enough for range checks). */
  readonly mul: (a: R, b: R) => R;
  /** Truncating division, `b !== 0`. Exact. */
  readonly quot: (a: R, b: R) => R;
  /** Truncating remainder, `b !== 0`. Exact. */
  readonly rem: (a: R, b: R) => R;
  readonly lt: (a: R, b: R) => boolean;
  /** Reduces an exact integer modulo 2^bits into range. */
  readonly wrap: (r: R) => R;
  readonly wrappingMul: (a: R, b: R) => R;
  readonly and: (a: R, b: R) => R;
  readonly or: (a: R, b: R) => R;
  readonly xor: (a: R, b: R) => R;
  readonly not: (a: R) => R;
  /** `0 <= n < bits` */
  readonly shl: (a: R, n: number) => R;
  /** `0 <= n < bits` */
  readonly shr: (a: R, n: number) => R;
}

const numberPrim = (bits: number, signed: boolean): Prim<number> => {
  const shift = 32 - bits;
  const mask = bits === 32 ? -1 : (1 << bits) - 1;
  const wrap: (r: number) => number = signed
    ? bits === 32
      ? (result) => result | 0
      : (result) => (result << shift) >> shift
    : bits === 32
      ? (result) => result >>> 0
      : (result) => result & mask;
  return {
    zero: 0,
    one: 1,
    two: 2,
    min: signed ? -(2 ** (bits - 1)) : 0,
    max: signed ? 2 ** (bits - 1) - 1 : 2 ** bits - 1,
    isRepr: Predicate.isNumber,
    fromBig: Number,
    toBig: BigInt,
    toNum: (result) => result,
    add: (left, right) => left + right,
    sub: (left, right) => left - right,
    mul: (left, right) => left * right + 0,
    quot: (left, right) => Math.trunc(left / right) + 0,
    rem: (left, right) => (left % right) + 0,
    lt: (left, right) => left < right,
    wrap,
    wrappingMul: (left, right) => wrap(Math.imul(left, right)),
    and: (left, right) => wrap(left & right),
    or: (left, right) => wrap(left | right),
    xor: (left, right) => wrap(left ^ right),
    not: (amount) => wrap(~amount),
    shl: (amount, count) => wrap(amount << count),
    shr: signed ? (amount, count) => amount >> count : (amount, count) => amount >>> count,
  };
};

const bigintPrim = (bits: number, signed: boolean): Prim<bigint> => {
  const wrap = signed
    ? (result: bigint) => BigInt.asIntN(bits, result)
    : (result: bigint) => BigInt.asUintN(bits, result);
  return {
    zero: 0n,
    one: 1n,
    two: 2n,
    min: signed ? -(1n << BigInt(bits - 1)) : 0n,
    max: signed ? (1n << BigInt(bits - 1)) - 1n : (1n << BigInt(bits)) - 1n,
    isRepr: Predicate.isBigInt,
    fromBig: (bound) => bound,
    toBig: (result) => result,
    toNum: Number,
    add: (left, right) => left + right,
    sub: (left, right) => left - right,
    mul: (left, right) => left * right,
    quot: (left, right) => left / right,
    rem: (left, right) => left % right,
    lt: (left, right) => left < right,
    wrap,
    wrappingMul: (left, right) => wrap(left * right),
    and: (left, right) => wrap(left & right),
    or: (left, right) => wrap(left | right),
    xor: (left, right) => wrap(left ^ right),
    not: (amount) => wrap(~amount),
    shl: (amount, count) => wrap(amount << BigInt(count)),
    shr: (amount, count) => amount >> BigInt(count),
  };
};

// -----------------------------------------------------------------------------
// constructors
// -----------------------------------------------------------------------------

/**
 * Defines a fixed-width integer type represented as a `number`. The width
 * must be between 1 and 32 bits.
 *
 * @example
 * ```ts
 * import type { Brand } from "effect"
 * import * as FixedInt from "@thomasfosterau/effect-ext/FixedInt"
 *
 * type U4 = number & Brand.Brand<"U4">
 * const U4 = FixedInt.make<U4>({ name: "U4", bits: 4, signed: false })
 *
 * U4.wrappingAdd(U4.make(15), U4.make(1)) // 0
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const make = <A extends number>(spec: Spec): FixedInt<A, number> => {
  if (!Number.isInteger(spec.bits) || spec.bits < 1 || spec.bits > 32) {
    throw new DomainError({
      operation: "FixedInt.make",
      type: spec.name,
      reason: `bits must be an integer in [1, 32], got ${spec.bits}`,
    });
  }
  const prim = numberPrim(spec.bits, spec.signed);
  const schema = brandAs<A, number>(
    Schema.Number.pipe(
      Schema.check(Schema.isInt(), Schema.isBetween({ minimum: prim.min, maximum: prim.max })),
    ),
    spec.name,
  );
  return build<A, number>(
    spec,
    prim,
    "number",
    schema,
    Schema.FiniteFromString.pipe(Schema.decodeTo(schema)),
    Order.Number,
    Equivalence.Number,
  );
};

/**
 * Defines a fixed-width integer type represented as a `bigint`. Any positive
 * width is allowed.
 *
 * @example
 * ```ts
 * import type { Brand } from "effect"
 * import * as FixedInt from "@thomasfosterau/effect-ext/FixedInt"
 *
 * type I256 = bigint & Brand.Brand<"I256">
 * const I256 = FixedInt.makeBig<I256>({ name: "I256", bits: 256, signed: true })
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const makeBig = <A extends bigint>(spec: Spec): FixedInt<A, bigint> => {
  if (!Number.isInteger(spec.bits) || spec.bits < 1) {
    throw new DomainError({
      operation: "FixedInt.makeBig",
      type: spec.name,
      reason: `bits must be a positive integer, got ${spec.bits}`,
    });
  }
  const prim = bigintPrim(spec.bits, spec.signed);
  const schema = brandAs<A, bigint>(
    Schema.BigInt.pipe(
      Schema.check(Schema.isBetweenBigInt({ minimum: prim.min, maximum: prim.max })),
    ),
    spec.name,
  );
  return build<A, bigint>(
    spec,
    prim,
    "bigint",
    schema,
    Schema.BigIntFromString.pipe(Schema.decodeTo(schema)),
    Order.BigInt,
    Equivalence.BigInt,
  );
};

/**
 * Extracts the value type of a {@link FixedInt} module.
 *
 * @category type-level
 * @since 0.1.0
 */
export type ValueOf<T> = T extends FixedInt<infer A, infer _R> ? A : never;

/**
 * Converts a value from one fixed-width integer type to another, returning
 * `None` if it does not fit (Rust's `TryFrom`).
 *
 * @category conversions
 * @since 0.1.0
 */
export const convert =
  <B extends number | bigint>(to: FixedInt<B, any>) =>
  (value: number | bigint): Option.Option<B> =>
    to.from(value);

// -----------------------------------------------------------------------------
// implementation
// -----------------------------------------------------------------------------

/** Truncates toward zero; `None` for `NaN` and the infinities. */
const truncate = (value: number | bigint): Option.Option<bigint> =>
  Predicate.isBigInt(value)
    ? Option.some(value)
    : Number.isFinite(value)
      ? Option.some(BigInt(Math.trunc(value)))
      : Option.none();

const build = <A extends R, R extends number | bigint>(
  spec: Spec,
  prim: Prim<R>,
  repr: FixedInt<A, R>["repr"],
  schema: Schema.Codec<A, R>,
  schemaFromString: Schema.Codec<A, string>,
  ord: Order.Order<R>,
  eqv: Equivalence.Equivalence<R>,
): FixedInt<A, R> => {
  const { name: type, bits, signed } = spec;
  /** Whether `value` is a value of the type, i.e. an integer in `[MIN, MAX]` (callers pass integers). */
  const inRange = (value: R): value is A => !(prim.lt(value, prim.min) || prim.lt(prim.max, value));
  /**
   * Brands a representation value that is in `[MIN, MAX]` by construction:
   * the type's own bounds and constants, the output of `prim.wrap` and of the
   * `Prim` operations that wrap internally (`wrappingMul`, `and`, `or`,
   * `xor`, `not`, `shl`), and exact results that cannot leave the range of
   * their in-range operands (`rem`, Euclidean remainder, `shr`, `midpoint`,
   * `isqrt`, a range-checked `fromBig`).
   */
  const inRangeByConstruction = (value: R): A =>
    // SAFETY: every call site passes a value in `[MIN, MAX]`; see the doc comment.
    unsafeBrand<A, R>(value);
  const MIN = inRangeByConstruction(prim.min);
  const MAX = inRangeByConstruction(prim.max);
  const ZERO = inRangeByConstruction(prim.zero);
  const ONE = inRangeByConstruction(prim.one);
  const NEG_ONE: R = signed ? prim.sub(prim.zero, prim.one) : prim.zero;
  const bigMin = prim.toBig(prim.min);
  const bigMax = prim.toBig(prim.max);
  const limit = 1n << BigInt(bits);
  const byteAligned = bits % 8 === 0;

  const someIfInRange = (value: R): Option.Option<A> =>
    inRange(value) ? Option.some(value) : Option.none();
  const sat = (value: R): A => (inRange(value) ? value : prim.lt(value, prim.min) ? MIN : MAX);
  const wrap = (value: R): A => inRangeByConstruction(prim.wrap(value));
  const isZero = (value: R) => eqv(value, prim.zero);
  const isNeg = (value: R) => prim.lt(value, prim.zero);
  /** The only overflowing case of division and remainder. */
  const isMinByNegOne = (left: R, right: R) => signed && eqv(left, prim.min) && eqv(right, NEG_ONE);

  const overflow = (operation: string) => new OverflowError({ operation, type });
  const divByZero = (operation: string) => new DivisionByZeroError({ operation, type });
  const domain = (operation: string, reason: string) =>
    new DomainError({ operation, type, reason });
  const strict =
    (operation: string) =>
    (value: R): Result.Result<A, OverflowError> =>
      inRange(value) ? Result.succeed(value) : Result.fail(overflow(operation));
  const assertNonZero = (value: R, operation: string) => {
    if (isZero(value)) throw divByZero(operation);
  };
  const assertShift = (count: number, operation: string) => {
    if (!big.isNonNegativeInteger(count))
      throw domain(operation, `shift amount must be a non-negative integer, got ${count}`);
  };
  const assertExp = (exp: number) => {
    if (!big.isNonNegativeInteger(exp))
      throw domain("pow", `exponent must be a non-negative integer, got ${exp}`);
  };
  const assertBytes = (operation: string) => {
    if (!byteAligned)
      throw domain(operation, `requires a width that is a multiple of 8 bits, got ${bits}`);
  };

  // --- conversion -----------------------------------------------------------

  const fromBigChecked = (bound: bigint): Option.Option<A> =>
    bound < bigMin || bound > bigMax
      ? Option.none()
      : Option.some(inRangeByConstruction(prim.fromBig(bound)));

  const outOfRange = (value: number | bigint) =>
    new OutOfRangeError({ type, value, min: prim.min, max: prim.max });
  const from = (value: number | bigint): Option.Option<A> => {
    // Fast path for `number`-represented types: `value + 0` turns `-0` into `0`.
    if (repr === "number" && prim.isRepr(value)) {
      return Number.isInteger(value) ? someIfInRange(prim.add(value, prim.zero)) : Option.none();
    }
    return Option.flatMap(big.toBigIntExact(value), fromBigChecked);
  };
  const fromResult = (value: number | bigint): Result.Result<A, OutOfRangeError> =>
    Option.match(from(value), {
      onNone: () => Result.fail(outOfRange(value)),
      onSome: Result.succeed,
    });
  const wrappingFrom = (value: number | bigint): A => {
    if (repr === "number" && prim.isRepr(value) && Number.isSafeInteger(value)) return wrap(value);
    return Option.match(truncate(value), {
      onNone: () => ZERO,
      onSome: (bound) => fromU(BigInt.asUintN(bits, bound)),
    });
  };
  const saturatingFrom = (value: number | bigint): A => {
    if (value === Number.POSITIVE_INFINITY) return MAX;
    if (value === Number.NEGATIVE_INFINITY) return MIN;
    // Only `NaN` is left without a truncation.
    return Option.match(truncate(value), {
      onNone: () => ZERO,
      onSome: (bound) =>
        bound < bigMin ? MIN : bound > bigMax ? MAX : inRangeByConstruction(prim.fromBig(bound)),
    });
  };

  // --- division family -------------------------------------------------------

  const euclidQuot = (left: R, right: R): R => {
    const quotResult = prim.quot(left, right);
    return isNeg(prim.rem(left, right))
      ? isNeg(right)
        ? prim.add(quotResult, prim.one)
        : prim.sub(quotResult, prim.one)
      : quotResult;
  };
  const euclidRem = (left: R, right: R): R => {
    const remResult = prim.rem(left, right);
    return isNeg(remResult)
      ? isNeg(right)
        ? prim.sub(remResult, right)
        : prim.add(remResult, right)
      : remResult;
  };
  /**
   * The strict form of a remainder `transform`: fails on a zero divisor, and on
   * `MIN % -1` (whose quotient overflows, so Rust reports the remainder as
   * overflowing too).
   */
  const strictRemainder =
    (transform: (a: R, b: R) => R) =>
    (left: A, right: A): Result.Result<A, DivisionByZeroError | OverflowError> =>
      isZero(right)
        ? Result.fail(divByZero("calculate the remainder"))
        : isMinByNegOne(left, right)
          ? Result.fail(overflow("calculate the remainder"))
          : Result.succeed(inRangeByConstruction(transform(left, right)));
  const absR = (value: R): R => (isNeg(value) ? prim.sub(prim.zero, value) : value);

  // --- pow ---------------------------------------------------------------------

  /** `a ** exp` when it fits the type, `None` on overflow. */
  const powChecked = (value: A, exp: number): Option.Option<A> =>
    Option.flatMap(big.powBounded(prim.toBig(value), exp, limit), fromBigChecked);
  const powWrapping = (value: A, exp: number): A =>
    fromU(big.powMod2(prim.toBig(value), exp, bits));

  // --- bits ---------------------------------------------------------------------

  const mask = limit - 1n;
  const toU = (value: A): bigint => BigInt.asUintN(bits, prim.toBig(value));
  /** The value whose unsigned `bits`-bit pattern is `u` (`0 <= u < 2^bits`). */
  const fromU = (unit: bigint): A =>
    inRangeByConstruction(prim.fromBig(signed ? BigInt.asIntN(bits, unit) : unit));
  const countOnes = (value: A): number =>
    Array.reduce(toU(value).toString(2), 0, (total, character) =>
      character === "1" ? total + 1 : total,
    );
  const leadingZeros = (value: A): number => bits - big.bitLength(toU(value));
  const trailingZeros = (value: A): number => {
    const toUValue = toU(value);
    return toUValue === 0n ? bits : big.trailingZeros(toUValue);
  };
  const rotateLeft = (value: A, count: number): A => {
    assertShift(count, "rotate");
    const remainder = count % bits;
    if (remainder === 0) return value;
    const toUValue = toU(value);
    return fromU(((toUValue << BigInt(remainder)) | (toUValue >> BigInt(bits - remainder))) & mask);
  };
  const toLeBytes = (value: A): Uint8Array => {
    assertBytes("toLeBytes");
    const toUValue = toU(value);
    return Uint8Array.from({ length: bits / 8 }, (_, index) =>
      Number((toUValue >> BigInt(8 * index)) & 0xffn),
    );
  };
  /** The value whose little-endian bytes are `bytes` (exactly `bits / 8` of them). */
  const fromLeBytesExact = (bytes: Uint8Array): A =>
    fromU(Array.reduceRight(bytes, 0n, (total, byte) => (total << 8n) | BigInt(byte)));
  const fromLeBytes = (bytes: Uint8Array): Option.Option<A> => {
    assertBytes("fromLeBytes");
    return bytes.length === bits / 8 ? Option.some(fromLeBytesExact(bytes)) : Option.none();
  };

  // --- ilog / isqrt --------------------------------------------------------------

  const ilogImpl = (
    value: A,
    base: bigint,
    operation: string,
  ): Result.Result<number, DomainError> => {
    const bound = prim.toBig(value);
    if (bound <= 0n)
      return Result.fail(domain(operation, `argument must be positive, got ${bound}`));
    if (base < 2n) return Result.fail(domain(operation, `base must be at least 2, got ${base}`));
    return Result.succeed(big.ilog(bound, base));
  };
  const isqrt = (value: A): Result.Result<A, DomainError> => {
    if (isNeg(value))
      return Result.fail(domain("isqrt", `argument must be non-negative, got ${value}`));
    return Result.succeed(inRangeByConstruction(prim.fromBig(big.isqrt(prim.toBig(value)))));
  };

  // --- assembled module -----------------------------------------------------------

  const self: FixedInt<A, R> = {
    name: type,
    bits,
    signed,
    repr,
    MIN,
    MAX,
    minValue: MIN,
    maxValue: MAX,
    zero: ZERO,
    one: ONE,
    isZero,
    isOne: (value) => eqv(value, prim.one),
    Order: ord,
    Equivalence: eqv,
    schema,
    schemaFromString,

    is: (input): input is A => prim.isRepr(input) && Option.isSome(from(input)),
    from,
    fromResult,
    make: (value) =>
      Option.getOrElse(from(value), () => {
        throw outOfRange(value);
      }),
    wrappingFrom,
    saturatingFrom,
    toNumber: prim.toNum,
    toBigInt: prim.toBig,
    toString: (value, radix = 10) => value.toString(radix),
    parse: (input, radix = 10) =>
      Option.match(big.parse(input, radix), {
        onNone: () => Result.fail(new ParseError({ type, input })),
        onSome: (bound) =>
          Option.match(fromBigChecked(bound), {
            onNone: () => Result.fail(outOfRange(bound)),
            onSome: Result.succeed,
          }),
      }),

    // strict
    add: operator((left: A, right: A) => strict("add")(prim.add(left, right))),
    sub: operator((left: A, right: A) => strict("subtract")(prim.sub(left, right))),
    mul: operator((left: A, right: A) => strict("multiply")(prim.mul(left, right))),
    div: operator((left: A, right: A) =>
      isZero(right) ? Result.fail(divByZero("divide")) : strict("divide")(prim.quot(left, right)),
    ),
    rem: operator(strictRemainder(prim.rem)),
    divEuclid: operator((left: A, right: A) =>
      isZero(right) ? Result.fail(divByZero("divide")) : strict("divide")(euclidQuot(left, right)),
    ),
    remEuclid: operator(strictRemainder(euclidRem)),
    neg: (value) => strict("negate")(prim.sub(prim.zero, value)),
    abs: (value) => strict("take the absolute value")(absR(value)),
    pow: operator((value: A, exp: number): Result.Result<A, ArithmeticError> => {
      if (!big.isNonNegativeInteger(exp)) {
        return Result.fail(domain("pow", `exponent must be a non-negative integer, got ${exp}`));
      }
      return Option.match(powChecked(value, exp), {
        onNone: () => Result.fail(overflow("pow")),
        onSome: Result.succeed,
      });
    }),
    shl: operator((value: A, count: number): Result.Result<A, ArithmeticError> =>
      !big.isNonNegativeInteger(count)
        ? Result.fail(
            domain("shift left", `shift amount must be a non-negative integer, got ${count}`),
          )
        : count >= bits
          ? Result.fail(overflow("shift left"))
          : Result.succeed(inRangeByConstruction(prim.shl(value, count))),
    ),
    shr: operator((value: A, count: number): Result.Result<A, ArithmeticError> =>
      !big.isNonNegativeInteger(count)
        ? Result.fail(
            domain("shift right", `shift amount must be a non-negative integer, got ${count}`),
          )
        : count >= bits
          ? Result.fail(overflow("shift right"))
          : Result.succeed(inRangeByConstruction(prim.shr(value, count))),
    ),
    isqrt,
    ilog2: (value) => ilogImpl(value, 2n, "ilog2"),
    ilog10: (value) => ilogImpl(value, 10n, "ilog10"),
    ilog: operator((value: A, base: A) => ilogImpl(value, prim.toBig(base), "ilog")),

    // checked
    checkedAdd: operator((left: A, right: A) => someIfInRange(prim.add(left, right))),
    checkedSub: operator((left: A, right: A) => someIfInRange(prim.sub(left, right))),
    checkedMul: operator((left: A, right: A) => someIfInRange(prim.mul(left, right))),
    checkedDiv: operator((left: A, right: A) =>
      isZero(right) ? Option.none() : someIfInRange(prim.quot(left, right)),
    ),
    checkedRem: operator((left: A, right: A) =>
      isZero(right) || isMinByNegOne(left, right)
        ? Option.none()
        : Option.some(inRangeByConstruction(prim.rem(left, right))),
    ),
    checkedDivEuclid: operator((left: A, right: A) =>
      isZero(right) ? Option.none() : someIfInRange(euclidQuot(left, right)),
    ),
    checkedRemEuclid: operator((left: A, right: A) =>
      isZero(right) || isMinByNegOne(left, right)
        ? Option.none()
        : Option.some(inRangeByConstruction(euclidRem(left, right))),
    ),
    checkedNeg: (value) => someIfInRange(prim.sub(prim.zero, value)),
    checkedAbs: (value) => someIfInRange(absR(value)),
    checkedPow: operator((value: A, exp: number) => {
      assertExp(exp);
      return powChecked(value, exp);
    }),
    checkedShl: operator((value: A, count: number) => {
      assertShift(count, "shift left");
      return count >= bits
        ? Option.none()
        : Option.some(inRangeByConstruction(prim.shl(value, count)));
    }),
    checkedShr: operator((value: A, count: number) => {
      assertShift(count, "shift right");
      return count >= bits
        ? Option.none()
        : Option.some(inRangeByConstruction(prim.shr(value, count)));
    }),
    checkedIsqrt: (value) => Result.getSuccess(isqrt(value)),
    checkedIlog2: (value) => Result.getSuccess(ilogImpl(value, 2n, "ilog2")),
    checkedIlog10: (value) => Result.getSuccess(ilogImpl(value, 10n, "ilog10")),
    checkedIlog: operator((value: A, base: A) =>
      Result.getSuccess(ilogImpl(value, prim.toBig(base), "ilog")),
    ),
    checkedNextPowerOfTwo: (value) => {
      const bound = prim.toBig(value);
      const shifted = bound <= 1n ? 1n : 1n << BigInt(big.bitLength(bound - 1n));
      return fromBigChecked(shifted);
    },

    // wrapping
    wrappingAdd: operator((left: A, right: A) => wrap(prim.add(left, right))),
    wrappingSub: operator((left: A, right: A) => wrap(prim.sub(left, right))),
    wrappingMul: operator((left: A, right: A) =>
      inRangeByConstruction(prim.wrappingMul(left, right)),
    ),
    wrappingDiv: operator((left: A, right: A) => {
      assertNonZero(right, "divide");
      return wrap(prim.quot(left, right));
    }),
    wrappingRem: operator((left: A, right: A) => {
      assertNonZero(right, "calculate the remainder");
      return inRangeByConstruction(prim.rem(left, right));
    }),
    wrappingDivEuclid: operator((left: A, right: A) => {
      assertNonZero(right, "divide");
      return wrap(euclidQuot(left, right));
    }),
    wrappingRemEuclid: operator((left: A, right: A) => {
      assertNonZero(right, "calculate the remainder");
      return inRangeByConstruction(euclidRem(left, right));
    }),
    wrappingNeg: (value) => wrap(prim.sub(prim.zero, value)),
    wrappingAbs: (value) => wrap(absR(value)),
    wrappingPow: operator((value: A, exp: number) => {
      assertExp(exp);
      return powWrapping(value, exp);
    }),
    wrappingShl: operator((value: A, count: number) => {
      assertShift(count, "shift left");
      return inRangeByConstruction(prim.shl(value, count % bits));
    }),
    wrappingShr: operator((value: A, count: number) => {
      assertShift(count, "shift right");
      return inRangeByConstruction(prim.shr(value, count % bits));
    }),

    // saturating
    saturatingAdd: operator((left: A, right: A) => sat(prim.add(left, right))),
    saturatingSub: operator((left: A, right: A) => sat(prim.sub(left, right))),
    saturatingMul: operator((left: A, right: A) => sat(prim.mul(left, right))),
    saturatingDiv: operator((left: A, right: A) => {
      assertNonZero(right, "divide");
      return sat(prim.quot(left, right));
    }),
    saturatingNeg: (value) => sat(prim.sub(prim.zero, value)),
    saturatingAbs: (value) => sat(absR(value)),
    saturatingPow: operator((value: A, exp: number) => {
      assertExp(exp);
      return Option.getOrElse(powChecked(value, exp), () =>
        isNeg(value) && exp % 2 === 1 ? MIN : MAX,
      );
    }),

    // overflowing
    overflowingAdd: operator((left: A, right: A) => {
      const addResult = prim.add(left, right);
      return [wrap(addResult), !inRange(addResult)] as const;
    }),
    overflowingSub: operator((left: A, right: A) => {
      const subResult = prim.sub(left, right);
      return [wrap(subResult), !inRange(subResult)] as const;
    }),
    overflowingMul: operator(
      (left: A, right: A) =>
        [
          inRangeByConstruction(prim.wrappingMul(left, right)),
          !inRange(prim.mul(left, right)),
        ] as const,
    ),
    overflowingDiv: operator((left: A, right: A) => {
      assertNonZero(right, "divide");
      const quotResult = prim.quot(left, right);
      return [wrap(quotResult), !inRange(quotResult)] as const;
    }),
    overflowingRem: operator((left: A, right: A) => {
      assertNonZero(right, "calculate the remainder");
      return [inRangeByConstruction(prim.rem(left, right)), isMinByNegOne(left, right)] as const;
    }),
    overflowingNeg: (value) => {
      const subResult = prim.sub(prim.zero, value);
      return [wrap(subResult), !inRange(subResult)] as const;
    },
    overflowingAbs: (value) => {
      const absRResult = absR(value);
      return [wrap(absRResult), !inRange(absRResult)] as const;
    },
    overflowingPow: operator((value: A, exp: number) => {
      assertExp(exp);
      return [powWrapping(value, exp), Option.isNone(powChecked(value, exp))] as const;
    }),
    overflowingShl: operator((value: A, count: number) => {
      assertShift(count, "shift left");
      return [inRangeByConstruction(prim.shl(value, count % bits)), count >= bits] as const;
    }),
    overflowingShr: operator((value: A, count: number) => {
      assertShift(count, "shift right");
      return [inRangeByConstruction(prim.shr(value, count % bits)), count >= bits] as const;
    }),

    // comparison & misc
    min: operator((left: A, right: A) => (prim.lt(right, left) ? right : left)),
    max: operator((left: A, right: A) => (prim.lt(left, right) ? right : left)),
    clamp: (value, minimum, maximum) =>
      prim.lt(value, minimum) ? minimum : prim.lt(maximum, value) ? maximum : value,
    signum: (value) => (isNeg(value) ? inRangeByConstruction(NEG_ONE) : isZero(value) ? ZERO : ONE),
    isPositive: (value) => prim.lt(prim.zero, value),
    isNegative: isNeg,
    isPowerOfTwo: (value) =>
      !isNeg(value) && !isZero(value) && isZero(prim.and(value, prim.sub(value, prim.one))),
    midpoint: operator((left: A, right: A) =>
      inRangeByConstruction(prim.quot(prim.add(left, right), prim.two)),
    ),
    absDiff: operator((left: A, right: A) => big.abs(prim.toBig(left) - prim.toBig(right))),

    // bits
    bitAnd: operator((left: A, right: A) => inRangeByConstruction(prim.and(left, right))),
    bitOr: operator((left: A, right: A) => inRangeByConstruction(prim.or(left, right))),
    bitXor: operator((left: A, right: A) => inRangeByConstruction(prim.xor(left, right))),
    bitNot: (value) => inRangeByConstruction(prim.not(value)),
    countOnes,
    countZeros: (value) => bits - countOnes(value),
    leadingZeros,
    trailingZeros,
    leadingOnes: (value) => leadingZeros(inRangeByConstruction(prim.not(value))),
    trailingOnes: (value) => trailingZeros(inRangeByConstruction(prim.not(value))),
    rotateLeft: operator(rotateLeft),
    rotateRight: operator((value: A, count: number) => {
      assertShift(count, "rotate");
      return rotateLeft(value, bits - (count % bits));
    }),
    reverseBits: (value) =>
      fromU(
        BigInt(`0b${toU(value).toString(2).padStart(bits, "0").split("").toReversed().join("")}`),
      ),
    swapBytes: (value) => {
      assertBytes("swapBytes");
      return fromLeBytesExact(toLeBytes(value).toReversed());
    },
    toBeBytes: (value) => toLeBytes(value).toReversed(),
    toLeBytes,
    fromBeBytes: (bytes) => {
      assertBytes("fromBeBytes");
      return fromLeBytes(Uint8Array.from(bytes).toReversed());
    },
    fromLeBytes,

    // iteration
    // Every yielded `i` lies between `start` and `end`, both values of the type.
    range: function* (start, end) {
      yield* Iterable.map(
        iterateWhile<R>(
          start,
          (value) => prim.lt(value, end),
          (value) => prim.add(value, prim.one),
        ),
        (noInfer) => inRangeByConstruction(noInfer),
      );
    },
    rangeInclusive: function* (start, end) {
      yield* Iterable.map(
        iterateWhile<R>(
          start,
          (value) => !prim.lt(end, value),
          (value) => prim.add(value, prim.one),
        ),
        (noInfer) => inRangeByConstruction(noInfer),
      );
    },
  };
  return self;
};
