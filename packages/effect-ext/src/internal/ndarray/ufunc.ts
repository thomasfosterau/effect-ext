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
const comparisonType = (left: Operand, right: Operand): DType.DType => {
  const dType = common(left, right);
  const operand = core.isNdArray(left) ? right : left;
  return typeof operand === "number" && !fits(dType, operand) ? DType.f64 : dType;
};

const arithmeticType = (dType: DType.DType): DType.DType =>
  dType.name === "bool" ? DType.u8 : dType;

// ---- runners ----

const shapeOf = (operand: Operand): ReadonlyArray<number> =>
  core.isNdArray(operand) ? operand.shape : [];

const toArray = (
  operand: Operand,
  dtype: DType.DType,
): Effect.Effect<NdArray, Allocator.AllocationError> =>
  core.isNdArray(operand)
    ? core.ensure(operand, dtype)
    : Effect.succeed(core.scalar(dtype, operand));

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
    out.shape.some((shapeEntry, index) => shapeEntry !== shape[index])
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
  (
    firstOperand: Operand,
    secondOperand: Operand,
    options?: Options,
  ): Effect.Effect<NdArray, Allocator.AllocationError> =>
    Effect.suspend(() => {
      const { compute, result } = types(firstOperand, secondOperand);
      const shape = core.broadcastShapes(operation, [
        shapeOf(firstOperand),
        shapeOf(secondOperand),
      ]);
      return Effect.map(
        Effect.all(
          [
            toArray(firstOperand, compute),
            toArray(secondOperand, compute),
            output(operation, result, shape, options),
          ],
          { concurrency: 1 },
        ),
        ([firstNdArray, secondNdArray, out]) => {
          core.runBinary(table, core.kindOf(compute), firstNdArray, secondNdArray, out);
          return out;
        },
      );
    });

export const arithmetic = (name: string, table: K.BinaryTable): Arithmetic =>
  binary(`Ufunc.${name}`, table, (left, right) => {
    const dType = arithmeticType(common(left, right));
    return { compute: dType, result: dType };
  });

export const comparison = (name: string, table: K.CompareTable): Comparison =>
  binary(`Ufunc.${name}`, table, (left, right) => ({
    compute: comparisonType(left, right),
    result: DType.bool,
  })) as Comparison;

const unary =
  (
    operation: string,
    table: { readonly [k in K.Kind]?: unknown },
    typeOf: (d: DType.DType) => DType.DType,
  ) =>
  (
    ndArray: NdArray,
    options?: Options,
    ...extra: Array<number>
  ): Effect.Effect<NdArray, Allocator.AllocationError> =>
    Effect.suspend(() => {
      const dType = typeOf(ndArray.dtype);
      return Effect.map(
        Effect.all(
          [core.ensure(ndArray, dType), output(operation, dType, ndArray.shape, options)],
          { concurrency: 1 },
        ),
        ([item, out]) => {
          core.runUnary(table, core.kindOf(dType), item, out, ...extra);
          return out;
        },
      );
    });

export const sameType = (name: string, table: K.UnaryTable): Unary =>
  unary(`Ufunc.${name}`, table, arithmeticType) as Unary;

export const floatType = (name: string, table: K.FloatUnaryTable): FloatUnary =>
  unary(`Ufunc.${name}`, table, (dType) => DType.toFloat(dType)) as FloatUnary;

/** @internal */
export const floatBinary = (name: string, table: K.FloatBinaryTable): FloatBinary =>
  binary(`Ufunc.${name}`, table, (left, right) => {
    const float = DType.toFloat(common(left, right));
    return { compute: float, result: float };
  }) as FloatBinary;

/** @internal */
export const clip = <N extends DType.Name>(
  ndArray: NdArray<N>,
  min: number,
  max: number,
  options: Options | undefined,
): Effect.Effect<NdArray<DType.Arithmetic<N>>, Allocator.AllocationError> =>
  unary("Ufunc.clip", K.clip, arithmeticType)(ndArray, options, min, max) as Effect.Effect<
    NdArray<DType.Arithmetic<N>>,
    Allocator.AllocationError
  >;

export const nonEmpty = (operation: string, ndArray: NdArray) => {
  if (ndArray.size === 0) {
    throw new InvalidArgumentError({ operation, reason: "an empty array has no extreme" });
  }
};

export const alongAxis = <R extends DType.Name>(
  operation: string,
  ndArray: NdArray,
  axis: number,
  dtype: DType.DType<R>,
  options: AxisOptions | undefined,
  run: (a: NdArray, axis: number, out: NdArray) => void,
  needsElements = false,
): Effect.Effect<NdArray<R>, Allocator.AllocationError> =>
  Effect.suspend(() => {
    const at = core.normaliseAxis(operation, axis, ndArray.ndim);
    if (needsElements && ndArray.shape[at] === 0) {
      throw new InvalidArgumentError({ operation, reason: `axis ${axis} is empty` });
    }
    const shape = ndArray.shape.filter((_, index) => index !== at);
    return Effect.map(core.allocate(operation, dtype, shape), (out) => {
      run(ndArray, at, out);
      return options?.keepDims === true
        ? core.view(
            out,
            ndArray.shape.map((shapeEntry, index) => (index === at ? 1 : shapeEntry)),
            ndArray.shape.map((_, index) =>
              index === at ? 0 : out.strides[index < at ? index : index - 1],
            ),
            0,
          )
        : out;
    });
  });
