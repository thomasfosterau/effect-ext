/**
 * Shader modules and pipelines, with the compiler's and the driver's
 * complaints as typed failures. Pipelines are built asynchronously, off the
 * main thread where the browser can.
 *
 * @since 0.1.0
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import type { Labelled } from "./GpuBuffer.ts";
import { type CreateError, PipelineError, ShaderCompileError, ShaderMessage } from "./GpuError.ts";
import { GpuDevice, withErrorScopes } from "./Gpu.ts";

/**
 * Compiles WGSL, failing with the compiler's error messages if it has any.
 * Browsers also report bad WGSL to the validation scope; the compiler's
 * messages carry positions, so they win.
 *
 * @since 0.1.0
 * @category constructors
 */
export const shaderModule = (
  label: string,
  code: string,
): Effect.Effect<GPUShaderModule, ShaderCompileError | CreateError, GpuDevice> =>
  Effect.gen(function* () {
    const { value: module, error } = yield* withErrorScopes(label, (device) =>
      device.createShaderModule({ label, code }),
    );
    const info = yield* Effect.tryPromise({
      try: () => module.getCompilationInfo(),
      catch: (cause) =>
        new ShaderCompileError({
          label,
          messages: [
            new ShaderMessage({ type: "error", line: 0, column: 0, message: String(cause) }),
          ],
        }),
    });
    const errors = Arr.filter(info.messages, (m) => m.type === "error");
    if (Arr.isReadonlyArrayNonEmpty(errors)) {
      return yield* new ShaderCompileError({
        label,
        messages: Arr.map(
          errors,
          (m) =>
            new ShaderMessage({
              type: m.type,
              line: m.lineNum,
              column: m.linePos,
              message: m.message,
            }),
        ),
      });
    }
    if (Option.isSome(error)) return yield* error.value;
    return module;
  });

const pipelineError = (label: string) => (cause: unknown) =>
  new PipelineError({
    label,
    reason: P.hasProperty(cause, "reason") && P.isString(cause.reason) ? cause.reason : "unknown",
    message:
      P.hasProperty(cause, "message") && P.isString(cause.message) ? cause.message : String(cause),
  });

/**
 * A render pipeline.
 *
 * @since 0.1.0
 * @category constructors
 */
export const renderPipeline = (
  descriptor: Labelled<GPURenderPipelineDescriptor>,
): Effect.Effect<GPURenderPipeline, PipelineError, GpuDevice> =>
  GpuDevice.use(({ device }) =>
    Effect.tryPromise({
      try: () => device.createRenderPipelineAsync(descriptor),
      catch: pipelineError(descriptor.label),
    }),
  );

/**
 * A compute pipeline.
 *
 * @since 0.1.0
 * @category constructors
 */
export const computePipeline = (
  descriptor: Labelled<GPUComputePipelineDescriptor>,
): Effect.Effect<GPUComputePipeline, PipelineError, GpuDevice> =>
  GpuDevice.use(({ device }) =>
    Effect.tryPromise({
      try: () => device.createComputePipelineAsync(descriptor),
      catch: pipelineError(descriptor.label),
    }),
  );
