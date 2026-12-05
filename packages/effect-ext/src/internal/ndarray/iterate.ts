/** Shape arithmetic and the row iterator every `NdArray` operation drives its kernels with. @internal */
import { InvalidArgumentError } from "../../Panic.ts";

/** Where one operand's elements are: an element offset and a stride per axis. @internal */
export interface Strided {
  readonly offset: number;
  readonly strides: ReadonlyArray<number>;
}

/** The number of elements in a shape. @internal */
export const sizeOf = (shape: ReadonlyArray<number>): number => {
  let n = 1;
  for (let i = 0; i < shape.length; i++) n *= shape[i];
  return n;
};

/** Row-major (C order) strides, in elements. @internal */
export const contiguousStrides = (shape: ReadonlyArray<number>): Array<number> => {
  const strides = new Array<number>(shape.length);
  let step = 1;
  for (let i = shape.length - 1; i >= 0; i--) {
    strides[i] = step;
    step *= shape[i];
  }
  return strides;
};

/** Whether strides are row-major contiguous for the shape (size-1 axes ignored). @internal */
export const isContiguous = (
  shape: ReadonlyArray<number>,
  strides: ReadonlyArray<number>,
): boolean => {
  let step = 1;
  for (let i = shape.length - 1; i >= 0; i--) {
    const n = shape[i];
    if (n === 0) return true;
    if (n !== 1 && strides[i] !== step) return false;
    step *= n;
  }
  return true;
};

/** NumPy's broadcast of several shapes, or a panic naming the operation. @internal */
export const broadcastShapes = (
  operation: string,
  shapes: ReadonlyArray<ReadonlyArray<number>>,
): Array<number> => {
  let ndim = 0;
  for (const s of shapes) ndim = Math.max(ndim, s.length);
  const out = new Array<number>(ndim).fill(1);
  for (const s of shapes) {
    const pad = ndim - s.length;
    for (let i = 0; i < s.length; i++) {
      const n = s[i];
      const m = out[pad + i];
      if (n === m || n === 1) continue;
      if (m === 1) out[pad + i] = n;
      else {
        throw new InvalidArgumentError({
          operation,
          reason: `shapes ${shapes.map((x) => `[${x.join(", ")}]`).join(", ")} do not broadcast`,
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
  for (let i = 0; i < shape.length; i++) {
    out[pad + i] = shape[i] === 1 && target[pad + i] !== 1 ? 0 : strides[i];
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
  const k = operands.length;
  const dims: Array<number> = [];
  const strides: Array<Array<number>> = operands.map(() => []);
  for (let i = shape.length - 1; i >= 0; i--) {
    const n = shape[i];
    if (n === 0) return undefined;
    if (n === 1) continue;
    const last = dims.length - 1;
    let merge = last >= 0;
    for (let j = 0; merge && j < k; j++) {
      merge = operands[j].strides[i] === dims[last] * strides[j][last];
    }
    if (merge) dims[last] = dims[last] * n;
    else {
      dims.push(n);
      for (let j = 0; j < k; j++) strides[j].push(operands[j].strides[i]);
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
  const k = offsets.length;
  const outer = dims.length - 1;
  const counter = new Array<number>(outer).fill(0);
  for (;;) {
    row();
    let axis = 0;
    for (; axis < outer; axis++) {
      counter[axis]++;
      for (let j = 0; j < k; j++) offsets[j] = offsets[j] + strides[j][axis + 1];
      if (counter[axis] < dims[axis + 1]) break;
      for (let j = 0; j < k; j++) {
        offsets[j] = offsets[j] - counter[axis] * strides[j][axis + 1];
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
  f: (n: number, offsets: Int32Array, inner: Int32Array) => void,
): void => {
  const k = operands.length;
  const offsets = new Int32Array(k);
  const inner = new Int32Array(k);
  for (let j = 0; j < k; j++) offsets[j] = operands[j].offset;
  const merged = mergeAxes(shape, operands);
  if (merged === undefined) return;
  const { dims, strides } = merged;
  if (dims.length === 0) {
    f(1, offsets, inner);
    return;
  }
  for (let j = 0; j < k; j++) inner[j] = strides[j][0]!;
  odometer(dims, strides, offsets, () => f(dims[0], offsets, inner));
};
