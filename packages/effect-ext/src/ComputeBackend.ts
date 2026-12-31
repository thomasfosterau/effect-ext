/**
 * A device that runs `Kernel`s over arrays it holds. Arrays are uploaded to
 * the backend once and stay there as `Resident` handles across kernel runs,
 * so a GPU backend can chain steps on the device and read back only what is
 * needed. The current backend is a `Context.Reference` that defaults to
 * {@link cpu}, which runs the kernels with `Ufunc`.
 *
 * @since 0.6.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Allocator from "./Allocator.ts";
import type * as DType from "./DType.ts";
import * as internalCpu from "./internal/compute/cpu.ts";
import * as Kernel from "./Kernel.ts";
import * as NdArray from "./NdArray.ts";
import { InvalidArgumentError } from "./Panic.ts";

/**
 * @category type ids
 * @since 0.6.0
 */
export const ResidentTypeId = "~effect-ext/ComputeBackend/Resident" as const;

/**
 * @category type ids
 * @since 0.6.0
 */
export type ResidentTypeId = typeof ResidentTypeId;

/**
 * An array held by a backend: on the CPU, an `NdArray`; on a GPU, a buffer
 * on the device. Only the backend that made it can run kernels on it.
 *
 * @category models
 * @since 0.6.0
 */
export interface Resident<N extends DType.Name = DType.Name> {
  readonly [ResidentTypeId]: ResidentTypeId;
  /** The name of the backend that holds it. */
  readonly backend: string;
  readonly dtype: DType.DType<N>;
  readonly shape: ReadonlyArray<number>;
}

/**
 * A backend could not hold or run something: the device was lost, a
 * pipeline failed to compile, or memory ran out.
 *
 * @example
 * ```ts
 * import * as ComputeBackend from "@thomasfosterau/effect-ext/ComputeBackend"
 *
 * const error = new ComputeBackend.ComputeError({
 *   backend: "webgpu",
 *   operation: "run",
 *   reason: "device lost",
 * })
 * console.log(error.message) // webgpu: run failed: device lost
 * ```
 *
 * @category errors
 * @since 0.6.0
 */
export class ComputeError extends Schema.TaggedError<
  ComputeError,
  { readonly brand: unique symbol }
>()("ComputeError", {
  backend: Schema.String,
  operation: Schema.String,
  reason: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return `${this.backend}: ${this.operation} failed: ${this.reason}`;
  }
}

/**
 * What a backend provides. `run` writes `output`, whose signature must be
 * `Kernel.output(kernel, inputs)`; a mismatch is a defect, as are inputs
 * from another backend.
 *
 * @category models
 * @since 0.6.0
 */
export interface Backend {
  readonly name: string;
  /** Copies an array onto the backend, for the life of the scope. */
  readonly upload: <N extends DType.Name>(
    array: NdArray.NdArray<N>,
  ) => Effect.Effect<Resident<N>, ComputeError, Scope.Scope>;
  /** A zeroed array on the backend, for the life of the scope. */
  readonly allocate: <N extends DType.Name>(
    dtype: DType.DType<N>,
    shape: ReadonlyArray<number>,
  ) => Effect.Effect<Resident<N>, ComputeError, Scope.Scope>;
  readonly run: (
    kernel: Kernel.Kernel,
    inputs: ReadonlyArray<Resident>,
    output: Resident,
  ) => Effect.Effect<void, ComputeError>;
  /** Copies an array back as a new `NdArray` from the current `Allocator`. */
  readonly download: <N extends DType.Name>(
    resident: Resident<N>,
  ) => Effect.Effect<NdArray.NdArray<N>, ComputeError>;
}

class CpuResident<N extends DType.Name> implements Resident<N> {
  readonly [ResidentTypeId] = ResidentTypeId;
  readonly backend = "cpu";
  readonly array: NdArray.NdArray<N>;
  constructor(array: NdArray.NdArray<N>) {
    this.array = array;
  }
  get dtype(): DType.DType<N> {
    return this.array.dtype;
  }
  get shape(): ReadonlyArray<number> {
    return this.array.shape;
  }
}

const cpuArray = <N extends DType.Name>(
  operation: string,
  resident: Resident<N>,
): NdArray.NdArray<N> => {
  if (!(resident instanceof CpuResident)) {
    throw new InvalidArgumentError({
      operation,
      reason: `the array is held by the ${resident.backend} backend, not the cpu backend`,
    });
  }
  return resident.array;
};

const allocationFailed =
  (operation: string) =>
  (error: Allocator.AllocationError): ComputeError =>
    new ComputeError({ backend: "cpu", operation, reason: error.message, cause: error });

const sameSignature = (left: Kernel.Signature, right: Kernel.Signature): boolean =>
  left.dtype === right.dtype &&
  left.shape.length === right.shape.length &&
  left.shape.every((shapeEntry, index) => shapeEntry === right.shape[index]);

/**
 * Checks `output` against the kernel's signature for `inputs`, panicking with
 * an `InvalidArgumentError` when they differ: for backends to call at the
 * start of `run`.
 *
 * @example
 * ```ts
 * import * as ComputeBackend from "@thomasfosterau/effect-ext/ComputeBackend"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as Kernel from "@thomasfosterau/effect-ext/Kernel"
 *
 * const vector = { dtype: DType.f32, shape: [4] }
 * ComputeBackend.checkSignature(Kernel.unary("exp"), [vector], vector) // passes
 * ```
 *
 * @category validation
 * @since 0.6.0
 */
export const checkSignature = (
  kernel: Kernel.Kernel,
  inputs: ReadonlyArray<Kernel.Signature>,
  output: Kernel.Signature,
): void => {
  const expected = Kernel.output(kernel, inputs);
  if (!sameSignature(expected, output)) {
    throw new InvalidArgumentError({
      operation: `ComputeBackend.run(${kernel._tag})`,
      reason: `output must be ${expected.dtype.name} [${expected.shape.join(", ")}], got ${output.dtype.name} [${output.shape.join(", ")}]`,
    });
  }
};

/**
 * The CPU backend: residents are `NdArray`s from the current `Allocator`,
 * and an upload shares the array's memory rather than copying it.
 *
 * @category backends
 * @since 0.6.0
 */
export const cpu: Backend = {
  name: "cpu",
  upload: (array) => Effect.succeed(new CpuResident(array)),
  allocate: (dtype, shape) =>
    Effect.map(
      Effect.mapError(NdArray.zerosScoped(dtype, shape), allocationFailed("allocate")),
      (array) => new CpuResident(array),
    ),
  run: (kernel, inputs, output) =>
    Effect.suspend(() => {
      checkSignature(kernel, inputs, output);
      return Effect.mapError(
        internalCpu.run(
          kernel,
          inputs.map((input) => cpuArray("ComputeBackend.run", input)),
          cpuArray("ComputeBackend.run", output),
        ),
        allocationFailed("run"),
      );
    }),
  download: (resident) =>
    Effect.suspend(() =>
      Effect.mapError(
        NdArray.copy(cpuArray("ComputeBackend.download", resident)),
        allocationFailed("download"),
      ),
    ),
};

/**
 * The current backend. Defaults to {@link cpu}.
 *
 * @category references
 * @since 0.6.0
 */
export const ComputeBackend: Context.Reference<Backend> = Context.Reference<Backend>(
  "@thomasfosterau/effect-ext/ComputeBackend",
  { defaultValue: () => cpu },
);

/**
 * A layer that installs `backend` as the current backend.
 *
 * @example
 * ```ts
 * import * as ComputeBackend from "@thomasfosterau/effect-ext/ComputeBackend"
 *
 * const layer = ComputeBackend.layer(ComputeBackend.cpu)
 * ```
 *
 * @category layers
 * @since 0.6.0
 */
export const layer = (backend: Backend): Layer.Layer<never> =>
  Layer.succeed(ComputeBackend, backend);

/**
 * Runs one kernel on the current backend: uploads the inputs, allocates the
 * output, runs, and downloads the result. For several steps on the same
 * data, use the backend's residents directly so the data stays put.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as ComputeBackend from "@thomasfosterau/effect-ext/ComputeBackend"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as Kernel from "@thomasfosterau/effect-ext/Kernel"
 * import * as NdArray from "@thomasfosterau/effect-ext/NdArray"
 *
 * const program = Effect.gen(function* () {
 *   const xs = yield* NdArray.fromArray(DType.f32, [1, 2, 3, 4])
 *   const total = yield* ComputeBackend.compute(Kernel.reduce("sum"), [xs])
 *   return NdArray.toArray(total)
 * })
 * console.log(Effect.runSync(program)) // 10
 * ```
 *
 * @category running
 * @since 0.6.0
 */
export const compute = (
  kernel: Kernel.Kernel,
  inputs: ReadonlyArray<NdArray.NdArray>,
): Effect.Effect<NdArray.NdArray, ComputeError> =>
  Effect.scoped(
    Effect.gen(function* () {
      const backend = yield* ComputeBackend;
      const residents = yield* Effect.forEach(inputs, backend.upload, { concurrency: 1 });
      const signature = Kernel.output(kernel, inputs);
      const output = yield* backend.allocate(signature.dtype, signature.shape);
      yield* backend.run(kernel, residents, output);
      return yield* backend.download(output);
    }),
  );
