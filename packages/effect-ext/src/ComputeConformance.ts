/**
 * The conformance suite for `ComputeBackend`s: every kind of kernel on
 * inputs a GPU can hold (`f32`, `i32`, `u32`), checked against the CPU
 * backend. It is plain Effect, not tied to a test runner: a backend's tests
 * run {@link verify} and expect no mismatches.
 *
 * @since 0.6.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as ComputeBackend from "./ComputeBackend.ts";
import type * as DType from "./DType.ts";
import * as Kernel from "./Kernel.ts";
import * as NdArray from "./NdArray.ts";
import * as Random from "./Random.ts";

/**
 * One check: a kernel, its inputs, and how far a backend's output may be
 * from the CPU's. Integer and `bool` outputs must match exactly; float
 * outputs within `atol + rtol * |expected|`.
 *
 * @category models
 * @since 0.6.0
 */
export interface Case {
  readonly name: string;
  readonly kernel: Kernel.Kernel;
  /** Builds the inputs: on the heap, the same on every call. */
  readonly inputs: () => ReadonlyArray<NdArray.NdArray>;
  readonly rtol: number;
  readonly atol: number;
}

/**
 * A case whose output differed from the CPU's.
 *
 * @category models
 * @since 0.6.0
 */
export interface Mismatch {
  readonly name: string;
  readonly reason: string;
}

/** `n` doubles in `[lo, hi)` from a seeded stream, as `f32`. */
const uniform = (seed: string, shape: ReadonlyArray<number>, lo: number, hi: number) => {
  const count = Array.reduce(shape, 1, (total, second) => total * second);
  const draws = Random.fillDouble(Random.philox(seed), new Float64Array(count));
  return NdArray.fromTypedArray(
    Float32Array.from(draws, (index) => lo + index * (hi - lo)),
    { shape },
  );
};

/** Small whole numbers in `[lo, hi)`, so every sum is exact in `f32`. */
const whole = (seed: string, shape: ReadonlyArray<number>, lo: number, hi: number) => {
  const xs = NdArray.toTypedArray(uniform(seed, shape, lo, hi));
  return NdArray.fromTypedArray(Float32Array.from(xs, Math.floor), { shape });
};

const integers = (seed: string, shape: ReadonlyArray<number>, lo: number, hi: number) =>
  NdArray.fromTypedArray(Int32Array.from(NdArray.toTypedArray(whole(seed, shape, lo, hi))), {
    shape,
  });

const F32 = { rtol: 1e-5, atol: 1e-6 };
// WGSL allows `exp` and `log` a few ulps, and `sin` and `cos` an absolute
// error of 2^-11 on [-π, π].
const TRANSCENDENTAL = { rtol: 1e-4, atol: 1e-3 };
const EXACT = { rtol: 0, atol: 0 };

const unaryCases = (): ReadonlyArray<Case> => [
  ...Array.map(["negative", "absolute", "square", "floor", "ceil", "rint"] as const, (op) => ({
    name: `unary ${op} f32`,
    kernel: Kernel.unary(op),
    inputs: () => [uniform("unary", [1000], -4, 4)],
    ...F32,
  })),
  ...Array.map(["negative", "absolute", "square"] as const, (op) => ({
    name: `unary ${op} i32`,
    kernel: Kernel.unary(op),
    inputs: () => [integers("unary i32", [1000], -1000, 1000)],
    ...EXACT,
  })),
  ...Array.map(
    ["exp", "expm1", "log", "log1p", "log2", "log10", "sqrt", "tanh"] as const,
    (op) => ({
      name: `unary ${op} f32`,
      kernel: Kernel.unary(op),
      inputs: () => [uniform("positive", [1000], 0.01, 4)],
      ...TRANSCENDENTAL,
    }),
  ),
  ...Array.map(["sin", "cos", "tan"] as const, (op) => ({
    name: `unary ${op} f32`,
    kernel: Kernel.unary(op),
    inputs: () => [uniform("angles", [1000], -1.4, 1.4)],
    ...TRANSCENDENTAL,
  })),
];

const binaryCases = (): ReadonlyArray<Case> => [
  ...Array.map(["add", "subtract", "multiply", "minimum", "maximum", "divide"] as const, (op) => ({
    name: `binary ${op} f32, broadcast [64, 1] by [33]`,
    kernel: Kernel.binary(op),
    inputs: () => [uniform("left", [64, 1], -4, 4), uniform("right", [33], 0.5, 4)],
    ...F32,
  })),
  {
    name: "binary power f32",
    kernel: Kernel.binary("power"),
    inputs: () => [uniform("base", [500], 0.1, 3), uniform("exponent", [500], -2, 2)],
    ...TRANSCENDENTAL,
  },
  ...Array.map(
    ["equal", "notEqual", "less", "lessEqual", "greater", "greaterEqual"] as const,
    (op) => ({
      name: `binary ${op} f32`,
      kernel: Kernel.binary(op),
      inputs: () => [whole("cmp left", [20, 1], 0, 5), whole("cmp right", [1, 30], 0, 5)],
      ...EXACT,
    }),
  ),
  ...Array.map(["add", "subtract", "multiply", "minimum", "maximum"] as const, (op) => ({
    name: `binary ${op} i32`,
    kernel: Kernel.binary(op),
    inputs: () => [
      integers("int left", [300], -5000, 5000),
      integers("int right", [300], -5000, 5000),
    ],
    ...EXACT,
  })),
];

const reduceCases = (): ReadonlyArray<Case> => [
  ...Array.map(["sum", "min", "max", "argmin", "argmax"] as const, (op) => ({
    name: `reduce ${op} f32 over 4097 elements`,
    kernel: Kernel.reduce(op),
    inputs: () => [uniform("reduce", [4097], -1, 1)],
    ...F32,
  })),
  {
    name: "reduce prod f32",
    kernel: Kernel.reduce("prod"),
    inputs: () => [uniform("prod", [200], 0.99, 1.01)],
    ...F32,
  },
  ...Array.flatMap([0, 1, -1] as const, (axis) =>
    Array.map(["sum", "max", "argmin"] as const, (op) => ({
      name: `reduce ${op} f32 along axis ${axis} of [37, 129]`,
      kernel: Kernel.reduce(op, { axis }),
      inputs: () => [uniform("axis", [37, 129], -1, 1)],
      ...F32,
    })),
  ),
  {
    name: "reduce sum i32",
    kernel: Kernel.reduce("sum"),
    inputs: () => [integers("int sum", [3000], -100, 100)],
    ...EXACT,
  },
];

const otherCases = (): ReadonlyArray<Case> => [
  {
    name: "cumsum f32, flattened",
    kernel: Kernel.cumsum(),
    inputs: () => [whole("scan", [10, 100], -8, 8)],
    ...EXACT,
  },
  {
    name: "cumsum f32 along axis 1 of [8, 300]",
    kernel: Kernel.cumsum({ axis: 1 }),
    inputs: () => [whole("scan axis", [8, 300], -8, 8)],
    ...EXACT,
  },
  {
    name: "histogram f32, 16 bins over [0, 64], some outside",
    kernel: Kernel.histogram({ bins: 16, min: 0, max: 64 }),
    inputs: () => [whole("histogram", [5000], -8, 72)],
    ...EXACT,
  },
  {
    name: "philox u32 [4099]",
    kernel: Kernel.philox({
      seed: "conformance",
      stream: 2,
      keys: [3, 5],
      dtype: "u32",
      shape: [4099],
    }),
    inputs: () => [],
    ...EXACT,
  },
  {
    name: "philox f32 [16, 33]",
    kernel: Kernel.philox({ seed: 11, dtype: "f32", shape: [16, 33] }),
    inputs: () => [],
    ...EXACT,
  },
];

/**
 * Every case, in a fixed order.
 *
 * @example
 * ```ts
 * import * as ComputeConformance from "@thomasfosterau/effect-ext/ComputeConformance"
 *
 * ComputeConformance.cases().length > 50 // true
 * ```
 *
 * @category cases
 * @since 0.6.0
 */
export const cases = (): ReadonlyArray<Case> => [
  ...unaryCases(),
  ...binaryCases(),
  ...reduceCases(),
  ...otherCases(),
];

const describe = (ndArray: NdArray.NdArray) =>
  `${ndArray.dtype.name} [${ndArray.shape.join(", ")}]`;

/** The first difference beyond the tolerance, if any. */
const difference = (
  expected: NdArray.NdArray,
  actual: NdArray.NdArray,
  rtol: number,
  atol: number,
): Option.Option<string> => {
  if (describe(expected) !== describe(actual)) {
    return Option.some(`expected ${describe(expected)}, got ${describe(actual)}`);
  }
  // No case produces NaN, so a NaN on either side is a difference.
  const pairs = Array.zip(
    Array.map(NdArray.toFlatArray(expected), Number),
    Array.map(NdArray.toFlatArray(actual), Number),
  );
  return Option.map(
    Array.findFirstIndex(
      pairs,
      ([xValue, yValue]) => !(Math.abs(yValue - xValue) <= atol + rtol * Math.abs(xValue)),
    ),
    (index) => `element ${index}: expected ${pairs[index]?.[0]}, got ${pairs[index]?.[1]}`,
  );
};

/** Whether every input and the output of `c` has one of `dtypes`. */
const holds = (current: Case, dtypes: ReadonlyArray<DType.Name>): boolean => {
  const inputs = Array.map(current.inputs(), (input) => ({
    dtype: input.dtype,
    shape: input.shape,
  }));
  const signatures = [...inputs, Kernel.output(current.kernel, inputs)];
  return Array.every(signatures, (signature) => Array.contains(dtypes, signature.dtype.name));
};

/**
 * Runs every case (or those `filter` keeps) on the current backend and on
 * the CPU, returning the cases whose outputs differ. A backend that holds
 * only some element types (a GPU has no `f64`) passes them as `dtypes`, and
 * cases with an input or output of any other type are skipped.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as ComputeConformance from "@thomasfosterau/effect-ext/ComputeConformance"
 *
 * // The CPU backend agrees with itself.
 * const program = ComputeConformance.verify({ filter: (name) => name.startsWith("philox") })
 * console.log(Effect.runSync(program)) // []
 * ```
 *
 * @category running
 * @since 0.6.0
 */
export const verify = (options?: {
  readonly filter?: (name: string) => boolean;
  readonly dtypes?: ReadonlyArray<DType.Name>;
}): Effect.Effect<ReadonlyArray<Mismatch>, ComputeBackend.ComputeError> =>
  Effect.map(
    Effect.forEach(
      Array.filter(
        cases(),
        (current) =>
          (options?.filter?.(current.name) ?? true) &&
          (options?.dtypes === undefined || holds(current, options.dtypes)),
      ),
      (current) =>
        Effect.gen(function* () {
          const inputs = current.inputs();
          const expected = yield* Effect.provideService(
            ComputeBackend.compute(current.kernel, inputs),
            ComputeBackend.ComputeBackend,
            ComputeBackend.cpu,
          );
          const actual = yield* ComputeBackend.compute(current.kernel, inputs);

          return Option.map(difference(expected, actual, current.rtol, current.atol), (reason) => ({
            name: current.name,
            reason,
          }));
        }),
      { concurrency: 1 },
    ),
    Array.getSomes,
  );
