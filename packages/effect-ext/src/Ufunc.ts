/**
 * Element-wise functions and reductions over `NdArray`s, as NumPy's
 * universal functions. Binary functions broadcast their operands; a plain
 * number operand is "weak" (it takes the array's element type unless it
 * needs a float). Every loop is a per-element-type kernel with no callback,
 * and contiguous operands run as one flat loop.
 *
 * Element-wise functions allocate their result from the current `Allocator`,
 * or write into `options.out` (which must have the broadcast shape and the
 * result's element type) and allocate nothing for operands of that type.
 *
 * Whole-array reductions (`sum`, `mean`, `min`, …) return a number;
 * the `*Axis` forms reduce one axis into a new array. `sum` adds pairwise,
 * so its rounding error grows with the logarithm of the length.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const program = Effect.gen(function* () {
 *   const m = yield* NdArray.fromArray(DType.f64, [[1, 2, 3], [4, 5, 6]])
 *   const row = yield* NdArray.fromArray(DType.f64, [10, 20, 30])
 *   const shifted = yield* Ufunc.add(m, row) // broadcast across rows
 *   const scaled = yield* Ufunc.multiply(shifted, 0.5)
 *   const totals = yield* Ufunc.sumAxis(scaled, 0)
 *   return [Ufunc.sum(scaled), NdArray.toArray(totals)]
 * })
 * Effect.runSync(program) // [70.5, [12.5, 24.5, 36.5]]
 * ```
 *
 * @since 0.6.0
 */
import * as Effect from "effect/Effect";
import type * as Allocator from "./Allocator.ts";
import * as DType from "./DType.ts";
import * as core from "./internal/ndarray/core.ts";
import * as K from "./internal/ndarray/kernels.ts";
import * as U from "./internal/ndarray/ufunc.ts";
import { type NdArray, ravel } from "./NdArray.ts";

/**
 * An operand: an array, or a number broadcast everywhere.
 *
 * @category models
 * @since 0.6.0
 */
export type Operand = NdArray | number;

/**
 * Options for an element-wise function.
 *
 * @category models
 * @since 0.6.0
 */
export interface Options {
  /** Write the result here instead of allocating: the broadcast shape and the result's element type. */
  readonly out?: NdArray;
}

/**
 * The element type of arithmetic with a plain number: the array's, unless
 * the number needs a float (an integer array plus `0.5` is `f64`).
 *
 * @category type-level
 * @since 0.6.0
 */
export type WithNumber<N extends DType.Name> = N extends "f64" | "f32"
  ? N
  : N extends "bool"
    ? "i32" | "f64"
    : N | "f64";

/**
 * An arithmetic function (`add`, `multiply`, …): the operands' promoted
 * element type, with `bool` counted as `u8`.
 *
 * @category models
 * @since 0.6.0
 */
export interface Arithmetic {
  <A extends DType.Name, B extends DType.Name>(
    a: NdArray<A>,
    b: NdArray<B>,
    options?: Options,
  ): Effect.Effect<NdArray<DType.Arithmetic<DType.Promote<A, B>>>, Allocator.AllocationError>;
  <A extends DType.Name>(
    a: NdArray<A>,
    b: number,
    options?: Options,
  ): Effect.Effect<NdArray<DType.Arithmetic<WithNumber<A>>>, Allocator.AllocationError>;
  <B extends DType.Name>(
    a: number,
    b: NdArray<B>,
    options?: Options,
  ): Effect.Effect<NdArray<DType.Arithmetic<WithNumber<B>>>, Allocator.AllocationError>;
}

/**
 * A float-valued binary function (`divide`): `f32` when both operands fit
 * in one, else `f64`.
 *
 * @category models
 * @since 0.6.0
 */
export interface FloatBinary {
  <A extends DType.Name, B extends DType.Name>(
    a: NdArray<A>,
    b: NdArray<B>,
    options?: Options,
  ): Effect.Effect<NdArray<DType.ToFloat<DType.Promote<A, B>>>, Allocator.AllocationError>;
  <A extends DType.Name>(
    a: NdArray<A>,
    b: number,
    options?: Options,
  ): Effect.Effect<NdArray<DType.ToFloat<A>>, Allocator.AllocationError>;
  <B extends DType.Name>(
    a: number,
    b: NdArray<B>,
    options?: Options,
  ): Effect.Effect<NdArray<DType.ToFloat<B>>, Allocator.AllocationError>;
}

/**
 * A comparison: `bool` elements.
 *
 * @category models
 * @since 0.6.0
 */
export type Comparison = (
  a: Operand,
  b: Operand,
  options?: Options,
) => Effect.Effect<NdArray<"bool">, Allocator.AllocationError>;

/**
 * A unary function that keeps the element type (`bool` as `u8`).
 *
 * @category models
 * @since 0.6.0
 */
export type Unary = <N extends DType.Name>(
  a: NdArray<N>,
  options?: Options,
) => Effect.Effect<NdArray<DType.Arithmetic<N>>, Allocator.AllocationError>;

/**
 * A unary float function (`exp`, `sqrt`, …): `f32` stays `f32`, everything
 * else is computed in `f64`.
 *
 * @category models
 * @since 0.6.0
 */
export type FloatUnary = <N extends DType.Name>(
  a: NdArray<N>,
  options?: Options,
) => Effect.Effect<NdArray<DType.ToFloat<N>>, Allocator.AllocationError>;

// ---- arithmetic ----

/**
 * `a + b`, element-wise. Integer results wrap to their width.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.u8, [250, 1]))
 * NdArray.toArray(Effect.runSync(Ufunc.add(a, 10))) // [4, 11]
 * NdArray.toArray(Effect.runSync(Ufunc.add(a, 0.5))) // [250.5, 1.5], as f64
 * ```
 *
 * @category arithmetic
 * @since 0.6.0
 */
export const add: Arithmetic = /* @__PURE__ */ U.arithmetic("add", K.add);

/**
 * `a - b`, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.i32, [5, 7]))
 * NdArray.toArray(Effect.runSync(Ufunc.subtract(10, a))) // [5, 3]
 * ```
 *
 * @category arithmetic
 * @since 0.6.0
 */
export const subtract: Arithmetic = /* @__PURE__ */ U.arithmetic("subtract", K.subtract);

/**
 * `a * b`, element-wise. 32-bit integers multiply exactly modulo 2^32.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f32, [1.5, 2]))
 * NdArray.toArray(Effect.runSync(Ufunc.multiply(a, a))) // [2.25, 4]
 * ```
 *
 * @category arithmetic
 * @since 0.6.0
 */
export const multiply: Arithmetic = /* @__PURE__ */ U.arithmetic("multiply", K.multiply);

/**
 * `a ** b`, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [1, 2, 3]))
 * NdArray.toArray(Effect.runSync(Ufunc.power(a, 2))) // [1, 4, 9]
 * ```
 *
 * @category arithmetic
 * @since 0.6.0
 */
export const power: Arithmetic = /* @__PURE__ */ U.arithmetic("power", K.power);

/**
 * The smaller of `a` and `b`, element-wise; `NaN` if either is.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [1, 5, NaN]))
 * NdArray.toArray(Effect.runSync(Ufunc.minimum(a, 3))) // [1, 3, NaN]
 * ```
 *
 * @category arithmetic
 * @since 0.6.0
 */
export const minimum: Arithmetic = /* @__PURE__ */ U.arithmetic("minimum", K.minimum);

/**
 * The larger of `a` and `b`, element-wise; `NaN` if either is.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.i16, [-4, 9]))
 * NdArray.toArray(Effect.runSync(Ufunc.maximum(a, 0))) // [0, 9]
 * ```
 *
 * @category arithmetic
 * @since 0.6.0
 */
export const maximum: Arithmetic = /* @__PURE__ */ U.arithmetic("maximum", K.maximum);

/**
 * `a / b`, element-wise, always in floating point (NumPy's `true_divide`).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.i32, [1, 3]))
 * NdArray.toArray(Effect.runSync(Ufunc.divide(a, 2))) // [0.5, 1.5]
 * ```
 *
 * @category arithmetic
 * @since 0.6.0
 */
export const divide: FloatBinary = /* @__PURE__ */ U.floatBinary("divide", K.divide);

// ---- comparisons ----

/**
 * `a === b`, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.u8, [1, 2, 3]))
 * NdArray.toArray(Effect.runSync(Ufunc.equal(a, 2))) // [false, true, false]
 * ```
 *
 * @category comparisons
 * @since 0.6.0
 */
export const equal: Comparison = /* @__PURE__ */ U.comparison("equal", K.equal);

/**
 * `a !== b`, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [1, NaN]))
 * NdArray.toArray(Effect.runSync(Ufunc.notEqual(a, a))) // [false, true]
 * ```
 *
 * @category comparisons
 * @since 0.6.0
 */
export const notEqual: Comparison = /* @__PURE__ */ U.comparison("notEqual", K.notEqual);

/**
 * `a < b`, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.u8, [1, 255]))
 * NdArray.toArray(Effect.runSync(Ufunc.less(a, 300))) // [true, true]
 * ```
 *
 * @category comparisons
 * @since 0.6.0
 */
export const less: Comparison = /* @__PURE__ */ U.comparison("less", K.less);

/**
 * `a <= b`, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.i32, [1, 2]))
 * NdArray.toArray(Effect.runSync(Ufunc.lessEqual(a, 1.5))) // [true, false]
 * ```
 *
 * @category comparisons
 * @since 0.6.0
 */
export const lessEqual: Comparison = /* @__PURE__ */ U.comparison("lessEqual", K.lessEqual);

/**
 * `a > b`, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [0.1, 0.9]))
 * NdArray.toArray(Effect.runSync(Ufunc.greater(a, 0.5))) // [false, true]
 * ```
 *
 * @category comparisons
 * @since 0.6.0
 */
export const greater: Comparison = /* @__PURE__ */ U.comparison("greater", K.greater);

/**
 * `a >= b`, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.i8, [-1, 0, 1]))
 * NdArray.toArray(Effect.runSync(Ufunc.greaterEqual(a, 0))) // [false, true, true]
 * ```
 *
 * @category comparisons
 * @since 0.6.0
 */
export const greaterEqual: Comparison = /* @__PURE__ */ U.comparison(
  "greaterEqual",
  K.greaterEqual,
);

// ---- unary ----

/**
 * `-a`, element-wise (integers wrap: `-(-128)` is `-128` as `i8`).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [1, -2]))
 * NdArray.toArray(Effect.runSync(Ufunc.negative(a))) // [-1, 2]
 * ```
 *
 * @category unary
 * @since 0.6.0
 */
export const negative: Unary = /* @__PURE__ */ U.sameType("negative", K.negative);

/**
 * `|a|`, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.i32, [-3, 4]))
 * NdArray.toArray(Effect.runSync(Ufunc.absolute(a))) // [3, 4]
 * ```
 *
 * @category unary
 * @since 0.6.0
 */
export const absolute: Unary = /* @__PURE__ */ U.sameType("absolute", K.absolute);

/**
 * `a * a`, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [3, -4]))
 * NdArray.toArray(Effect.runSync(Ufunc.square(a))) // [9, 16]
 * ```
 *
 * @category unary
 * @since 0.6.0
 */
export const square: Unary = /* @__PURE__ */ U.sameType("square", K.square);

/**
 * `ndArray` limited to `[min, max]`, element-wise, as NumPy's `clip`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [-1, 0.5, 2]))
 * NdArray.toArray(Effect.runSync(Ufunc.clip(a, 0, 1))) // [0, 0.5, 1]
 * ```
 *
 * @category unary
 * @since 0.6.0
 */
export const clip = <N extends DType.Name>(
  ndArray: NdArray<N>,
  min: number,
  max: number,
  options?: Options,
): Effect.Effect<NdArray<DType.Arithmetic<N>>, Allocator.AllocationError> =>
  U.clip(ndArray, min, max, options);

/**
 * `e^a`, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.i32, [0, 1]))
 * NdArray.toArray(Effect.runSync(Ufunc.exp(a))) // [1, 2.718281828459045], as f64
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const exp: FloatUnary = /* @__PURE__ */ U.floatType("exp", K.exp);

/**
 * `e^a - 1`, accurate near zero.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [1e-10]))
 * NdArray.toArray(Effect.runSync(Ufunc.expm1(a))) // [1.00000000005e-10]
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const expm1: FloatUnary = /* @__PURE__ */ U.floatType("expm1", K.expm1);

/**
 * The natural logarithm, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [1, Math.E]))
 * NdArray.toArray(Effect.runSync(Ufunc.log(a))) // [0, 1]
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const log: FloatUnary = /* @__PURE__ */ U.floatType("log", K.log);

/**
 * `ln(1 + a)`, accurate near zero.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [0]))
 * NdArray.toArray(Effect.runSync(Ufunc.log1p(a))) // [0]
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const log1p: FloatUnary = /* @__PURE__ */ U.floatType("log1p", K.log1p);

/**
 * The base-2 logarithm, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.u16, [1, 1024]))
 * NdArray.toArray(Effect.runSync(Ufunc.log2(a))) // [0, 10]
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const log2: FloatUnary = /* @__PURE__ */ U.floatType("log2", K.log2);

/**
 * The base-10 logarithm, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [100]))
 * NdArray.toArray(Effect.runSync(Ufunc.log10(a))) // [2]
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const log10: FloatUnary = /* @__PURE__ */ U.floatType("log10", K.log10);

/**
 * The square root, element-wise (`NaN` below zero).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f32, [4, 9]))
 * NdArray.toArray(Effect.runSync(Ufunc.sqrt(a))) // [2, 3], as f32
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const sqrt: FloatUnary = /* @__PURE__ */ U.floatType("sqrt", K.sqrt);

/**
 * The sine, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [0]))
 * NdArray.toArray(Effect.runSync(Ufunc.sin(a))) // [0]
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const sin: FloatUnary = /* @__PURE__ */ U.floatType("sin", K.sin);

/**
 * The cosine, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [0]))
 * NdArray.toArray(Effect.runSync(Ufunc.cos(a))) // [1]
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const cos: FloatUnary = /* @__PURE__ */ U.floatType("cos", K.cos);

/**
 * The tangent, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [0]))
 * NdArray.toArray(Effect.runSync(Ufunc.tan(a))) // [0]
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const tan: FloatUnary = /* @__PURE__ */ U.floatType("tan", K.tan);

/**
 * The hyperbolic tangent, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [0]))
 * NdArray.toArray(Effect.runSync(Ufunc.tanh(a))) // [0]
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const tanh: FloatUnary = /* @__PURE__ */ U.floatType("tanh", K.tanh);

/**
 * Rounds down, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [1.5, -1.5]))
 * NdArray.toArray(Effect.runSync(Ufunc.floor(a))) // [1, -2]
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const floor: FloatUnary = /* @__PURE__ */ U.floatType("floor", K.floor);

/**
 * Rounds up, element-wise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [1.5, -1.5]))
 * NdArray.toArray(Effect.runSync(Ufunc.ceil(a))) // [2, -1]
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const ceil: FloatUnary = /* @__PURE__ */ U.floatType("ceil", K.ceil);

/**
 * Rounds to the nearest integer, halves to even, as NumPy's `rint`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [0.5, 1.5, 2.5, -0.5]))
 * NdArray.toArray(Effect.runSync(Ufunc.rint(a))) // [0, 2, 2, -0]
 * ```
 *
 * @category float functions
 * @since 0.6.0
 */
export const rint: FloatUnary = /* @__PURE__ */ U.floatType("rint", K.rint);

// ---- reductions ----

/**
 * The sum of every element, added pairwise (0 for an empty array).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.arange(DType.f64, 1, 101))
 * Ufunc.sum(a) // 5050
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const sum = (ndArray: NdArray): number => core.sumAll(ndArray);

/**
 * The arithmetic mean of every element (`NaN` for an empty array).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * Ufunc.mean(Effect.runSync(NdArray.fromArray(DType.i32, [1, 2, 3, 4]))) // 2.5
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const mean = (ndArray: NdArray): number =>
  ndArray.size === 0 ? Number.NaN : core.sumAll(ndArray) / ndArray.size;

/**
 * The product of every element (1 for an empty array).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * Ufunc.prod(Effect.runSync(NdArray.arange(DType.f64, 1, 6))) // 120
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const prod = (ndArray: NdArray): number =>
  ndArray.size === 0 ? 1 : core.reduceAll(K.prod, ndArray, (left, right) => left * right, 1);

/**
 * The smallest element, or `NaN` if any is. Panics on an empty array.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * Ufunc.min(Effect.runSync(NdArray.fromArray(DType.i8, [3, -2, 7]))) // -2
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const min = (ndArray: NdArray): number => {
  U.nonEmpty("Ufunc.min", ndArray);
  return core.reduceAll(
    K.min,
    ndArray,
    (left, right) => (left !== left ? left : right !== right ? right : left < right ? left : right),
    0,
  );
};

/**
 * The largest element, or `NaN` if any is. Panics on an empty array.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * Ufunc.max(Effect.runSync(NdArray.fromArray(DType.f64, [3, -2, 7]))) // 7
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const max = (ndArray: NdArray): number => {
  U.nonEmpty("Ufunc.max", ndArray);
  return core.reduceAll(
    K.max,
    ndArray,
    (left, right) => (left !== left ? left : right !== right ? right : left > right ? left : right),
    0,
  );
};

/**
 * The row-major position of the first smallest element (or of the first
 * `NaN`). Panics on an empty array.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * Ufunc.argmin(Effect.runSync(NdArray.fromArray(DType.f64, [[4, 1], [1, 0]]))) // 3
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const argmin = (ndArray: NdArray): number => {
  U.nonEmpty("Ufunc.argmin", ndArray);
  return core.argExtremeAll(K.argmin, ndArray, (xValue, best) => xValue < best);
};

/**
 * The row-major position of the first largest element (or of the first
 * `NaN`). Panics on an empty array.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * Ufunc.argmax(Effect.runSync(NdArray.fromArray(DType.u8, [3, 9, 9]))) // 1
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const argmax = (ndArray: NdArray): number => {
  U.nonEmpty("Ufunc.argmax", ndArray);
  return core.argExtremeAll(K.argmax, ndArray, (xValue, best) => xValue > best);
};

/**
 * Options for a reduction along an axis.
 *
 * @category models
 * @since 0.6.0
 */
export interface AxisOptions {
  /** Keep the reduced axis with length 1, so the result broadcasts against the input. */
  readonly keepDims?: boolean;
}

/**
 * The float type a sum is reported in: `f32` for `f32`, else `f64`.
 *
 * @category type-level
 * @since 0.6.0
 */
export type SumType<N extends DType.Name> = DType.ToFloat<N>;

/**
 * The sums along `axis`, pairwise.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.i32, [[1, 2], [3, 4]]))
 * NdArray.toArray(Effect.runSync(Ufunc.sumAxis(m, 1))) // [3, 7]
 * NdArray.toArray(Effect.runSync(Ufunc.sumAxis(m, 0, { keepDims: true }))) // [[4, 6]]
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const sumAxis = <N extends DType.Name>(
  ndArray: NdArray<N>,
  axis: number,
  options?: AxisOptions,
): Effect.Effect<NdArray<SumType<N>>, Allocator.AllocationError> =>
  U.alongAxis(
    "Ufunc.sumAxis",
    ndArray,
    axis,
    DType.toFloat(ndArray.dtype),
    options,
    (item, at, out) => core.reduceAxis(K.sum, item, at, out),
  );

/**
 * The means along `axis` (`NaN` where the axis is empty).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.f64, [[1, 2], [3, 4]]))
 * NdArray.toArray(Effect.runSync(Ufunc.meanAxis(m, 0))) // [2, 3]
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const meanAxis = <N extends DType.Name>(
  ndArray: NdArray<N>,
  axis: number,
  options?: AxisOptions,
): Effect.Effect<NdArray<SumType<N>>, Allocator.AllocationError> =>
  U.alongAxis(
    "Ufunc.meanAxis",
    ndArray,
    axis,
    DType.toFloat(ndArray.dtype),
    options,
    (item, at, out) => {
      core.reduceAxis(K.sum, item, at, out);
      const shapeEntry = item.shape[at];
      core.scaleInPlace(out, shapeEntry === 0 ? Number.NaN : 1 / shapeEntry);
    },
  );

/**
 * The products along `axis`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.f64, [[1, 2], [3, 4]]))
 * NdArray.toArray(Effect.runSync(Ufunc.prodAxis(m, 1))) // [2, 12]
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const prodAxis = <N extends DType.Name>(
  ndArray: NdArray<N>,
  axis: number,
  options?: AxisOptions,
): Effect.Effect<NdArray<SumType<N>>, Allocator.AllocationError> =>
  U.alongAxis(
    "Ufunc.prodAxis",
    ndArray,
    axis,
    DType.toFloat(ndArray.dtype),
    options,
    (item, at, out) => core.reduceAxis(K.prod, item, at, out),
  );

/**
 * The smallest element along `axis` (`NaN` if any is).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.i32, [[5, 2], [3, 4]]))
 * NdArray.toArray(Effect.runSync(Ufunc.minAxis(m, 0))) // [3, 2]
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const minAxis = <N extends DType.Name>(
  ndArray: NdArray<N>,
  axis: number,
  options?: AxisOptions,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  U.alongAxis(
    "Ufunc.minAxis",
    ndArray,
    axis,
    ndArray.dtype,
    options,
    (item, at, out) => core.reduceAxis(K.min, item, at, out),
    true,
  );

/**
 * The largest element along `axis` (`NaN` if any is).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.i32, [[5, 2], [3, 4]]))
 * NdArray.toArray(Effect.runSync(Ufunc.maxAxis(m, 1))) // [5, 4]
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const maxAxis = <N extends DType.Name>(
  ndArray: NdArray<N>,
  axis: number,
  options?: AxisOptions,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  U.alongAxis(
    "Ufunc.maxAxis",
    ndArray,
    axis,
    ndArray.dtype,
    options,
    (item, at, out) => core.reduceAxis(K.max, item, at, out),
    true,
  );

/**
 * The position of the first smallest element along `axis`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.f64, [[5, 2], [3, 4]]))
 * NdArray.toArray(Effect.runSync(Ufunc.argminAxis(m, 1))) // [1, 0]
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const argminAxis = (
  ndArray: NdArray,
  axis: number,
  options?: AxisOptions,
): Effect.Effect<NdArray<"i32">, Allocator.AllocationError> =>
  U.alongAxis(
    "Ufunc.argminAxis",
    ndArray,
    axis,
    DType.i32,
    options,
    (item, at, out) => core.reduceAxis(K.argmin, item, at, out),
    true,
  );

/**
 * The position of the first largest element along `axis`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.f64, [[5, 2], [3, 4]]))
 * NdArray.toArray(Effect.runSync(Ufunc.argmaxAxis(m, 0))) // [0, 1]
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const argmaxAxis = (
  ndArray: NdArray,
  axis: number,
  options?: AxisOptions,
): Effect.Effect<NdArray<"i32">, Allocator.AllocationError> =>
  U.alongAxis(
    "Ufunc.argmaxAxis",
    ndArray,
    axis,
    DType.i32,
    options,
    (item, at, out) => core.reduceAxis(K.argmax, item, at, out),
    true,
  );

/**
 * Running sums along `axis`, or over the flattened array when `axis` is not
 * given. `f32` stays `f32`; everything else is summed into `f64`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.i32, [[1, 2], [3, 4]]))
 * NdArray.toArray(Effect.runSync(Ufunc.cumsum(m))) // [1, 3, 6, 10]
 * NdArray.toArray(Effect.runSync(Ufunc.cumsum(m, { axis: 0 }))) // [[1, 2], [4, 6]]
 * ```
 *
 * @category reductions
 * @since 0.6.0
 */
export const cumsum = <N extends DType.Name>(
  ndArray: NdArray<N>,
  options?: { readonly axis?: number },
): Effect.Effect<NdArray<SumType<N>>, Allocator.AllocationError> => {
  const at = options?.axis;
  return at === undefined
    ? Effect.flatMap(ravel(ndArray), (flat) => cumsum(flat, { axis: 0 }))
    : Effect.suspend(() => {
        const axis = core.normaliseAxis("Ufunc.cumsum", at, ndArray.ndim);
        return Effect.map(
          core.allocate("Ufunc.cumsum", DType.toFloat(ndArray.dtype), ndArray.shape),
          (out) => {
            core.cumsumAxis(ndArray, axis, out);
            return out;
          },
        );
      });
};

/**
 * Whether `firstNdArray` and `secondNdArray` are equal within a tolerance everywhere, after
 * broadcasting: `|a - b| <= atol + rtol * |b|`, as NumPy's `allclose`
 * (defaults `rtol = 1e-5`, `atol = 1e-8`; `NaN`s are unequal unless
 * `equalNan`).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 * import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [1, 2]))
 * const b = Effect.runSync(NdArray.fromArray(DType.f32, [1.000001, 2]))
 * Ufunc.allClose(a, b) // true
 * ```
 *
 * @category comparisons
 * @since 0.6.0
 */
export const allClose = (
  firstNdArray: NdArray,
  secondNdArray: NdArray,
  options?: {
    readonly rtol?: number;
    readonly atol?: number;
    readonly equalNan?: boolean;
  },
): boolean =>
  core.allClose(
    firstNdArray,
    secondNdArray,
    options?.rtol ?? 1e-5,
    options?.atol ?? 1e-8,
    options?.equalNan ?? false,
  );
