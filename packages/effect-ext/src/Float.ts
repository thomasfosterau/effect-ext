/**
 * Floating point numbers: the `Float` type class (Rust's `num_traits::Float`),
 * the {@link F64} instance for JavaScript numbers, IEEE 754 total ordering,
 * and the {@link NotNaN} / {@link Finite} refinements (in the spirit of the
 * `ordered-float` crate).
 *
 * @example
 * ```ts
 * import * as Float from "@thomasfosterau/effect-ext/Float"
 * import { Array } from "effect"
 *
 * Array.sort([3, Number.NaN, -0, 0, -1], Float.F64.Order) // [-1, -0, 0, 3, NaN]
 * Float.F64.roundTiesEven(2.5)                            // 2
 * Float.F64.nextUp(1)                                     // 1.0000000000000002
 * ```
 *
 * @since 0.1.0
 */
import * as Brand from "effect/Brand";
import type * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import { brandAs, unbranded, unsafeBrand } from "./internal/numeric/brand.ts";
import {
  type Bounded,
  type Fractional,
  type Operator,
  type OrderedNum,
  operator,
  type Signed,
} from "./Num.ts";

/**
 * Type class for floating point numbers.
 *
 * `Order` is the IEEE 754 `totalOrder` predicate (`-Infinity < … < -0 < +0
 * < … < Infinity < NaN`) and `Equivalence` agrees with it, so both are
 * lawful even in the presence of `NaN`. Use `Num.number` for plain `<`
 * semantics.
 *
 * @category type classes
 * @since 0.1.0
 */
export interface Float<A> extends OrderedNum<A>, Signed<A>, Fractional<A>, Bounded<A> {
  /** The number of significand bits, including the implicit bit. */
  readonly mantissaDigits: number;
  readonly nan: A;
  readonly infinity: A;
  readonly negInfinity: A;
  readonly negZero: A;
  /** The difference between `1` and the next representable value. */
  readonly epsilon: A;
  /** The smallest positive normal value. */
  readonly minPositive: A;
  /** The largest finite value. */
  readonly maxFinite: A;
  /** Rounds an arbitrary number to the nearest value of this type. */
  readonly from: (n: number) => A;

  readonly isNaN: (self: A) => boolean;
  readonly isFinite: (self: A) => boolean;
  readonly isInfinite: (self: A) => boolean;
  /** Neither zero, infinite, subnormal nor `NaN`. */
  readonly isNormal: (self: A) => boolean;
  readonly isSubnormal: (self: A) => boolean;
  /** `true` for `+0`, positive numbers and `+Infinity`. */
  readonly isSignPositive: (self: A) => boolean;
  /** `true` for `-0`, negative numbers and `-Infinity`. */
  readonly isSignNegative: (self: A) => boolean;

  readonly floor: (self: A) => A;
  readonly ceil: (self: A) => A;
  /** Rounds half-way cases away from zero (Rust's `round`). */
  readonly round: (self: A) => A;
  /** Rounds half-way cases to the nearest even integer. */
  readonly roundTiesEven: (self: A) => A;
  readonly trunc: (self: A) => A;
  /** `self - trunc(self)`. */
  readonly fract: (self: A) => A;
  readonly sqrt: (self: A) => A;
  readonly cbrt: (self: A) => A;
  readonly exp: (self: A) => A;
  readonly exp2: (self: A) => A;
  readonly expm1: (self: A) => A;
  readonly ln: (self: A) => A;
  readonly ln1p: (self: A) => A;
  readonly log2: (self: A) => A;
  readonly log10: (self: A) => A;
  /** Logarithm in an arbitrary base. */
  readonly log: Operator<A>;
  /** Raises to an integer power. */
  readonly powi: Operator<A, number, A>;
  readonly powf: Operator<A>;
  readonly hypot: Operator<A>;
  readonly atan2: Operator<A>;
  /** The magnitude of `self` with the sign of `sign`. */
  readonly copysign: Operator<A>;
  readonly sin: (self: A) => A;
  readonly cos: (self: A) => A;
  readonly tan: (self: A) => A;
  readonly asin: (self: A) => A;
  readonly acos: (self: A) => A;
  readonly atan: (self: A) => A;
  readonly sinh: (self: A) => A;
  readonly cosh: (self: A) => A;
  readonly tanh: (self: A) => A;
  readonly asinh: (self: A) => A;
  readonly acosh: (self: A) => A;
  readonly atanh: (self: A) => A;
  /** `self * a + b`. */
  readonly mulAdd: (self: A, a: A, b: A) => A;
  readonly toDegrees: (self: A) => A;
  readonly toRadians: (self: A) => A;
  /** The least value greater than `self`. */
  readonly nextUp: (self: A) => A;
  /** The greatest value less than `self`. */
  readonly nextDown: (self: A) => A;
  /** Minimum, ignoring `NaN` (IEEE `minNum`). */
  readonly min: Operator<A>;
  /** Maximum, ignoring `NaN` (IEEE `maxNum`). */
  readonly max: Operator<A>;
  /** Restricts to `[minimum, maximum]`; `NaN` stays `NaN`. */
  readonly clamp: (self: A, minimum: A, maximum: A) => A;
}

/**
 * IEEE 754 `totalOrder`: `-Infinity < … < -0 < +0 < … < Infinity < NaN`.
 *
 * @category ordering
 * @since 0.1.0
 */
export const totalOrder: Order.Order<number> = (left, right) => {
  if (Number.isNaN(left) || Number.isNaN(right))
    return flagOrder(Number.isNaN(left), Number.isNaN(right));
  if (left !== right) return left < right ? -1 : 1;
  // Equal under `===`: only `-0` and `+0` still differ, `-0` first.
  return flagOrder(Object.is(right, -0), Object.is(left, -0));
};

/** Orders two flags with `false` first. */
const flagOrder = (left: boolean, right: boolean): -1 | 0 | 1 => {
  if (left === right) return 0;
  return left ? 1 : -1;
};

/** Rounds half away from zero (`Math.round` rounds half toward +∞). */
const roundAway = (count: number) => (count < 0 ? -Math.round(-count) : Math.round(count));

/** Rounds half to even (banker's rounding). */
const roundTiesEven = (count: number) =>
  Math.abs(count % 1) === 0.5 ? 2 * Math.round(count / 2) : Math.round(count);

/** @internal */
export const buildFloat = <A extends number>(config: {
  readonly round: (n: number) => number;
  readonly mantissaDigits: number;
  readonly epsilon: number;
  readonly minPositive: number;
  readonly maxFinite: number;
  readonly nextUp: (n: number) => number;
}): Float<A> => {
  /** Brands a number that is already a value of the type. */
  const value = (count: number): A =>
    // SAFETY: every caller passes a number the type represents exactly: the
    // output of `config.round` or `config.nextUp`, the negation of a value
    // (exact in IEEE 754), or one of the constants below (0, 1, ±0, ±Infinity,
    // NaN and the type's own epsilon / minPositive / maxFinite).
    unsafeBrand<A, number>(count);
  const resolve = (count: number): A => value(config.round(count));
  const firstCallback =
    (transform: (n: number) => number) =>
    (innerValue: A): A =>
      resolve(transform(innerValue));
  const secondCallback = (transform: (x: number, y: number) => number): Operator<A> =>
    operator((left: A, right: A) => resolve(transform(left, right)));
  const nextUp = (node: A): A => value(config.nextUp(node));
  const nextDown = (node: A): A => value(-config.nextUp(-node));
  return {
    mantissaDigits: config.mantissaDigits,
    zero: value(0),
    one: value(1),
    nan: value(Number.NaN),
    infinity: value(Number.POSITIVE_INFINITY),
    negInfinity: value(Number.NEGATIVE_INFINITY),
    negZero: value(-0),
    epsilon: value(config.epsilon),
    minPositive: value(config.minPositive),
    maxFinite: value(config.maxFinite),
    minValue: value(Number.NEGATIVE_INFINITY),
    maxValue: value(Number.POSITIVE_INFINITY),
    from: resolve,
    isZero: (innerValue) => innerValue === 0,
    isOne: (innerValue) => innerValue === 1,
    Order: totalOrder,
    Equivalence: (left, right) => totalOrder(left, right) === 0,
    add: secondCallback((left, right) => left + right),
    sub: secondCallback((left, right) => left - right),
    mul: secondCallback((left, right) => left * right),
    div: secondCallback((left, right) => left / right),
    recip: firstCallback((xValue) => 1 / xValue),
    negate: (innerValue) => value(-innerValue),
    abs: firstCallback(Math.abs),
    signum: (innerValue) =>
      Number.isNaN(innerValue)
        ? innerValue
        : value(innerValue > 0 || Object.is(innerValue, 0) ? 1 : -1),
    isNaN: Number.isNaN,
    isFinite: Number.isFinite,
    isInfinite: (innerValue) =>
      innerValue === Number.POSITIVE_INFINITY || innerValue === Number.NEGATIVE_INFINITY,
    isNormal: (innerValue) =>
      Number.isFinite(innerValue) && Math.abs(innerValue) >= config.minPositive,
    isSubnormal: (innerValue) => innerValue !== 0 && Math.abs(innerValue) < config.minPositive,
    isSignPositive: (innerValue) => innerValue > 0 || Object.is(innerValue, 0),
    isSignNegative: (innerValue) => innerValue < 0 || Object.is(innerValue, -0),
    floor: firstCallback(Math.floor),
    ceil: firstCallback(Math.ceil),
    round: firstCallback(roundAway),
    roundTiesEven: firstCallback(roundTiesEven),
    trunc: firstCallback(Math.trunc),
    fract: firstCallback((xValue) => xValue - Math.trunc(xValue)),
    sqrt: firstCallback(Math.sqrt),
    cbrt: firstCallback(Math.cbrt),
    exp: firstCallback(Math.exp),
    exp2: firstCallback((xValue) => 2 ** xValue),
    expm1: firstCallback(Math.expm1),
    ln: firstCallback(Math.log),
    ln1p: firstCallback(Math.log1p),
    log2: firstCallback(Math.log2),
    log10: firstCallback(Math.log10),
    log: secondCallback((xValue, base) => Math.log(xValue) / Math.log(base)),
    powi: operator((item: A, count: number) => resolve(item ** Math.trunc(count))),
    powf: secondCallback((left, right) => left ** right),
    hypot: secondCallback(Math.hypot),
    atan2: secondCallback(Math.atan2),
    copysign: secondCallback((xValue, start) => {
      const mag = Math.abs(xValue);
      return start < 0 || Object.is(start, -0) ? -mag : mag;
    }),
    sin: firstCallback(Math.sin),
    cos: firstCallback(Math.cos),
    tan: firstCallback(Math.tan),
    asin: firstCallback(Math.asin),
    acos: firstCallback(Math.acos),
    atan: firstCallback(Math.atan),
    sinh: firstCallback(Math.sinh),
    cosh: firstCallback(Math.cosh),
    tanh: firstCallback(Math.tanh),
    asinh: firstCallback(Math.asinh),
    acosh: firstCallback(Math.acosh),
    atanh: firstCallback(Math.atanh),
    mulAdd: (firstValue, secondValue, thirdValue) => resolve(firstValue * secondValue + thirdValue),
    toDegrees: firstCallback((xValue) => (xValue * 180) / Math.PI),
    toRadians: firstCallback((xValue) => (xValue * Math.PI) / 180),
    nextUp,
    nextDown,
    min: operator((left: A, right: A) =>
      Number.isNaN(left) ? right : Number.isNaN(right) ? left : left <= right ? left : right,
    ),
    max: operator((left: A, right: A) =>
      Number.isNaN(left) ? right : Number.isNaN(right) ? left : left >= right ? left : right,
    ),
    clamp: (item, lo, hi) => (item < lo ? lo : item > hi ? hi : item),
  };
};

const f64View = new DataView(new ArrayBuffer(8));
const nextUp64 = (count: number): number => {
  if (Number.isNaN(count) || count === Number.POSITIVE_INFINITY) return count;
  if (count === 0) return Number.MIN_VALUE;
  f64View.setFloat64(0, count);
  const bits = f64View.getBigInt64(0);
  f64View.setBigInt64(0, count > 0 ? bits + 1n : bits - 1n);
  return f64View.getFloat64(0);
};

/**
 * IEEE 754 double precision (`f64`) instance for JavaScript numbers.
 *
 * @category instances
 * @since 0.1.0
 */
export const F64: Float<number> = /* @__PURE__ */ buildFloat<number>({
  round: (count) => count,
  mantissaDigits: 53,
  epsilon: Number.EPSILON,
  minPositive: 2 ** -1022,
  maxFinite: Number.MAX_VALUE,
  nextUp: nextUp64,
});

// -----------------------------------------------------------------------------
// NotNaN / Finite
// -----------------------------------------------------------------------------

/**
 * A number that is not `NaN`. Unlike plain numbers, `NotNaN` values have a
 * lawful total order under `<`.
 *
 * @category models
 * @since 0.1.0
 */
export type NotNaN = number & Brand.Brand<"NotNaN">;

/**
 * A finite number (neither `NaN` nor infinite).
 *
 * @category models
 * @since 0.1.0
 */
export type Finite = number & Brand.Brand<"Finite">;

/**
 * Operations on a refined float type. Arithmetic returns `None` when the
 * result leaves the refinement (e.g. `Infinity - Infinity` for `NotNaN`, or
 * overflow to `Infinity` for `Finite`).
 *
 * @category models
 * @since 0.1.0
 */
export interface RefinedFloat<A extends number & Brand.Brand<any>> extends Brand.Constructor<A> {
  readonly schema: Schema.Codec<A, number>;
  readonly Order: Order.Order<A>;
  readonly add: Operator<A, A, Option.Option<A>>;
  readonly sub: Operator<A, A, Option.Option<A>>;
  readonly mul: Operator<A, A, Option.Option<A>>;
  readonly div: Operator<A, A, Option.Option<A>>;
  /** Applies a function to the underlying number, keeping the refinement. */
  readonly map: Operator<A, (n: number) => number, Option.Option<A>>;
}

const refined = <A extends number & Brand.Brand<any>>(
  name: string,
  message: string,
  ctor: Brand.Constructor<A>,
): RefinedFloat<A> => {
  const lift = (transform: (x: number, y: number) => number): Operator<A, A, Option.Option<A>> =>
    operator((left: A, right: A) => ctor.option(unbranded<A>(transform(left, right))));
  const extra = {
    schema: brandAs<A, number>(
      Schema.Number.pipe(
        Schema.check(
          Schema.makeFilter((count: number) => ctor.is(unbranded<A>(count)) || message, {
            // The identifier names the JSON Schema definition of the encoded number.
            identifier: `${name}Encoded`,
            title: name,
            description: message,
          }),
        ),
      ),
      name,
    ),
    Order: Order.Number,
    add: lift((left, right) => left + right),
    sub: lift((left, right) => left - right),
    mul: lift((left, right) => left * right),
    div: lift((left, right) => left / right),
    map: operator((value: A, transform: (n: number) => number) =>
      ctor.option(unbranded<A>(transform(value))),
    ),
  };
  const self: RefinedFloat<A> = Object.assign(
    (node: Brand.Brand.Unbranded<A>) => ctor(node),
    {
      option: (node: Brand.Brand.Unbranded<A>) => ctor.option(node),
      result: (node: Brand.Brand.Unbranded<A>) => ctor.result(node),
      is: (input: Brand.Brand.Unbranded<A>): input is Brand.Brand.Unbranded<A> & A =>
        ctor.is(input),
    },
    extra,
  );
  return self;
};

/**
 * Constructor and operations for {@link NotNaN}.
 *
 * @category constructors
 * @since 0.1.0
 */
export const NotNaN: RefinedFloat<NotNaN> = /* @__PURE__ */ refined(
  "NotNaN",
  "Expected a number that is not NaN",
  Brand.make<NotNaN>((count) => !Number.isNaN(count) || "Expected a number that is not NaN"),
);

/**
 * Constructor and operations for {@link Finite}.
 *
 * @category constructors
 * @since 0.1.0
 */
export const Finite: RefinedFloat<Finite> = /* @__PURE__ */ refined(
  "Finite",
  "Expected a finite number",
  Brand.make<Finite>((count) => Number.isFinite(count) || "Expected a finite number"),
);
