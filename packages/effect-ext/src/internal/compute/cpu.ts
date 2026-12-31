/** The CPU kernels behind `ComputeBackend.cpu`: `Ufunc` for the array operations, plain loops for the rest. @internal */
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import type * as Allocator from "../../Allocator.ts";
import * as DType from "../../DType.ts";
import type { BinaryOp, Kernel, Philox, ReduceOp, UnaryOp } from "../../Kernel.ts";
import * as NdArray from "../../NdArray.ts";
import * as Random from "../../Random.ts";
import * as Ufunc from "../../Ufunc.ts";
import * as core from "../ndarray/core.ts";

type Run = Effect.Effect<NdArray.NdArray, Allocator.AllocationError>;

const unary: {
  readonly [K in UnaryOp]: (a: NdArray.NdArray, options: Ufunc.Options) => Run;
} = {
  negative: Ufunc.negative,
  absolute: Ufunc.absolute,
  square: Ufunc.square,
  exp: Ufunc.exp,
  expm1: Ufunc.expm1,
  log: Ufunc.log,
  log1p: Ufunc.log1p,
  log2: Ufunc.log2,
  log10: Ufunc.log10,
  sqrt: Ufunc.sqrt,
  sin: Ufunc.sin,
  cos: Ufunc.cos,
  tan: Ufunc.tan,
  tanh: Ufunc.tanh,
  floor: Ufunc.floor,
  ceil: Ufunc.ceil,
  rint: Ufunc.rint,
};

const binary: {
  readonly [K in BinaryOp]: (a: NdArray.NdArray, b: NdArray.NdArray, options: Ufunc.Options) => Run;
} = {
  add: Ufunc.add,
  subtract: Ufunc.subtract,
  multiply: Ufunc.multiply,
  power: Ufunc.power,
  minimum: Ufunc.minimum,
  maximum: Ufunc.maximum,
  divide: Ufunc.divide,
  equal: Ufunc.equal,
  notEqual: Ufunc.notEqual,
  less: Ufunc.less,
  lessEqual: Ufunc.lessEqual,
  greater: Ufunc.greater,
  greaterEqual: Ufunc.greaterEqual,
};

const whole: { readonly [K in ReduceOp]: (a: NdArray.NdArray) => number } = {
  sum: Ufunc.sum,
  prod: Ufunc.prod,
  min: Ufunc.min,
  max: Ufunc.max,
  argmin: Ufunc.argmin,
  argmax: Ufunc.argmax,
};

const alongAxis: { readonly [K in ReduceOp]: (a: NdArray.NdArray, axis: number) => Run } = {
  sum: Ufunc.sumAxis,
  prod: Ufunc.prodAxis,
  min: Ufunc.minAxis,
  max: Ufunc.maxAxis,
  argmin: Ufunc.argminAxis,
  argmax: Ufunc.argmaxAxis,
};

const into = (out: NdArray.NdArray) => (result: NdArray.NdArray) => {
  core.copyInto(result, out);
};

const histogram = (
  ndArray: NdArray.NdArray,
  bins: number,
  min: number,
  max: number,
  out: NdArray.NdArray,
): void => {
  const values = NdArray.toTypedArray(ndArray);
  const counts = out.data;
  const scale = bins / (max - min);
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (value >= min && value <= max) {
      const bin = Math.min(Math.floor((value - min) * scale), bins - 1);
      counts[out.offset + bin * out.strides[0]] += 1;
    }
  }
};

const F32_SCALE = 2 ** -24;

const philox = (kernel: Philox, out: NdArray.NdArray): void => {
  const draws = Random.keyedPhilox(kernel.seed, { stream: kernel.stream });
  const [second, third] = kernel.keys;
  const flat = new Float64Array(out.size);
  for (let index = 0; index < flat.length; index++) {
    const word = draws.u32(index, second, third);
    flat[index] =
      kernel.dtype === "u32"
        ? word
        : kernel.dtype === "f64"
          ? word / 4294967296
          : (word >>> 8) * F32_SCALE;
  }
  core.copyInto(core.wrap(DType.f64, flat, out.shape), out);
};

/** Runs `kernel` on `inputs`, writing `out`, whose signature the caller has checked. @internal */
export const run = (
  kernel: Kernel,
  inputs: ReadonlyArray<NdArray.NdArray>,
  out: NdArray.NdArray,
): Effect.Effect<void, Allocator.AllocationError> =>
  Effect.suspend(() => {
    const [firstNdArray, secondNdArray] = inputs;
    return Match.valueTags(kernel, {
      Unary: ({ op }) => Effect.asVoid(unary[op](firstNdArray, { out })),
      Binary: ({ op }) => Effect.asVoid(binary[op](firstNdArray, secondNdArray, { out })),
      Reduce: ({ op, axis }) => {
        if (axis !== undefined) return Effect.map(alongAxis[op](firstNdArray, axis), into(out));
        core.writeAt(out, out.offset, whole[op](firstNdArray));
        return Effect.void;
      },
      Scan: ({ axis }) =>
        Effect.map(
          axis === undefined ? Ufunc.cumsum(firstNdArray) : Ufunc.cumsum(firstNdArray, { axis }),
          into(out),
        ),
      Histogram: ({ bins, min, max }) =>
        Effect.sync(() => histogram(firstNdArray, bins, min, max, out)),
      Philox: (philoxKernel) => Effect.sync(() => philox(philoxKernel, out)),
    });
  });
