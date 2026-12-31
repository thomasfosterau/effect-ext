/** Shape arithmetic and the row iterator every `NdArray` operation drives its kernels with. @internal */
import { InvalidArgumentError } from "../../Panic.ts";

/** Where one operand's elements are: an element offset and a stride per axis. @internal */
export interface Strided {
  readonly offset: number;
  readonly strides: ReadonlyArray<number>;
}

/** The number of elements in a shape. @internal */
export const sizeOf = (shape: ReadonlyArray<number>): number => {
  let count = 1;
  for (let index = 0; index < shape.length; index++) count *= shape[index];
  return count;
};

/** Row-major (C order) strides, in elements. @internal */
export const contiguousStrides = (shape: ReadonlyArray<number>): Array<number> => {
  const strides = new Array<number>(shape.length);
  let step = 1;
  for (let index = shape.length - 1; index >= 0; index--) {
    strides[index] = step;
    step *= shape[index];
  }
  return strides;
};

/** Whether strides are row-major contiguous for the shape (size-1 axes ignored). @internal */
export const isContiguous = (
  shape: ReadonlyArray<number>,
  strides: ReadonlyArray<number>,
): boolean => {
  let step = 1;
  for (let index = shape.length - 1; index >= 0; index--) {
    const shapeEntry = shape[index];
    if (shapeEntry === 0) return true;
    if (shapeEntry !== 1 && strides[index] !== step) return false;
    step *= shapeEntry;
  }
  return true;
};

/** NumPy's broadcast of several shapes, or a panic naming the operation. @internal */
export const broadcastShapes = (
  operation: string,
  shapes: ReadonlyArray<ReadonlyArray<number>>,
): Array<number> => {
  let ndim = 0;
  for (const shape of shapes) ndim = Math.max(ndim, shape.length);
  const out = new Array<number>(ndim).fill(1);
  for (const shape of shapes) {
    const pad = ndim - shape.length;
    for (let index = 0; index < shape.length; index++) {
      const count = shape[index];
      const outEntry = out[pad + index];
      if (count === outEntry || count === 1) continue;
      if (outEntry === 1) out[pad + index] = count;
      else {
        throw new InvalidArgumentError({
          operation,
          reason: `shapes ${shapes.map((xValue) => `[${xValue.join(", ")}]`).join(", ")} do not broadcast`,
        });
      }
    }
  }
  return out;
};

/** Strides that read `strides` (over `shape`) as if broadcast to `target`. @internal */
export const broadcastStrides = (
  shape: ReadonlyArray<number>,
  strides: ReadonlyArray<number>,
  target: ReadonlyArray<number>,
): Array<number> => {
  const pad = target.length - shape.length;
  const out = new Array<number>(target.length).fill(0);
  for (let index = 0; index < shape.length; index++) {
    out[pad + index] = shape[index] === 1 && target[pad + index] !== 1 ? 0 : strides[index];
  }
  return out;
};

/**
 * Merges the axes of `shape` that step through every operand as one run,
 * innermost first, dropping size-1 axes. `undefined` when the shape is empty.
 */
const mergeAxes = (
  shape: ReadonlyArray<number>,
  operands: ReadonlyArray<Strided>,
): { readonly dims: Array<number>; readonly strides: Array<Array<number>> } | undefined => {
  const length = operands.length;
  const dims: Array<number> = [];
  const strides: Array<Array<number>> = operands.map(() => []);
  for (let index = shape.length - 1; index >= 0; index--) {
    const shapeEntry = shape[index];
    if (shapeEntry === 0) return undefined;
    if (shapeEntry === 1) continue;
    const last = dims.length - 1;
    let merge = last >= 0;
    for (let innerIndex = 0; merge && innerIndex < length; innerIndex++) {
      merge = operands[innerIndex].strides[index] === dims[last] * strides[innerIndex][last];
    }
    if (merge) dims[last] = dims[last] * shapeEntry;
    else {
      dims.push(shapeEntry);
      for (let innerIndex = 0; innerIndex < length; innerIndex++)
        strides[innerIndex].push(operands[innerIndex].strides[index]);
    }
  }
  return { dims, strides };
};

/** Steps `offsets` through every row of the outer axes `dims[1..]`, calling `row` at each. */
const odometer = (
  dims: ReadonlyArray<number>,
  strides: ReadonlyArray<ReadonlyArray<number>>,
  offsets: Int32Array,
  row: () => void,
): void => {
  const length = offsets.length;
  const outer = dims.length - 1;
  const counter = new Array<number>(outer).fill(0);
  for (;;) {
    row();
    let axis = 0;
    for (; axis < outer; axis++) {
      counter[axis]++;
      for (let innerIndex = 0; innerIndex < length; innerIndex++)
        offsets[innerIndex] = offsets[innerIndex] + strides[innerIndex][axis + 1];
      if (counter[axis] < dims[axis + 1]) break;
      for (let innerIndex = 0; innerIndex < length; innerIndex++) {
        offsets[innerIndex] = offsets[innerIndex] - counter[axis] * strides[innerIndex][axis + 1];
      }
      counter[axis] = 0;
    }
    if (axis === outer) return;
  }
};

/**
 * Calls `f` once per innermost row of `shape`, with each operand's offset to
 * the row's first element and its stride along the row. Axes every operand
 * walks contiguously are merged first, so contiguous operands (and broadcast
 * scalars) come through as one row of the whole size.
 *
 * @internal
 */
export const forEachRow = (
  shape: ReadonlyArray<number>,
  operands: ReadonlyArray<Strided>,
  transform: (n: number, offsets: Int32Array, inner: Int32Array) => void,
): void => {
  const length = operands.length;
  const offsets = new Int32Array(length);
  const inner = new Int32Array(length);
  for (let innerIndex = 0; innerIndex < length; innerIndex++)
    offsets[innerIndex] = operands[innerIndex].offset;
  const merged = mergeAxes(shape, operands);
  if (merged === undefined) return;
  const { dims, strides } = merged;
  if (dims.length === 0) {
    transform(1, offsets, inner);
    return;
  }
  for (let innerIndex = 0; innerIndex < length; innerIndex++)
    inner[innerIndex] = strides[innerIndex][0]!;
  odometer(dims, strides, offsets, () => transform(dims[0], offsets, inner));
};
