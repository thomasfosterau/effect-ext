/**
 * N-dimensional arrays, as NumPy's `ndarray`: an element type, a shape, and
 * strides and an offset over a typed array whose memory comes from the
 * current {@link Allocator.Allocator}. Slicing, transposing and broadcasting
 * are views that share memory; operations that need new memory return an
 * `Effect` that can fail with an `AllocationError`. Element-wise maths and
 * reductions are in {@link Ufunc}.
 *
 * Misuse (a shape that does not fit, an index out of range, a bad axis) is a
 * defect: an `InvalidArgumentError` or `IndexOutOfBoundsError` from `Panic`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const program = Effect.gen(function* () {
 *   const m = yield* NdArray.fromArray(DType.f64, [[1, 2, 3], [4, 5, 6]])
 *   const column = NdArray.slice(m, [{}, 1]) // [2, 5], a view
 *   const t = NdArray.transpose(m) // shape [3, 2], a view
 *   return [NdArray.toArray(column), t.shape]
 * })
 * Effect.runSync(program) // [[2, 5], [3, 2]]
 * ```
 *
 * @since 0.6.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Inspectable from "effect/Inspectable";
import * as Option from "effect/Option";
import type { Pipeable } from "effect/Pipeable";
import type * as Scope from "effect/Scope";
import type * as Allocator from "./Allocator.ts";
import * as DType from "./DType.ts";
import * as core from "./internal/ndarray/core.ts";
import { InvalidArgumentError } from "./Panic.ts";

/**
 * @category type ids
 * @since 0.6.0
 */
export const TypeId = core.TypeId;

/**
 * @category type ids
 * @since 0.6.0
 */
export type TypeId = typeof TypeId;

/**
 * An n-dimensional array of element type `N`.
 *
 * Element `[i0, i1, …]` is `data[offset + i0 * strides[0] + i1 * strides[1] + …]`.
 * Strides and the offset count elements, not bytes; a stride of `0` repeats
 * one element along an axis (a broadcast).
 *
 * @category models
 * @since 0.6.0
 */
export interface NdArray<N extends DType.Name = DType.Name>
  extends Pipeable, Inspectable.Inspectable {
  readonly [TypeId]: TypeId;
  /** The element type. */
  readonly dtype: DType.DType<N>;
  /** The length of each axis. */
  readonly shape: ReadonlyArray<number>;
  /** The element step along each axis. */
  readonly strides: ReadonlyArray<number>;
  /** The element offset of `[0, 0, …]` in `data`. */
  readonly offset: number;
  /** The typed array the elements live in, shared with every view of this array. */
  readonly data: DType.ArrayOf<N>;
  /** The number of axes. */
  readonly ndim: number;
  /** The number of elements. */
  readonly size: number;
  toJSON(): {
    readonly _id: "NdArray";
    readonly dtype: N;
    readonly shape: ReadonlyArray<number>;
    readonly values: Nested<DType.Value<N>>;
  };
  toString(): string;
}

/**
 * Nested arrays of values, one level per axis.
 *
 * @category models
 * @since 0.6.0
 */
export type Nested<A> = core.Nested<A>;

/**
 * An axis selector for {@link slice}: an index, which drops the axis, or a
 * range `{ start, stop, step }` (each optional, negative counting from the
 * end, as Python's `start:stop:step`). `{}` keeps the whole axis.
 *
 * @category models
 * @since 0.6.0
 */
export type Selector =
  | number
  | {
      readonly start?: number;
      readonly stop?: number;
      readonly step?: number;
    };

/**
 * Whether a value is an `NdArray`.
 *
 * @example
 * ```ts
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * NdArray.isNdArray(NdArray.fromTypedArray(new Float64Array(2))) // true
 * NdArray.isNdArray([1, 2]) // false
 * ```
 *
 * @category guards
 * @since 0.6.0
 */
export const isNdArray: (u: unknown) => u is NdArray = core.isNdArray;

// ---- constructors ----

/**
 * A contiguous array of zeros (`false` for `bool`).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const grid = Effect.runSync(NdArray.zeros(DType.f32, [2, 3]))
 * grid.size // 6
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const zeros = <N extends DType.Name>(
  dtype: DType.DType<N>,
  shape: ReadonlyArray<number>,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  core.allocate("NdArray.zeros", dtype, shape);

/**
 * Like {@link zeros}, but returns the memory to its allocator when the scope
 * closes. Views of the array must not be used after that.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const total = Effect.runSync(
 *   Effect.scoped(Effect.map(NdArray.zerosScoped(DType.f64, [4]), (a) => a.size)),
 * ) // 4
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const zerosScoped = <N extends DType.Name>(
  dtype: DType.DType<N>,
  shape: ReadonlyArray<number>,
): Effect.Effect<NdArray<N>, Allocator.AllocationError, Scope.Scope> =>
  Effect.acquireRelease(zeros(dtype, shape), core.free);

/**
 * A contiguous array with every element `value`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * NdArray.toArray(Effect.runSync(NdArray.full(DType.i32, [3], 7))) // [7, 7, 7]
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const full = <N extends DType.Name>(
  dtype: DType.DType<N>,
  shape: ReadonlyArray<number>,
  value: DType.Value<N>,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  Effect.map(core.allocate("NdArray.full", dtype, shape), (out) => {
    out.data.fill(Number(value));
    return out;
  });

/**
 * An array from nested JavaScript arrays (or a single number for a 0-d
 * array). Every level must be rectangular.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.u8, [[1, 2], [3, 4]]))
 * m.shape // [2, 2]
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const fromArray = <N extends DType.Name>(
  dtype: DType.DType<N>,
  values: Nested<DType.Value<N>>,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  Effect.suspend(() => {
    const { flat, shape } = core.flattenNested("NdArray.fromArray", values);
    return Effect.map(core.allocate("NdArray.fromArray", dtype, shape), (out) => {
      core.fill(out, flat);
      return out;
    });
  });

/**
 * An array over an existing typed array, sharing its memory (no copy). The
 * element type follows the typed array (`Uint8Array` is `u8`; pass `dtype`
 * to read one as `bool`), and the shape defaults to one axis.
 *
 * @example
 * ```ts
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const data = new Float32Array([1, 2, 3, 4, 5, 6])
 * const m = NdArray.fromTypedArray(data, { shape: [2, 3] })
 * data[5] = 60
 * NdArray.get(m, [1, 2]) // 60
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const fromTypedArray = (
  data: DType.AnyTypedArray,
  options?: {
    readonly shape?: ReadonlyArray<number>;
    readonly dtype?: DType.DType;
  },
): NdArray =>
  core.wrap(options?.dtype ?? DType.fromTypedArray(data), data, options?.shape ?? [data.length]);

/**
 * Evenly spaced values in `[start, stop)`, as NumPy's `arange`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * NdArray.toArray(Effect.runSync(NdArray.arange(DType.f64, 0, 1, 0.25))) // [0, 0.25, 0.5, 0.75]
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const arange = <N extends DType.Name>(
  dtype: DType.DType<N>,
  start: number,
  stop: number,
  step = 1,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  Effect.suspend(() => {
    if (!Number.isFinite(step) || step === 0) {
      throw new InvalidArgumentError({
        operation: "NdArray.arange",
        reason: `step must be finite and non-zero, got ${step}`,
      });
    }
    const largest = Math.max(0, Math.ceil((stop - start) / step));
    return Effect.map(core.allocate("NdArray.arange", dtype, [largest]), (out) => {
      core.arange(out, start, step);
      return out;
    });
  });

/**
 * `num` evenly spaced values from `start` to `stop` inclusive, as NumPy's
 * `linspace`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * NdArray.toArray(Effect.runSync(NdArray.linspace(DType.f64, 0, 1, 5))) // [0, 0.25, 0.5, 0.75, 1]
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const linspace = <N extends DType.Name>(
  dtype: DType.DType<N>,
  start: number,
  stop: number,
  num: number,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  Effect.map(core.allocate("NdArray.linspace", dtype, [num]), (out) => {
    core.arange(out, start, num > 1 ? (stop - start) / (num - 1) : 0);
    if (num > 1) out.data[num - 1] = stop;
    return out;
  });

/**
 * The `count` by `count` identity matrix.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * NdArray.toArray(Effect.runSync(NdArray.eye(DType.f64, 2))) // [[1, 0], [0, 1]]
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const eye = <N extends DType.Name>(
  dtype: DType.DType<N>,
  count: number,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  Effect.map(core.allocate("NdArray.eye", dtype, [count, count]), (out) => {
    Array.forEach(Array.range(0, count - 1), (index) => {
      if (count > 0) out.data[index * (count + 1)] = 1;
    });
    return out;
  });

/**
 * Returns an array's memory to its allocator, if it owns any (views and
 * wrapped typed arrays do not). The array and its views must not be used
 * afterwards.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * Effect.runSync(Effect.flatMap(NdArray.zeros(DType.f64, [8]), NdArray.free))
 * ```
 *
 * @category destructors
 * @since 0.6.0
 */
export const free: (self: NdArray) => Effect.Effect<void> = core.free;

// ---- copies ----

/**
 * A contiguous copy converted to `dtype`. Floats become integers by
 * truncation and wrap to the integer's width, as typed arrays convert;
 * anything non-zero becomes `true`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [1.7, -1.7, 300]))
 * NdArray.toArray(Effect.runSync(NdArray.astype(a, DType.u8))) // [1, 255, 44]
 * ```
 *
 * @category copies
 * @since 0.6.0
 */
export const astype = <N extends DType.Name>(
  self: NdArray,
  dtype: DType.DType<N>,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> => core.astype(self, dtype);

/**
 * A contiguous copy of the same element type.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.i32, [[1, 2], [3, 4]]))
 * const t = Effect.runSync(NdArray.copy(NdArray.transpose(m)))
 * NdArray.isContiguous(t) // true
 * ```
 *
 * @category copies
 * @since 0.6.0
 */
export const copy = <N extends DType.Name>(
  self: NdArray<N>,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  core.astype(self, self.dtype, "NdArray.copy");

/**
 * `self` when it is already row-major contiguous, else a contiguous copy.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const a = Effect.runSync(NdArray.zeros(DType.f64, [3]))
 * Effect.runSync(NdArray.ascontiguous(a)) === a // true
 * ```
 *
 * @category copies
 * @since 0.6.0
 */
export const ascontiguous = <N extends DType.Name>(
  self: NdArray<N>,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  isContiguous(self) ? Effect.succeed(self) : copy(self);

/**
 * The array with a new shape, holding the same elements in row-major order.
 * A view when the strides allow it (always, for a contiguous array), else a
 * copy. One axis may be `-1`, inferred from the others.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const a = Effect.runSync(NdArray.arange(DType.i32, 0, 6))
 * const m = Effect.runSync(NdArray.reshape(a, [2, -1]))
 * NdArray.toArray(m) // [[0, 1, 2], [3, 4, 5]]
 * ```
 *
 * @category views
 * @since 0.6.0
 */
export const reshape = <N extends DType.Name>(
  self: NdArray<N>,
  shape: ReadonlyArray<number>,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  Effect.suspend(() => {
    const target = core.resolveShape("NdArray.reshape", self.size, shape);
    return Option.match(core.reshapeStrides(self, target), {
      onSome: (strides) => Effect.succeed(core.view(self, target, strides, self.offset)),
      onNone: () => Effect.flatMap(copy(self), (ndArray) => reshape(ndArray, target)),
    });
  });

/**
 * The elements as one axis, in row-major order: a view when possible, as
 * {@link reshape}.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.f64, [[1, 2], [3, 4]]))
 * NdArray.toArray(Effect.runSync(NdArray.ravel(NdArray.transpose(m)))) // [1, 3, 2, 4]
 * ```
 *
 * @category views
 * @since 0.6.0
 */
export const ravel = <N extends DType.Name>(
  self: NdArray<N>,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> => reshape(self, [self.size]);

// ---- views ----

/**
 * NumPy's basic slicing: one selector per leading axis (the rest are kept
 * whole). The result shares memory with `self`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const a = Effect.runSync(NdArray.arange(DType.i32, 0, 10))
 * NdArray.toArray(NdArray.slice(a, [{ start: 1, stop: 8, step: 3 }])) // [1, 4, 7]
 * NdArray.toArray(NdArray.slice(a, [{ step: -4 }])) // [9, 5, 1]
 * ```
 *
 * @category views
 * @since 0.6.0
 */
export const slice: <N extends DType.Name>(
  self: NdArray<N>,
  selectors: ReadonlyArray<Selector>,
) => NdArray<N> = core.slice;

/**
 * The axes in another order (reversed by default), as a view.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const a = Effect.runSync(NdArray.zeros(DType.f64, [2, 3, 4]))
 * NdArray.transpose(a).shape // [4, 3, 2]
 * NdArray.transpose(a, [1, 0, 2]).shape // [3, 2, 4]
 * ```
 *
 * @category views
 * @since 0.6.0
 */
export const transpose: <N extends DType.Name>(
  self: NdArray<N>,
  axes?: ReadonlyArray<number>,
) => NdArray<N> = core.transpose;

/**
 * A view of `self` repeated to `shape` by NumPy's broadcasting rules: axes
 * are matched from the end, and an axis of length 1 (or a missing one)
 * stretches with stride 0.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const row = Effect.runSync(NdArray.fromArray(DType.f64, [1, 2, 3]))
 * NdArray.toArray(NdArray.broadcastTo(row, [2, 3])) // [[1, 2, 3], [1, 2, 3]]
 * ```
 *
 * @category views
 * @since 0.6.0
 */
export const broadcastTo: <N extends DType.Name>(
  self: NdArray<N>,
  shape: ReadonlyArray<number>,
) => NdArray<N> = core.broadcastTo;

/**
 * A view with a new axis of length 1 at `axis`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const v = Effect.runSync(NdArray.zeros(DType.f64, [3]))
 * NdArray.expandDims(v, 1).shape // [3, 1]
 * ```
 *
 * @category views
 * @since 0.6.0
 */
export const expandDims = <N extends DType.Name>(self: NdArray<N>, axis: number): NdArray<N> => {
  const at = core.normaliseAxis("NdArray.expandDims", axis, self.ndim + 1);
  return core.view(
    self,
    [...self.shape.slice(0, at), 1, ...self.shape.slice(at)],
    [...self.strides.slice(0, at), 0, ...self.strides.slice(at)],
    self.offset,
  );
};

/**
 * A view without the axes of length 1 (or just `axis`, which must have
 * length 1).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const a = Effect.runSync(NdArray.zeros(DType.f64, [1, 3, 1]))
 * NdArray.squeeze(a).shape // [3]
 * NdArray.squeeze(a, 0).shape // [3, 1]
 * ```
 *
 * @category views
 * @since 0.6.0
 */
export const squeeze = <N extends DType.Name>(self: NdArray<N>, axis?: number): NdArray<N> => {
  const drop =
    axis === undefined
      ? (_: number, index: number) => self.shape[index] === 1
      : (_: number, index: number) => index === at;
  const at = axis === undefined ? -1 : core.normaliseAxis("NdArray.squeeze", axis, self.ndim);
  if (at >= 0 && self.shape[at] !== 1) {
    throw new InvalidArgumentError({
      operation: "NdArray.squeeze",
      reason: `axis ${axis} has length ${self.shape[at]}, not 1`,
    });
  }
  return core.view(
    self,
    self.shape.filter((shapeEntry, index) => !drop(shapeEntry, index)),
    self.strides.filter((stride, index) => !drop(stride, index)),
    self.offset,
  );
};

// ---- elements ----

/**
 * The element at a full index (negative entries count from the end).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.f64, [[1, 2], [3, 4]]))
 * NdArray.get(m, [1, -1]) // 4
 * ```
 *
 * @category elements
 * @since 0.6.0
 */
export const get = <N extends DType.Name>(
  self: NdArray<N>,
  index: ReadonlyArray<number>,
): DType.Value<N> => core.getValue(self, index);

/**
 * Writes the element at a full index, in place (views share the write).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const m = Effect.runSync(NdArray.zeros(DType.bool, [2, 2]))
 * NdArray.set(m, [0, 1], true)
 * NdArray.toArray(m) // [[false, true], [false, false]]
 * ```
 *
 * @category elements
 * @since 0.6.0
 */
export const set = <N extends DType.Name>(
  self: NdArray<N>,
  index: ReadonlyArray<number>,
  value: DType.Value<N>,
): void => core.writeAt(self, core.offsetOf("NdArray.set", self, index), value);

/**
 * The elements as nested JavaScript arrays (a bare value for a 0-d array).
 *
 * @example
 * ```ts
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * NdArray.toArray(NdArray.fromTypedArray(new Int8Array([1, 2, 3, 4]), { shape: [2, 2] })) // [[1, 2], [3, 4]]
 * ```
 *
 * @category conversions
 * @since 0.6.0
 */
export const toArray = <N extends DType.Name>(self: NdArray<N>): Nested<DType.Value<N>> =>
  core.toNestedValues(self);

/**
 * The elements in row-major order as a flat JavaScript array.
 *
 * @example
 * ```ts
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const m = NdArray.fromTypedArray(new Int8Array([1, 2, 3, 4]), { shape: [2, 2] })
 * NdArray.toFlatArray(NdArray.transpose(m)) // [1, 3, 2, 4]
 * ```
 *
 * @category conversions
 * @since 0.6.0
 */
export const toFlatArray = <N extends DType.Name>(self: NdArray<N>): Array<DType.Value<N>> =>
  core.toFlatValues(self);

/**
 * The elements in row-major order as a typed array: a view of `data` when
 * the array is contiguous, else a new typed array on the JavaScript heap.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const a = Effect.runSync(NdArray.arange(DType.f32, 0, 4))
 * NdArray.toTypedArray(a) // Float32Array [0, 1, 2, 3]
 * ```
 *
 * @category conversions
 * @since 0.6.0
 */
export const toTypedArray = <N extends DType.Name>(self: NdArray<N>): DType.ArrayOf<N> => {
  if (isContiguous(self)) {
    return core.contiguousData(self);
  }
  const out = core.wrap(self.dtype, core.heapArray(self.dtype, self.size), self.shape);
  core.copyInto(self, out);
  return out.data;
};

/**
 * Whether the elements lie in row-major order with no gaps.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const m = Effect.runSync(NdArray.zeros(DType.f64, [2, 3]))
 * NdArray.isContiguous(m) // true
 * NdArray.isContiguous(NdArray.transpose(m)) // false
 * ```
 *
 * @category guards
 * @since 0.6.0
 */
export const isContiguous = (self: NdArray): boolean => core.isContiguous(self.shape, self.strides);

/**
 * Whether two arrays have the same shape and equal elements, whatever their
 * element types and strides. `NaN` equals nothing.
 *
 * @example
 * ```ts
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * NdArray.equals(
 *   NdArray.fromTypedArray(new Int32Array([1, 2])),
 *   NdArray.fromTypedArray(new Float64Array([1, 2])),
 * ) // true
 * ```
 *
 * @category equivalence
 * @since 0.6.0
 */
export const equals: (self: NdArray, that: NdArray) => boolean = core.equals;

// ---- indexing ----

/**
 * The elements at `indices` along `axis` (flattened first when `axis` is
 * not given), as NumPy's `take`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.f64, [[1, 2], [3, 4], [5, 6]]))
 * NdArray.toArray(Effect.runSync(NdArray.take(m, [2, 0], { axis: 0 }))) // [[5, 6], [1, 2]]
 * NdArray.toArray(Effect.runSync(NdArray.take(m, [-1]))) // [6]
 * ```
 *
 * @category indexing
 * @since 0.6.0
 */
export const take = <N extends DType.Name>(
  self: NdArray<N>,
  indices: ReadonlyArray<number>,
  options?: { readonly axis?: number },
): Effect.Effect<NdArray<N>, Allocator.AllocationError> => {
  const at = options?.axis;
  return at === undefined
    ? Effect.flatMap(ravel(self), (flat) => take(flat, indices, { axis: 0 }))
    : Effect.suspend(() => {
        const axis = core.normaliseAxis("NdArray.take", at, self.ndim);
        const shape = self.shape.map((shapeEntry, index) =>
          index === axis ? indices.length : shapeEntry,
        );
        return Effect.map(core.allocate("NdArray.take", self.dtype, shape), (out) => {
          core.takeAxis(self, indices, axis, out);
          return out;
        });
      });
};

/**
 * Elements of `item` where `condition` holds and of `other` elsewhere, all three
 * broadcast together, as NumPy's `where`. The result's element type is
 * `promote(x, y)`; a number operand takes the other's type.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const c = Effect.runSync(NdArray.fromArray(DType.bool, [true, false, true]))
 * const x = Effect.runSync(NdArray.fromArray(DType.f64, [1, 2, 3]))
 * NdArray.toArray(Effect.runSync(NdArray.where(c, x, 0))) // [1, 0, 3]
 * ```
 *
 * @category indexing
 * @since 0.6.0
 */
export const where = (
  condition: NdArray<"bool">,
  item: NdArray | number,
  other: NdArray | number,
): Effect.Effect<NdArray, Allocator.AllocationError> =>
  Effect.suspend(() => {
    const dtype = core.whereType(item, other);
    const shapes = [
      condition.shape,
      ...[item, other].filter(core.isNdArray).map((ndArray) => ndArray.shape),
    ];
    const shape = core.broadcastShapes("NdArray.where", shapes);
    const operand = (value: NdArray | number) =>
      core.isNdArray(value) ? core.ensure(value, dtype) : Effect.succeed(core.scalar(dtype, value));
    return Effect.flatMap(
      Effect.all([operand(item), operand(other), core.allocate("NdArray.where", dtype, shape)], {
        concurrency: 1,
      }),
      ([firstNdArray, secondNdArray, out]) =>
        Effect.sync(() => {
          core.runWhere(condition, firstNdArray, secondNdArray, out);
          return out;
        }),
    );
  });

/**
 * The indices that sort `self` along `axis` (the last by default), stably,
 * with `NaN` last, as NumPy's `argsort(kind="stable")`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const a = Effect.runSync(NdArray.fromArray(DType.f64, [3, 1, NaN, 2, 1]))
 * NdArray.toArray(Effect.runSync(NdArray.argsort(a))) // [1, 4, 3, 0, 2]
 * ```
 *
 * @category sorting
 * @since 0.6.0
 */
export const argsort = (
  self: NdArray,
  options?: { readonly axis?: number },
): Effect.Effect<NdArray<"i32">, Allocator.AllocationError> =>
  Effect.suspend(() => {
    if (self.ndim === 0) {
      throw new InvalidArgumentError({
        operation: "NdArray.argsort",
        reason: "a 0-d array has no axis to sort",
      });
    }
    const axis = core.normaliseAxis("NdArray.argsort", options?.axis ?? -1, self.ndim);
    return Effect.map(core.allocate("NdArray.argsort", DType.i32, self.shape), (out) => {
      core.argsortAxis(self, axis, out);
      return out;
    });
  });

/**
 * A sorted copy along `axis` (the last by default), `NaN` last.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const m = Effect.runSync(NdArray.fromArray(DType.i32, [[3, 1, 2], [9, 8, 7]]))
 * NdArray.toArray(Effect.runSync(NdArray.sort(m))) // [[1, 2, 3], [7, 8, 9]]
 * ```
 *
 * @category sorting
 * @since 0.6.0
 */
export const sort = <N extends DType.Name>(
  self: NdArray<N>,
  options?: { readonly axis?: number },
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  Effect.flatMap(argsort(self, options), (order) => {
    const axis = core.normaliseAxis("NdArray.sort", options?.axis ?? -1, self.ndim);
    return takeAlong(self, order, axis);
  });

/** `out[..., i, ...] = self[..., order[..., i, ...], ...]` along `axis`. */
const takeAlong = <N extends DType.Name>(
  self: NdArray<N>,
  order: NdArray<"i32">,
  axis: number,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  Effect.map(core.allocate("NdArray.sort", self.dtype, self.shape), (out) => {
    core.takeAlongAxis(self, order, axis, out);
    return out;
  });
