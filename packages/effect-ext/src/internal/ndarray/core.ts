/** The `NdArray` representation and the loops behind `NdArray` and `Ufunc`. @internal */
import * as Effect from "effect/Effect";
import { format } from "effect/Formatter";
import { NodeInspectSymbol } from "effect/Inspectable";
import * as Option from "effect/Option";
import { pipeArguments } from "effect/Pipeable";
import * as Allocator from "../../Allocator.ts";
import * as DType from "../../DType.ts";
import type { NdArray } from "../../NdArray.ts";
import { IndexOutOfBoundsError, InvalidArgumentError } from "../../Panic.ts";
import {
  broadcastShapes,
  broadcastStrides,
  contiguousStrides,
  forEachRow,
  isContiguous,
  sizeOf,
  type Strided,
} from "./iterate.ts";
import * as K from "./kernels.ts";
import { argsortInto } from "./sort.ts";

/** @internal */
export const TypeId = "~effect-ext/NdArray" as const;

/** @internal */
export type { NdArray };

/** Who owns an array's memory, when an allocator does. */
interface Owner {
  readonly allocator: Allocator.Allocator;
  readonly block: Allocator.Block;
}

class Impl<N extends DType.Name> implements NdArray<N> {
  readonly [TypeId] = TypeId;
  readonly size: number;
  readonly dtype: DType.DType<N>;
  readonly shape: ReadonlyArray<number>;
  readonly strides: ReadonlyArray<number>;
  readonly offset: number;
  readonly data: DType.ArrayOf<N>;
  readonly owner: Option.Option<Owner>;
  constructor(
    dtype: DType.DType<N>,
    shape: ReadonlyArray<number>,
    strides: ReadonlyArray<number>,
    offset: number,
    data: DType.ArrayOf<N>,
    owner: Option.Option<Owner>,
  ) {
    this.dtype = dtype;
    this.shape = shape;
    this.strides = strides;
    this.offset = offset;
    this.data = data;
    this.owner = owner;
    this.size = sizeOf(shape);
  }
  get ndim(): number {
    return this.shape.length;
  }
  pipe() {
    return pipeArguments(this, arguments);
  }
  toJSON(): ReturnType<NdArray<N>["toJSON"]> {
    return {
      _id: "NdArray" as const,
      dtype: this.dtype.name,
      shape: this.shape,
      values: toNestedValues<N>(this),
    };
  }
  toString(): string {
    return format(this.toJSON());
  }
  [NodeInspectSymbol](): unknown {
    return this.toJSON();
  }
}

/** @internal */
export const isNdArray = (input: unknown): input is NdArray =>
  typeof input === "object" && input !== null && TypeId in input;

/** @internal */
export const view = <N extends DType.Name>(
  base: NdArray<N>,
  shape: ReadonlyArray<number>,
  strides: ReadonlyArray<number>,
  offset: number,
): NdArray<N> => new Impl(base.dtype, shape, strides, offset, base.data, Option.none());

/** The kernel family an element type runs on: `bool` is stored, and computed, as `u8`. @internal */
export const kindOf = (dtype: DType.DType): K.Kind => (dtype.name === "bool" ? "u8" : dtype.name);

const checkShape = (operation: string, shape: ReadonlyArray<number>) => {
  for (const count of shape) {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new InvalidArgumentError({
        operation,
        reason: `shape [${shape.join(", ")}] must hold non-negative integers`,
      });
    }
  }
};

/** A zeroed contiguous array from the current `Allocator`. @internal */
export const allocate = <N extends DType.Name>(
  operation: string,
  dtype: DType.DType<N>,
  shape: ReadonlyArray<number>,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  Effect.flatMap(Effect.service(Allocator.Allocator), (allocator) =>
    Effect.suspend(() => {
      checkShape(operation, shape);
      const size = sizeOf(shape);
      return Effect.map(
        Effect.fromResult(allocator.allocate(size * dtype.size, dtype.size)),
        (block) =>
          new Impl(
            dtype,
            [...shape],
            contiguousStrides(shape),
            0,
            new dtype.TypedArray(block.buffer, block.byteOffset, size),
            Option.some({ allocator, block }),
          ),
      );
    }),
  );

/** @internal */
export const free = (self: NdArray): Effect.Effect<void> =>
  Effect.sync(() => {
    const owner = (self as Impl<DType.Name>).owner;
    if (Option.isSome(owner)) owner.value.allocator.deallocate(owner.value.block);
  });

/** Wraps a typed array, sharing its memory. @internal */
export const wrap = <N extends DType.Name>(
  dtype: DType.DType<N>,
  data: DType.ArrayOf<N>,
  shape: ReadonlyArray<number>,
): NdArray<N> => {
  checkShape("NdArray.fromTypedArray", shape);
  if (sizeOf(shape) !== data.length) {
    throw new InvalidArgumentError({
      operation: "NdArray.fromTypedArray",
      reason: `shape [${shape.join(", ")}] does not hold ${data.length} elements`,
    });
  }
  return new Impl(dtype, [...shape], contiguousStrides(shape), 0, data, Option.none());
};

// ---- element access ----

const normaliseIndex = (index: number, length: number): number => {
  const sum = index < 0 ? index + length : index;
  if (!Number.isInteger(sum) || sum < 0 || sum >= length) {
    throw new IndexOutOfBoundsError({ type: "NdArray", index, length });
  }
  return sum;
};

/** The element offset of a full index (negative entries count from the end). @internal */
export const offsetOf = (
  operation: string,
  self: NdArray,
  index: ReadonlyArray<number>,
): number => {
  if (index.length !== self.ndim) {
    throw new InvalidArgumentError({
      operation,
      reason: `index of ${index.length} axes for an array of ${self.ndim}`,
    });
  }
  let offset = self.offset;
  for (let axis = 0; axis < index.length; axis++) {
    offset += normaliseIndex(index[axis], self.shape[axis]) * self.strides[axis];
  }
  return offset;
};

/** @internal */
export const readAt = (self: NdArray, offset: number): number | boolean =>
  self.dtype.name === "bool" ? self.data[offset] !== 0 : self.data[offset];

/** @internal */
export const writeAt = (self: NdArray, offset: number, value: number | boolean): void => {
  self.data[offset] = typeof value === "boolean" ? (value ? 1 : 0) : value;
};

/** The element at a full index, as its JavaScript value. @internal */
export const getValue = <N extends DType.Name>(
  self: NdArray<N>,
  index: ReadonlyArray<number>,
): DType.Value<N> => readAt(self, offsetOf("NdArray.get", self, index)) as DType.Value<N>;

/** @internal */
export const toFlatValues = <N extends DType.Name>(self: NdArray<N>): Array<DType.Value<N>> =>
  toFlat(self) as Array<DType.Value<N>>;

/** Nested JavaScript arrays of values, one level per axis. @internal */
export type Nested<A> = A | ReadonlyArray<Nested<A>>;

/** @internal */
export const toNestedValues = <N extends DType.Name>(self: NdArray<N>): Nested<DType.Value<N>> =>
  toNested(self) as Nested<DType.Value<N>>;

/** The elements of a contiguous array, as a view of its data. @internal */
export const contiguousData = <N extends DType.Name>(self: NdArray<N>): DType.ArrayOf<N> =>
  self.data.subarray(self.offset, self.offset + self.size) as DType.ArrayOf<N>;

/** The element type `where` (and binary functions) give two operands: promoted, a number taking the array's type when it can. @internal */
export const whereType = (left: NdArray | number, right: NdArray | number): DType.DType => {
  if (isNdArray(left) && isNdArray(right)) return DType.promote(left.dtype, right.dtype);
  if (isNdArray(left)) return typeWithNumber(left.dtype, right as number);
  if (isNdArray(right)) return typeWithNumber(right.dtype, left);
  return DType.f64;
};

/** An array's element type combined with a plain number: a float unless the number is an integer. @internal */
export const typeWithNumber = (dtype: DType.DType, value: number): DType.DType => {
  if (dtype.kind === "float") return dtype;
  if (!Number.isInteger(value)) return DType.f64;
  return dtype.name === "bool" ? DType.i32 : dtype;
};

/** Elements in row-major order. @internal */
export const toFlat = (self: NdArray): Array<number | boolean> => {
  const out: Array<number | boolean> = [];
  forEachRow(self.shape, [self], (count, offsets, inner) => {
    let offset = offsets[0];
    const innerEntry = inner[0];
    for (let index = 0; index < count; index++, offset += innerEntry)
      out.push(readAt(self, offset));
  });
  return out;
};

/** Nested arrays, one level per axis. @internal */
export const toNested = (self: NdArray): unknown => {
  const flat = toFlat(self);
  if (self.ndim === 0) return flat[0];
  let level: Array<unknown> = flat;
  for (let axis = self.ndim - 1; axis > 0; axis--) {
    const shapeEntry = self.shape[axis];
    const next: Array<unknown> = [];
    for (let index = 0; index < level.length; index += shapeEntry)
      next.push(level.slice(index, index + shapeEntry));
    level = next;
  }
  return level;
};

/** The shape of nested arrays and their leaves, row-major, or a panic. @internal */
export const flattenNested = (
  operation: string,
  values: unknown,
): { readonly shape: Array<number>; readonly flat: Array<number | boolean> } => {
  const shape: Array<number> = [];
  let probe: unknown = values;
  while (Array.isArray(probe)) {
    shape.push(probe.length);
    probe = probe[0];
  }
  const flat: Array<number | boolean> = [];
  const walk = (value: unknown, depth: number) => {
    if (depth === shape.length) {
      if (typeof value !== "number" && typeof value !== "boolean") {
        throw new InvalidArgumentError({
          operation,
          reason: `expected a number, got ${String(value)}`,
        });
      }
      flat.push(value);
      return;
    }
    if (!Array.isArray(value) || value.length !== shape[depth]) {
      throw new InvalidArgumentError({ operation, reason: "nested arrays are ragged" });
    }
    for (const item of value) walk(item, depth + 1);
  };
  walk(values, 0);
  return { shape, flat };
};

/** Writes `flat` into a fresh contiguous array. @internal */
export const fill = (self: NdArray, flat: ReadonlyArray<number | boolean>): void => {
  for (let index = 0; index < flat.length; index++) writeAt(self, index, flat[index]);
};

// ---- views ----

/** An axis selector: an index (dropping the axis) or a range. @internal */
export type Selector =
  | number
  | {
      readonly start?: number;
      readonly stop?: number;
      readonly step?: number;
    };

const clampBound = (value: number, length: number, step: number): number => {
  const sum = value < 0 ? value + length : value;
  return step > 0 ? Math.min(Math.max(sum, 0), length) : Math.min(Math.max(sum, -1), length - 1);
};

/** The first index, step and length one range selector picks from an axis of `length`. */
const sliceRange = (
  sel: Exclude<Selector, number>,
  length: number,
): { readonly start: number; readonly step: number; readonly n: number } => {
  const step = sel.step ?? 1;
  if (!Number.isInteger(step) || step === 0) {
    throw new InvalidArgumentError({
      operation: "NdArray.slice",
      reason: `step must be a non-zero integer, got ${step}`,
    });
  }
  const start =
    sel.start === undefined ? (step > 0 ? 0 : length - 1) : clampBound(sel.start, length, step);
  const stop =
    sel.stop === undefined ? (step > 0 ? length : -1) : clampBound(sel.stop, length, step);
  return { start, step, n: Math.max(0, Math.ceil((stop - start) / step)) };
};

/** NumPy basic slicing. @internal */
export const slice = <N extends DType.Name>(
  self: NdArray<N>,
  selectors: ReadonlyArray<Selector>,
): NdArray<N> => {
  if (selectors.length > self.ndim) {
    throw new InvalidArgumentError({
      operation: "NdArray.slice",
      reason: `${selectors.length} selectors for an array of ${self.ndim} axes`,
    });
  }
  let offset = self.offset;
  const shape: Array<number> = [];
  const strides: Array<number> = [];
  for (let axis = 0; axis < self.ndim; axis++) {
    const length = self.shape[axis];
    const stride = self.strides[axis];
    const sel = axis < selectors.length ? selectors[axis] : {};
    if (typeof sel === "number") {
      offset += normaliseIndex(sel, length) * stride;
      continue;
    }
    const { start, step, n: count } = sliceRange(sel, length);
    if (count > 0) offset += start * stride;
    shape.push(count);
    strides.push(stride * step);
  }
  return view(self, shape, strides, offset);
};

/** @internal */
export const transpose = <N extends DType.Name>(
  self: NdArray<N>,
  axes?: ReadonlyArray<number>,
): NdArray<N> => {
  const order = axes ?? self.shape.map((_, index) => self.ndim - 1 - index);
  const seen = new Set<number>();
  for (const amount of order) {
    if (!Number.isInteger(amount) || amount < 0 || amount >= self.ndim || seen.has(amount)) {
      throw new InvalidArgumentError({
        operation: "NdArray.transpose",
        reason: `[${order.join(", ")}] is not a permutation of ${self.ndim} axes`,
      });
    }
    seen.add(amount);
  }
  if (order.length !== self.ndim) {
    throw new InvalidArgumentError({
      operation: "NdArray.transpose",
      reason: `[${order.join(", ")}] is not a permutation of ${self.ndim} axes`,
    });
  }
  return view(
    self,
    order.map((amount) => self.shape[amount]),
    order.map((amount) => self.strides[amount]),
    self.offset,
  );
};

/** Resolves one `-1` in a target shape. @internal */
export const resolveShape = (
  operation: string,
  size: number,
  shape: ReadonlyArray<number>,
): Array<number> => {
  const unknown = shape.filter((count) => count === -1).length;
  if (unknown > 1)
    throw new InvalidArgumentError({ operation, reason: "at most one axis may be -1" });
  const known = sizeOf(shape.filter((count) => count !== -1));
  const out = shape.map((count) => (count === -1 ? (known === 0 ? 0 : size / known) : count));
  checkShape(operation, out);
  if (sizeOf(out) !== size) {
    throw new InvalidArgumentError({
      operation,
      reason: `cannot reshape ${size} elements into [${shape.join(", ")}]`,
    });
  }
  return out;
};

/** Whether old axes `from` up to `to` (exclusive) step through memory as one run. */
const runIsContiguous = (
  shape: ReadonlyArray<number>,
  strides: ReadonlyArray<number>,
  from: number,
  to: number,
): boolean => {
  for (let position = from; position < to - 1; position++) {
    if (strides[position] !== shape[position + 1] * strides[position + 1]) return false;
  }
  return true;
};

/** Strides for viewing `self` as `shape` without copying, or none. NumPy's `_attempt_nocopy_reshape`. @internal */
export const reshapeStrides = (
  self: NdArray,
  shape: ReadonlyArray<number>,
): Option.Option<Array<number>> => {
  if (isContiguous(self.shape, self.strides)) return Option.some(contiguousStrides(shape));
  // Walk the old and new axes in groups of equal size; each old group must be contiguous.
  const oldShape: Array<number> = [];
  const oldStrides: Array<number> = [];
  self.shape.forEach((shapeEntry, index) => {
    if (shapeEntry !== 1) {
      oldShape.push(shapeEntry);
      oldStrides.push(self.strides[index]);
    }
  });
  const newStrides = new Array<number>(shape.length).fill(0);
  let oi = 0;
  let oj = 1;
  let ni = 0;
  let nj = 1;
  while (ni < shape.length && oi < oldShape.length) {
    let np = shape[ni];
    let op = oldShape[oi];
    while (np !== op) {
      if (np < op) np *= shape[nj++];
      else op *= oldShape[oj++];
    }
    if (!runIsContiguous(oldShape, oldStrides, oi, oj)) return Option.none();
    newStrides[nj - 1] = oldStrides[oj - 1]!;
    for (let position = nj - 1; position > ni; position--)
      newStrides[position - 1] = newStrides[position] * shape[position];
    ni = nj++;
    oi = oj++;
  }
  // Trailing size-1 axes.
  for (let position = ni; position < shape.length; position++) newStrides[position] = 1;
  return Option.some(newStrides);
};

/** @internal */
export const broadcastTo = <N extends DType.Name>(
  self: NdArray<N>,
  shape: ReadonlyArray<number>,
): NdArray<N> => {
  const target = broadcastShapes("NdArray.broadcastTo", [self.shape, shape]);
  if (target.length !== shape.length || target.some((count, index) => count !== shape[index])) {
    throw new InvalidArgumentError({
      operation: "NdArray.broadcastTo",
      reason: `[${self.shape.join(", ")}] does not broadcast to [${shape.join(", ")}]`,
    });
  }
  return view(self, [...shape], broadcastStrides(self.shape, self.strides, shape), self.offset);
};

// ---- copying ----

/** The kernel family a cast writes with. */
const castTarget = (dtype: DType.DType): K.Kind | "bool" =>
  dtype.name === "bool" ? "bool" : dtype.name;

type LooseCast = (
  n: number,
  a: K.AnyArray,
  ao: number,
  as: number,
  o: K.AnyArray,
  oo: number,
  os: number,
) => void;

/** Copies `from` (broadcast to `to`'s shape) into `to`, converting the element type. @internal */
export const copyInto = (from: NdArray, to: NdArray): void => {
  const fromStrides = broadcastStrides(from.shape, from.strides, to.shape);
  const kernel = K.cast[kindOf(from.dtype)][castTarget(to.dtype)] as LooseCast;
  forEachRow(
    to.shape,
    [{ offset: from.offset, strides: fromStrides }, to],
    (count, output, source) =>
      kernel(count, from.data, output[0], source[0], to.data, output[1], source[1]),
  );
};

/** A fresh contiguous copy, converted to `dtype`. @internal */
export const astype = <N extends DType.Name>(
  self: NdArray,
  dtype: DType.DType<N>,
  operation = "NdArray.astype",
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  Effect.map(allocate(operation, dtype, self.shape), (out) => {
    copyInto(self, out);
    return out;
  });

/** `self` if it is already contiguous with this element type, else a converted copy. @internal */
export const ensure = <N extends DType.Name>(
  self: NdArray,
  dtype: DType.DType<N>,
): Effect.Effect<NdArray<N>, Allocator.AllocationError> =>
  self.dtype === (dtype as DType.DType) ? Effect.succeed(self as NdArray<N>) : astype(self, dtype);

/** @internal */
export const arange = (out: NdArray, start: number, step: number): void => {
  const kernel = K.arange[kindOf(out.dtype)] as (
    n: number,
    o: K.AnyArray,
    oo: number,
    os: number,
    start: number,
    step: number,
  ) => void;
  kernel(out.size, out.data, 0, 1, start, step);
};

// ---- element-wise ----

/** A typed array of `count` elements on the JavaScript heap. @internal */
export const heapArray = <N extends DType.Name>(
  dtype: DType.DType<N>,
  count: number,
): DType.ArrayOf<N> => new dtype.TypedArray(new ArrayBuffer(count * dtype.size), 0, count);

/** A scalar operand as a 0-d array of `dtype` (stride 0 everywhere once broadcast). @internal */
export const scalar = <N extends DType.Name>(
  dtype: DType.DType<N>,
  value: number | boolean,
): NdArray<N> => {
  const data = heapArray(dtype, 1);
  data[0] = typeof value === "boolean" ? (value ? 1 : 0) : value;
  return new Impl(dtype, [], [], 0, data, Option.none());
};

type LooseBinary = (
  n: number,
  a: K.AnyArray,
  ao: number,
  as: number,
  b: K.AnyArray,
  bo: number,
  bs: number,
  o: K.AnyArray,
  oo: number,
  os: number,
) => void;

/** Runs a binary kernel over broadcast operands into `out`. @internal */
export const runBinary = (
  table: { readonly [k in K.Kind]?: unknown },
  kind: K.Kind,
  firstNdArray: NdArray,
  secondNdArray: NdArray,
  out: NdArray,
): void => {
  const kernel = table[kind] as LooseBinary;
  const ops: Array<Strided> = [
    {
      offset: firstNdArray.offset,
      strides: broadcastStrides(firstNdArray.shape, firstNdArray.strides, out.shape),
    },
    {
      offset: secondNdArray.offset,
      strides: broadcastStrides(secondNdArray.shape, secondNdArray.strides, out.shape),
    },
    out,
  ];
  forEachRow(out.shape, ops, (count, output, source) =>
    kernel(
      count,
      firstNdArray.data,
      output[0],
      source[0],
      secondNdArray.data,
      output[1],
      source[1],
      out.data,
      output[2],
      source[2],
    ),
  );
};

type LooseUnary = (
  n: number,
  a: K.AnyArray,
  ao: number,
  as: number,
  o: K.AnyArray,
  oo: number,
  os: number,
  ...extra: Array<number>
) => void;

/** Runs a unary kernel from `ndArray` into `out` (same shape). @internal */
export const runUnary = (
  table: { readonly [k in K.Kind]?: unknown },
  kind: K.Kind,
  ndArray: NdArray,
  out: NdArray,
  ...extra: Array<number>
): void => {
  const kernel = table[kind] as LooseUnary;
  forEachRow(
    out.shape,
    [
      {
        offset: ndArray.offset,
        strides: broadcastStrides(ndArray.shape, ndArray.strides, out.shape),
      },
      out,
    ],
    (count, output, source) =>
      kernel(count, ndArray.data, output[0], source[0], out.data, output[1], source[1], ...extra),
  );
};

/** @internal */
export const runWhere = (
  cond: NdArray<"bool">,
  firstNdArray: NdArray,
  secondNdArray: NdArray,
  out: NdArray,
): void => {
  const kernel = K.where[kindOf(out.dtype)] as (
    n: number,
    c: Uint8Array,
    co: number,
    cs: number,
    a: K.AnyArray,
    ao: number,
    as: number,
    b: K.AnyArray,
    bo: number,
    bs: number,
    o: K.AnyArray,
    oo: number,
    os: number,
  ) => void;
  const ops: Array<Strided> = [cond, firstNdArray, secondNdArray].map((ndArray) => ({
    offset: ndArray.offset,
    strides: broadcastStrides(ndArray.shape, ndArray.strides, out.shape),
  }));
  ops.push(out);
  forEachRow(out.shape, ops, (count, output, source) =>
    kernel(
      count,
      cond.data,
      output[0],
      source[0],
      firstNdArray.data,
      output[1],
      source[1],
      secondNdArray.data,
      output[2],
      source[2],
      out.data,
      output[3],
      source[3],
    ),
  );
};

// ---- reductions ----

type LooseReduce = (n: number, a: K.AnyArray, ao: number, as: number) => number;

/** Normalises an axis (negative counts from the end). @internal */
export const normaliseAxis = (operation: string, axis: number, ndim: number): number => {
  const sum = axis < 0 ? axis + ndim : axis;
  if (!Number.isInteger(sum) || sum < 0 || sum >= ndim) {
    throw new InvalidArgumentError({
      operation,
      reason: `axis ${axis} is out of range for ${ndim} axes`,
    });
  }
  return sum;
};

/** A reduction over every element: rows reduced, then the row results combined. @internal */
export const reduceAll = (
  table: { readonly [k in K.Kind]: unknown },
  self: NdArray,
  combine: (acc: number, x: number) => number,
  initial: number,
): number => {
  const kernel = table[kindOf(self.dtype)] as LooseReduce;
  let acc = initial;
  let first = true;
  forEachRow(self.shape, [self], (count, output, source) => {
    const kernelValue = kernel(count, self.data, output[0], source[0]);
    acc = first ? kernelValue : combine(acc, kernelValue);
    first = false;
  });
  return acc;
};

/** Multiplies a float array by `position` in place. @internal */
export const scaleInPlace = (self: NdArray, position: number): void => {
  forEachRow(self.shape, [self], (count, output, source) => {
    let index = output[0];
    for (let innerIndex = 0; innerIndex < count; innerIndex++, index += source[0])
      self.data[index] = self.data[index] * position;
  });
};

/**
 * The row-major position of the first extreme over every element, from a
 * per-row arg kernel: the first `NaN` wins, else the first strictly better.
 *
 * @internal
 */
export const argExtremeAll = (
  table: { readonly [k in K.Kind]: unknown },
  self: NdArray,
  better: (x: number, best: number) => boolean,
): number => {
  const kernel = table[kindOf(self.dtype)] as LooseReduce;
  let best = Number.NaN;
  let at = -1;
  let start = 0;
  let done = false;
  forEachRow(self.shape, [self], (count, output, source) => {
    if (done) return;
    const index = kernel(count, self.data, output[0], source[0]);
    const datum = self.data[output[0] + index * source[0]];
    if (datum !== datum) {
      at = start + index;
      done = true;
    } else if (at < 0 || better(datum, best)) {
      best = datum;
      at = start + index;
    }
    start += count;
  });
  return at;
};

/** The sum of every element, pairwise along contiguous runs. @internal */
export const sumAll = (self: NdArray): number =>
  self.size === 0 ? 0 : reduceAll(K.sum, self, (left, right) => left + right, 0);

/** `x`'s offset and strides without `axis`. */
const dropAxis = (ndArray: NdArray, axis: number): Strided => ({
  offset: ndArray.offset,
  strides: ndArray.strides.filter((_, index) => index !== axis),
});

/** Calls `transform` with the offset of each 1-d lane along `axis`, in `self` and in `out`. */
const forEachLane = (
  self: NdArray,
  axis: number,
  out: Strided,
  transform: (ai: number, oi: number) => void,
): void => {
  forEachRow(
    self.shape.filter((_, index) => index !== axis),
    [dropAxis(self, axis), out],
    (size, output, source) => {
      let ai = output[0];
      let oi = output[1];
      for (let index = 0; index < size; index++, ai += source[0], oi += source[1])
        transform(ai, oi);
    },
  );
};

/**
 * Applies a 1-d reduction along `axis`, writing one value per remaining
 * position into `out` (whose shape is `self.shape` without `axis`).
 *
 * @internal
 */
export const reduceAxis = (
  table: { readonly [k in K.Kind]: unknown },
  self: NdArray,
  axis: number,
  out: NdArray,
): void => {
  const kernel = table[kindOf(self.dtype)] as LooseReduce;
  const shapeEntry = self.shape[axis];
  const stride = self.strides[axis];
  forEachLane(self, axis, out, (ai, oi) => {
    out.data[oi] = kernel(shapeEntry, self.data, ai, stride);
  });
};

/** A cumulative sum along `axis` into `out` (same shape). @internal */
export const cumsumAxis = (self: NdArray, axis: number, out: NdArray): void => {
  const kernel = K.cumsum[kindOf(self.dtype)] as (
    n: number,
    a: K.AnyArray,
    ao: number,
    as: number,
    o: K.AnyArray,
    oo: number,
    os: number,
  ) => void;
  const shapeEntry = self.shape[axis];
  forEachLane(self, axis, dropAxis(out, axis), (ai, oi) =>
    kernel(shapeEntry, self.data, ai, self.strides[axis], out.data, oi, out.strides[axis]),
  );
};

/** Stable `argsort` along `axis` into `out` (an `i32` array of the same shape). @internal */
export const argsortAxis = (self: NdArray, axis: number, out: NdArray<"i32">): void => {
  const shapeEntry = self.shape[axis];
  const keys = new Float64Array(shapeEntry);
  const index = new Uint32Array(shapeEntry);
  const scratch = new Uint32Array(shapeEntry);
  const castKeys = K.cast[kindOf(self.dtype)].f64 as LooseCast;
  forEachLane(self, axis, dropAxis(out, axis), (ai, oi) => {
    castKeys(shapeEntry, self.data, ai, self.strides[axis], keys, 0, 1);
    argsortInto(keys, index, scratch);
    for (let position = 0; position < shapeEntry; position++)
      out.data[oi + position * out.strides[axis]] = index[position]!;
  });
};

/** `out[..., i, ...] = self[..., order[..., i, ...], ...]` along `axis`. @internal */
export const takeAlongAxis = (self: NdArray, order: NdArray, axis: number, out: NdArray): void => {
  const shapeEntry = self.shape[axis];
  const ss = self.strides[axis];
  const os = order.strides[axis];
  const ts = out.strides[axis];
  forEachRow(
    self.shape.filter((_, index) => index !== axis),
    [dropAxis(self, axis), dropAxis(order, axis), dropAxis(out, axis)],
    (size, output, source) => {
      let ai = output[0];
      let oi = output[1];
      let ti = output[2];
      for (
        let radius = 0;
        radius < size;
        radius++, ai += source[0], oi += source[1], ti += source[2]
      ) {
        for (let index = 0; index < shapeEntry; index++)
          out.data[ti + index * ts] = self.data[ai + order.data[oi + index * os] * ss]!;
      }
    },
  );
};

/** Copies `self[..., indices[j], ...]` along `axis` into `out[..., j, ...]`. @internal */
export const takeAxis = (
  self: NdArray,
  indices: ReadonlyArray<number>,
  axis: number,
  out: NdArray,
): void => {
  const length = self.shape[axis];
  for (let innerIndex = 0; innerIndex < indices.length; innerIndex++) {
    const index = normaliseIndex(indices[innerIndex], length);
    const pick = (ndArray: NdArray, at: number) =>
      view(
        ndArray,
        ndArray.shape.filter((_, position) => position !== axis),
        ndArray.strides.filter((_, position) => position !== axis),
        ndArray.offset + at * ndArray.strides[axis],
      );
    copyInto(pick(self, index), pick(out, innerIndex));
  }
};

/** Whether two arrays have the same shape and equal elements (NaN unequal). @internal */
export const equals = (left: NdArray, right: NdArray): boolean => {
  if (
    left.ndim !== right.ndim ||
    left.shape.some((shapeEntry, index) => shapeEntry !== right.shape[index])
  )
    return false;
  const firstFlat = toFlat(left);
  const secondFlat = toFlat(right);
  for (let index = 0; index < firstFlat.length; index++)
    if (Number(firstFlat[index]) !== Number(secondFlat[index])) return false;
  return true;
};

/** NumPy's `allclose`: `|a - b| <= atol + rtol * |b|` everywhere, after broadcasting. @internal */
export const allClose = (
  firstNdArray: NdArray,
  secondNdArray: NdArray,
  rtol: number,
  atol: number,
  equalNan: boolean,
): boolean => {
  const shape = broadcastShapes("Ufunc.allClose", [firstNdArray.shape, secondNdArray.shape]);
  const firstFlat = toFlat(
    view(
      firstNdArray,
      shape,
      broadcastStrides(firstNdArray.shape, firstNdArray.strides, shape),
      firstNdArray.offset,
    ),
  );
  const secondFlat = toFlat(
    view(
      secondNdArray,
      shape,
      broadcastStrides(secondNdArray.shape, secondNdArray.strides, shape),
      secondNdArray.offset,
    ),
  );
  for (let index = 0; index < firstFlat.length; index++) {
    const firstNumberValue = Number(firstFlat[index]);
    const secondNumberValue = Number(secondFlat[index]);
    if (firstNumberValue !== firstNumberValue || secondNumberValue !== secondNumberValue) {
      if (!(
        equalNan &&
        firstNumberValue !== firstNumberValue &&
        secondNumberValue !== secondNumberValue
      ))
        return false;
      continue;
    }
    if (firstNumberValue === secondNumberValue) continue;
    if (
      !(Math.abs(firstNumberValue - secondNumberValue) <= atol + rtol * Math.abs(secondNumberValue))
    )
      return false;
  }
  return true;
};

export { broadcastShapes, isContiguous };
