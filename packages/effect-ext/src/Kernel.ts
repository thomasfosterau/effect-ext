/**
 * Array kernels described as data: which operation, with which parameters,
 * but no callbacks. A `ComputeBackend` reads the description and runs it,
 * on the CPU or compiled for a GPU, so code that builds kernels never
 * depends on the device that runs them.
 *
 * @since 0.6.0
 */
import * as Schema from "effect/Schema";
import * as DType from "./DType.ts";
import * as internal from "./internal/compute/kernel.ts";

/**
 * The element-wise functions of one array, named as in `Ufunc`.
 *
 * @category models
 * @since 0.6.0
 */
export const UnaryOp = Schema.Literals(internal.unaryOps);

/**
 * @category models
 * @since 0.6.0
 */
export type UnaryOp = typeof UnaryOp.Type;

/**
 * The element-wise functions of two broadcast arrays, named as in `Ufunc`.
 *
 * @category models
 * @since 0.6.0
 */
export const BinaryOp = Schema.Literals(internal.binaryOps);

/**
 * @category models
 * @since 0.6.0
 */
export type BinaryOp = typeof BinaryOp.Type;

/**
 * The reductions, named as in `Ufunc`.
 *
 * @category models
 * @since 0.6.0
 */
export const ReduceOp = Schema.Literals(["sum", "prod", "min", "max", "argmin", "argmax"]);

/**
 * @category models
 * @since 0.6.0
 */
export type ReduceOp = typeof ReduceOp.Type;

const Axis = Schema.optionalKey(Schema.Int);

const Seed = Schema.Union([
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  Schema.String,
]);

const Word = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffffffff }));

/**
 * `op` applied to each element of the one input.
 *
 * @category models
 * @since 0.6.0
 */
export const Unary = Schema.TaggedStruct("Unary", { op: UnaryOp });

/**
 * @category models
 * @since 0.6.0
 */
export type Unary = typeof Unary.Type;

/**
 * `op` applied to the elements of two inputs, broadcast against each other.
 *
 * @category models
 * @since 0.6.0
 */
export const Binary = Schema.TaggedStruct("Binary", { op: BinaryOp });

/**
 * @category models
 * @since 0.6.0
 */
export type Binary = typeof Binary.Type;

/**
 * `op` over the whole input (a 0-d output) or along `axis`.
 *
 * @category models
 * @since 0.6.0
 */
export const Reduce = Schema.TaggedStruct("Reduce", { op: ReduceOp, axis: Axis });

/**
 * @category models
 * @since 0.6.0
 */
export type Reduce = typeof Reduce.Type;

/**
 * A running sum along `axis`, or over the flattened input when `axis` is
 * absent.
 *
 * @category models
 * @since 0.6.0
 */
export const Scan = Schema.TaggedStruct("Scan", { op: Schema.Literal("cumsum"), axis: Axis });

/**
 * @category models
 * @since 0.6.0
 */
export type Scan = typeof Scan.Type;

/**
 * Counts of the input's elements in `bins` equal-width bins over
 * `[min, max]`, as NumPy's `histogram`: the last bin includes `max`, and
 * elements outside the range or `NaN` are not counted. The output is `u32`.
 *
 * @category models
 * @since 0.6.0
 */
export const Histogram = Schema.TaggedStruct("Histogram", {
  bins: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 0xffffffff })),
  min: Schema.Finite,
  max: Schema.Finite,
});

/**
 * @category models
 * @since 0.6.0
 */
export type Histogram = typeof Histogram.Type;

/**
 * Fills an array of `shape` with Philox4x32-10 draws and takes no input.
 * Element `i` (row-major) is `Random.keyedPhilox(seed, { stream })` at keys
 * `(i, keys[0], keys[1])`: its `u32` for `u32` output, its `double` for `f64`,
 * and the top 24 bits over 2^24 for `f32` (so a draw never rounds up to 1).
 *
 * @category models
 * @since 0.6.0
 */
export const Philox = Schema.TaggedStruct("Philox", {
  seed: Seed,
  stream: Seed,
  keys: Schema.Tuple([Word, Word]),
  dtype: Schema.Literals(["u32", "f32", "f64"]),
  shape: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffffffff }))),
});

/**
 * @category models
 * @since 0.6.0
 */
export type Philox = typeof Philox.Type;

/**
 * Any kernel. It is plain data, so it can be compared, logged, cached by and
 * sent to a worker.
 *
 * @category models
 * @since 0.6.0
 */
export const Kernel = Schema.Union([Unary, Binary, Reduce, Scan, Histogram, Philox]);

/**
 * @category models
 * @since 0.6.0
 */
export type Kernel = typeof Kernel.Type;

/**
 * The element type and shape of a kernel's input or output.
 *
 * @category models
 * @since 0.6.0
 */
export interface Signature {
  readonly dtype: DType.DType;
  readonly shape: ReadonlyArray<number>;
}

/**
 * A unary kernel.
 *
 * @example
 * ```ts
 * import * as Kernel from "@thomasfosterau/effect-ext/Kernel"
 *
 * Kernel.unary("exp") // { _tag: "Unary", op: "exp" }
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const unary = (op: UnaryOp): Unary => ({ _tag: "Unary", op });

/**
 * A binary kernel.
 *
 * @example
 * ```ts
 * import * as Kernel from "@thomasfosterau/effect-ext/Kernel"
 *
 * Kernel.binary("add") // { _tag: "Binary", op: "add" }
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const binary = (op: BinaryOp): Binary => ({ _tag: "Binary", op });

/**
 * A reduction over the whole input, or along `axis`.
 *
 * @example
 * ```ts
 * import * as Kernel from "@thomasfosterau/effect-ext/Kernel"
 *
 * Kernel.reduce("sum", { axis: 0 }) // { _tag: "Reduce", op: "sum", axis: 0 }
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const reduce = (op: ReduceOp, options?: { readonly axis?: number }): Reduce =>
  options?.axis === undefined ? { _tag: "Reduce", op } : { _tag: "Reduce", op, axis: options.axis };

/**
 * A running sum along `axis`, or over the flattened input.
 *
 * @example
 * ```ts
 * import * as Kernel from "@thomasfosterau/effect-ext/Kernel"
 *
 * Kernel.cumsum({ axis: 1 }) // { _tag: "Scan", op: "cumsum", axis: 1 }
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const cumsum = (options?: { readonly axis?: number }): Scan =>
  options?.axis === undefined
    ? { _tag: "Scan", op: "cumsum" }
    : { _tag: "Scan", op: "cumsum", axis: options.axis };

/**
 * A histogram of `bins` equal-width bins over `[min, max]`.
 *
 * @example
 * ```ts
 * import * as Kernel from "@thomasfosterau/effect-ext/Kernel"
 *
 * Kernel.histogram({ bins: 10, min: 0, max: 1 })
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const histogram = (options: {
  readonly bins: number;
  readonly min: number;
  readonly max: number;
}): Histogram => ({ _tag: "Histogram", ...options });

/**
 * A Philox fill. `stream` defaults to `0` and `keys` to `[0, 0]`.
 *
 * @example
 * ```ts
 * import * as Kernel from "@thomasfosterau/effect-ext/Kernel"
 *
 * Kernel.philox({ seed: "election", dtype: "f32", shape: [10_000] })
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const philox = (options: {
  readonly seed: number | string;
  readonly stream?: number | string;
  readonly keys?: readonly [number, number];
  readonly dtype: Philox["dtype"];
  readonly shape: ReadonlyArray<number>;
}): Philox => ({
  _tag: "Philox",
  seed: options.seed,
  stream: options.stream ?? 0,
  keys: options.keys ?? [0, 0],
  dtype: options.dtype,
  shape: options.shape,
});

/**
 * How many inputs the kernel takes.
 *
 * @example
 * ```ts
 * import * as Kernel from "@thomasfosterau/effect-ext/Kernel"
 *
 * Kernel.arity(Kernel.binary("add")) // 2
 * ```
 *
 * @category getters
 * @since 0.6.0
 */
export const arity = (kernel: Kernel): number => internal.arity(kernel);

/**
 * The output a kernel writes for the given inputs, by `Ufunc`'s promotion
 * and broadcasting rules. Panics with an `InvalidArgumentError` on the wrong
 * number of inputs, shapes that do not broadcast or an axis out of range.
 *
 * @example
 * ```ts
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as Kernel from "@thomasfosterau/effect-ext/Kernel"
 *
 * const out = Kernel.output(Kernel.binary("divide"), [
 *   { dtype: DType.u8, shape: [3, 1] },
 *   { dtype: DType.u8, shape: [4] },
 * ])
 * console.log(out.dtype.name, out.shape) // f64 [ 3, 4 ]
 * ```
 *
 * @category getters
 * @since 0.6.0
 */
export const output = (kernel: Kernel, inputs: ReadonlyArray<Signature>): Signature =>
  internal.output(kernel, inputs);

/**
 * The two 32-bit key words and the stream word of a Philox kernel, as
 * `Random.keyedPhilox` derives them from its seed and stream: what a GPU
 * backend passes to its shader.
 *
 * @example
 * ```ts
 * import * as Kernel from "@thomasfosterau/effect-ext/Kernel"
 *
 * Kernel.philoxWords(Kernel.philox({ seed: 7, dtype: "u32", shape: [4] }))
 * // { k0: 7, k1: 0, stream: 0 }
 * ```
 *
 * @category getters
 * @since 0.6.0
 */
export const philoxWords = (
  kernel: Philox,
): { readonly k0: number; readonly k1: number; readonly stream: number } =>
  internal.philoxWords(kernel);
