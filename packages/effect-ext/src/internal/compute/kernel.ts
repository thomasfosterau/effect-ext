/** The rules behind `Kernel`: arity, output signatures and Philox key words. @internal */
import * as DType from "../../DType.ts";
import * as Match from "effect/Match";
import type { BinaryOp, Kernel, Philox, ReduceOp, Signature, UnaryOp } from "../../Kernel.ts";
import { InvalidArgumentError } from "../../Panic.ts";
import { words64 } from "../random/words.ts";
import { broadcastShapes, normaliseAxis } from "../ndarray/core.ts";

/** Unary functions whose result keeps the input's type (`bool` becomes `u8`). @internal */
export const sameTypeUnaryOps = ["negative", "absolute", "square"] as const;

/** Unary functions computed in floating point. @internal */
export const floatUnaryOps = [
  "exp",
  "expm1",
  "log",
  "log1p",
  "log2",
  "log10",
  "sqrt",
  "sin",
  "cos",
  "tan",
  "tanh",
  "floor",
  "ceil",
  "rint",
] as const;

/** @internal */
export const unaryOps = [...sameTypeUnaryOps, ...floatUnaryOps] as const;

/** Binary functions in the promoted type. @internal */
export const arithmeticOps = [
  "add",
  "subtract",
  "multiply",
  "power",
  "minimum",
  "maximum",
] as const;

/** Comparisons, written as `bool`. @internal */
export const comparisonOps = [
  "equal",
  "notEqual",
  "less",
  "lessEqual",
  "greater",
  "greaterEqual",
] as const;

/** @internal */
export const binaryOps = [...arithmeticOps, "divide", ...comparisonOps] as const;

const includes = <A extends string>(list: ReadonlyArray<A>, value: string): value is A =>
  list.some((item) => item === value);

const arithmeticType = (dType: DType.DType): DType.DType =>
  dType.name === "bool" ? DType.u8 : dType;

/** @internal */
export const arity = (kernel: Kernel): number =>
  Match.valueTags(kernel, {
    Unary: () => 1,
    Binary: () => 2,
    Reduce: () => 1,
    Scan: () => 1,
    Histogram: () => 1,
    Philox: () => 0,
  });

const reduceTypes: { readonly [K in ReduceOp]: (dtype: DType.DType) => DType.DType } = {
  sum: DType.toFloat,
  prod: DType.toFloat,
  min: (dtype) => dtype,
  max: (dtype) => dtype,
  argmin: () => DType.i32,
  argmax: () => DType.i32,
};

const unaryType = (op: UnaryOp, dtype: DType.DType): DType.DType =>
  includes(sameTypeUnaryOps, op) ? arithmeticType(dtype) : DType.toFloat(dtype);

const binaryType = (
  op: BinaryOp,
  firstDType: DType.DType,
  secondDType: DType.DType,
): DType.DType => {
  if (includes(comparisonOps, op)) return DType.bool;
  const common = DType.promote(firstDType, secondDType);
  return op === "divide" ? DType.toFloat(common) : arithmeticType(common);
};

/** The input's shape without `axis`, checking `axis` is in range. */
const withoutAxis = (operation: string, dims: ReadonlyArray<number>, axis: number) => {
  const at = normaliseAxis(operation, axis, dims.length);
  return dims.filter((_, index) => index !== at);
};

/** @internal */
export const output = (kernel: Kernel, inputs: ReadonlyArray<Signature>): Signature => {
  const operation = `Kernel.output(${kernel._tag})`;
  const expected = arity(kernel);
  if (inputs.length !== expected) {
    throw new InvalidArgumentError({
      operation,
      reason: `expected ${expected} inputs, got ${inputs.length}`,
    });
  }
  const [firstSignature, secondSignature] = inputs;
  return Match.valueTags(kernel, {
    Unary: ({ op }) => ({
      dtype: unaryType(op, firstSignature.dtype),
      shape: firstSignature.shape,
    }),
    Binary: ({ op }) => ({
      dtype: binaryType(op, firstSignature.dtype, secondSignature.dtype),
      shape: broadcastShapes(operation, [firstSignature.shape, secondSignature.shape]),
    }),
    Reduce: ({ op, axis }) => ({
      dtype: reduceTypes[op](firstSignature.dtype),
      shape: axis === undefined ? [] : withoutAxis(operation, firstSignature.shape, axis),
    }),
    Scan: ({ axis }) => {
      if (axis !== undefined) withoutAxis(operation, firstSignature.shape, axis);
      return {
        dtype: DType.toFloat(firstSignature.dtype),
        shape:
          axis === undefined
            ? [firstSignature.shape.reduce((total, shapeEntry) => total * shapeEntry, 1)]
            : firstSignature.shape,
      };
    },
    Histogram: ({ bins, min, max }) => {
      if (!(max > min)) {
        throw new InvalidArgumentError({
          operation,
          reason: `max must be greater than min, got [${min}, ${max}]`,
        });
      }
      return { dtype: DType.u32, shape: [bins] };
    },
    Philox: ({ dtype, shape }) => ({ dtype: DType.fromName(dtype), shape }),
  });
};

/** @internal */
export const philoxWords = (
  kernel: Philox,
): { readonly k0: number; readonly k1: number; readonly stream: number } => {
  const [k1, k0] = words64(kernel.seed);
  const [, stream] = words64(kernel.stream);
  return { k0, k1, stream };
};
