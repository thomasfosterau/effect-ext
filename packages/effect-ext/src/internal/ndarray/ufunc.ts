/** The element-type rules and runners behind `Ufunc`. @internal */
import * as Effect from "effect/Effect";
import type * as Allocator from "../../Allocator.ts";
import * as DType from "../../DType.ts";
import type { NdArray } from "../../NdArray.ts";
import { InvalidArgumentError } from "../../Panic.ts";
import type {
  Arithmetic,
  AxisOptions,
  Comparison,
  FloatBinary,
  FloatUnary,
  Operand,
  Options,
  Unary,
} from "../../Ufunc.ts";
import * as core from "./core.ts";
import * as K from "./kernels.ts";

const integerRange: { readonly [N in DType.Name]?: readonly [number, number] } = {
  i32: [-0x80000000, 0x7fffffff],
  u32: [0, 0xffffffff],
  i16: [-0x8000, 0x7fff],
  u16: [0, 0xffff],
  i8: [-0x80, 0x7f],
  u8: [0, 0xff],
  bool: [0, 1],
};

/** Whether `value` is exactly representable in `dtype`. */
const fits = (dtype: DType.DType, value: number): boolean => {
  const range = integerRange[dtype.name];
  if (range === undefined)
    return dtype.name === "f64" || Math.fround(value) === value || value !== value;
  return Number.isInteger(value) && value >= range[0] && value <= range[1];
};

/** The common element type of the operands, a number taking the array's when it fits. */
const common = core.whereType;

/** The element type comparisons run in: the common one, widened to `f64` when a number would not fit. */
const comparisonType = (a: Operand, b: Operand): DType.DType => {
  const t = common(a, b);
  const n = core.isNdArray(a) ? b : a;
  return typeof n === "number" && !fits(t, n) ? DType.f64 : t;
};

const arithmeticType = (t: DType.DType): DType.DType => (t.name === "bool" ? DType.u8 : t);

// ---- runners ----

const shapeOf = (x: Operand): ReadonlyArray<number> => (core.isNdArray(x) ? x.shape : []);

const toArray = (
  x: Operand,
  dtype: DType.DType,
): Effect.Effect<NdArray, Allocator.AllocationError> =>
  core.isNdArray(x) ? core.ensure(x, dtype) : Effect.succeed(core.scalar(dtype, x));

const output = (
  operation: string,
  dtype: DType.DType,
  shape: ReadonlyArray<number>,
  options: Options | undefined,
): Effect.Effect<NdArray, Allocator.AllocationError> => {
  const out = options?.out;
  if (out === undefined) return core.allocate(operation, dtype, shape);
  if (
    out.dtype !== dtype ||
    out.ndim !== shape.length ||
    out.shape.some((n, i) => n !== shape[i])
  ) {
    return Effect.die(
      new InvalidArgumentError({
        operation,
        reason: `out must be ${dtype.name} of shape [${shape.join(", ")}], got ${out.dtype.name} of shape [${out.shape.join(", ")}]`,
      }),
    );
  }
  return Effect.succeed(out);
};

const binary =
  (
    operation: string,
    table: { readonly [k in K.Kind]?: unknown },
    types: (
      a: Operand,
      b: Operand,
    ) => { readonly compute: DType.DType; readonly result: DType.DType },
  ) =>
  (a: Operand, b: Operand, options?: Options): Effect.Effect<NdArray, Allocator.AllocationError> =>
    Effect.suspend(() => {
      const { compute, result } = types(a, b);
      const shape = core.broadcastShapes(operation, [shapeOf(a), shapeOf(b)]);
      return Effect.map(
        Effect.all(
          [toArray(a, compute), toArray(b, compute), output(operation, result, shape, options)],
          { concurrency: 1 },
        ),
        ([x, y, out]) => {
          core.runBinary(table, core.kindOf(compute), x, y, out);
          return out;
        },
      );
    });

export const arithmetic = (name: string, table: K.BinaryTable): Arithmetic =>
  binary(`Ufunc.${name}`, table, (a, b) => {
    const t = arithmeticType(common(a, b));
    return { compute: t, result: t };
  });

export const comparison = (name: string, table: K.CompareTable): Comparison =>
  binary(`Ufunc.${name}`, table, (a, b) => ({
    compute: comparisonType(a, b),
    result: DType.bool,
  })) as Comparison;

const unary =
  (
    operation: string,
    table: { readonly [k in K.Kind]?: unknown },
    typeOf: (d: DType.DType) => DType.DType,
  ) =>
  (
    a: NdArray,
    options?: Options,
    ...extra: Array<number>
  ): Effect.Effect<NdArray, Allocator.AllocationError> =>
    Effect.suspend(() => {
      const t = typeOf(a.dtype);
      return Effect.map(
        Effect.all([core.ensure(a, t), output(operation, t, a.shape, options)], { concurrency: 1 }),
        ([x, out]) => {
          core.runUnary(table, core.kindOf(t), x, out, ...extra);
          return out;
        },
      );
    });

export const sameType = (name: string, table: K.UnaryTable): Unary =>
  unary(`Ufunc.${name}`, table, arithmeticType) as Unary;

export const floatType = (name: string, table: K.FloatUnaryTable): FloatUnary =>
  unary(`Ufunc.${name}`, table, (d) => DType.toFloat(d)) as FloatUnary;

/** @internal */
export const floatBinary = (name: string, table: K.FloatBinaryTable): FloatBinary =>
  binary(`Ufunc.${name}`, table, (a, b) => {
    const t = DType.toFloat(common(a, b));
    return { compute: t, result: t };
  }) as FloatBinary;

/** @internal */
export const clip = <N extends DType.Name>(
  a: NdArray<N>,
  min: number,
  max: number,
  options: Options | undefined,
): Effect.Effect<NdArray<DType.Arithmetic<N>>, Allocator.AllocationError> =>
  unary("Ufunc.clip", K.clip, arithmeticType)(a, options, min, max) as Effect.Effect<
    NdArray<DType.Arithmetic<N>>,
    Allocator.AllocationError
  >;

export const nonEmpty = (operation: string, a: NdArray) => {
  if (a.size === 0) {
    throw new InvalidArgumentError({ operation, reason: "an empty array has no extreme" });
  }
};

export const alongAxis = <R extends DType.Name>(
  operation: string,
  a: NdArray,
  axis: number,
  dtype: DType.DType<R>,
  options: AxisOptions | undefined,
  run: (a: NdArray, axis: number, out: NdArray) => void,
  needsElements = false,
): Effect.Effect<NdArray<R>, Allocator.AllocationError> =>
  Effect.suspend(() => {
    const at = core.normaliseAxis(operation, axis, a.ndim);
    if (needsElements && a.shape[at] === 0) {
      throw new InvalidArgumentError({ operation, reason: `axis ${axis} is empty` });
    }
    const shape = a.shape.filter((_, i) => i !== at);
    return Effect.map(core.allocate(operation, dtype, shape), (out) => {
      run(a, at, out);
      return options?.keepDims === true
        ? core.view(
            out,
            a.shape.map((n, i) => (i === at ? 1 : n)),
            a.shape.map((_, i) => (i === at ? 0 : out.strides[i < at ? i : i - 1])),
            0,
          )
        : out;
    });
  });
