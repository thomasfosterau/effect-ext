/**
 * Everything WebGPU can say went wrong, as tagged errors. WebGPU reports most
 * mistakes asynchronously (error scopes, `device.lost`, compilation info,
 * pipeline promises), which plain WebGPU code easily misses; here each one
 * fails the Effect that caused it.
 *
 * @since 0.1.0
 */
import * as Schema from "effect/Schema";

/**
 * `navigator.gpu` is missing: this browser, worker or runtime has no WebGPU.
 *
 * @since 0.1.0
 * @category errors
 */
export class WebGpuUnavailable extends Schema.TaggedError<
  WebGpuUnavailable,
  { readonly brand: unique symbol }
>()("WebGpuUnavailable", { reason: Schema.String }) {}

/**
 * `requestAdapter` gave nothing: a blocklisted GPU, or the browser said no.
 *
 * @since 0.1.0
 * @category errors
 */
export class AdapterUnavailable extends Schema.TaggedError<
  AdapterUnavailable,
  { readonly brand: unique symbol }
>()("AdapterUnavailable", { reason: Schema.String }) {}

/**
 * `requestDevice` rejected, such as for a limit or feature the adapter lacks.
 *
 * @since 0.1.0
 * @category errors
 */
export class DeviceRequestFailed extends Schema.TaggedError<
  DeviceRequestFailed,
  { readonly brand: unique symbol }
>()("DeviceRequestFailed", { cause: Schema.Defect() }) {}

/**
 * The device went away: a driver reset, a GPU process crash, a phone
 * reclaiming memory in the background. Everything made from it is dead;
 * build the device layer again.
 *
 * @since 0.1.0
 * @category errors
 */
export class DeviceLost extends Schema.TaggedError<DeviceLost, { readonly brand: unique symbol }>()(
  "DeviceLost",
  {
    reason: Schema.String,
    message: Schema.String,
  },
) {}

/**
 * An API call was invalid: a bad descriptor, the wrong usage flags, a size
 * past a limit.
 *
 * @since 0.1.0
 * @category errors
 */
export class GpuValidationError extends Schema.TaggedError<
  GpuValidationError,
  { readonly brand: unique symbol }
>()("GpuValidationError", { label: Schema.String, message: Schema.String }) {}

/**
 * An allocation failed. Worth catching: drop a quality tier and try again.
 *
 * @since 0.1.0
 * @category errors
 */
export class GpuOutOfMemory extends Schema.TaggedError<
  GpuOutOfMemory,
  { readonly brand: unique symbol }
>()("GpuOutOfMemory", {
  label: Schema.String,
  message: Schema.String,
}) {}

/**
 * One message from the WGSL compiler, at a 1-based line and column.
 *
 * @since 0.1.0
 * @category models
 */
export class ShaderMessage extends Schema.Class<ShaderMessage, { readonly brand: unique symbol }>(
  "ShaderMessage",
)({
  type: Schema.String,
  line: Schema.Int,
  column: Schema.Int,
  message: Schema.String,
}) {}

/**
 * WGSL that does not compile, with the compiler's error messages.
 *
 * @since 0.1.0
 * @category errors
 */
export class ShaderCompileError extends Schema.TaggedError<
  ShaderCompileError,
  { readonly brand: unique symbol }
>()("ShaderCompileError", { label: Schema.String, messages: Schema.Array(ShaderMessage) }) {}

/**
 * Pipeline creation rejected: a layout mismatch, a bad entry point.
 *
 * @since 0.1.0
 * @category errors
 */
export class PipelineError extends Schema.TaggedError<
  PipelineError,
  { readonly brand: unique symbol }
>()("PipelineError", {
  label: Schema.String,
  reason: Schema.String,
  message: Schema.String,
}) {}

/**
 * Mapping a buffer for reading failed, usually because the device was lost
 * or the buffer destroyed first.
 *
 * @since 0.1.0
 * @category errors
 */
export class MapError extends Schema.TaggedError<MapError, { readonly brand: unique symbol }>()(
  "MapError",
  {
    label: Schema.String,
    message: Schema.String,
  },
) {}

/**
 * The canvas gave no `webgpu` context, usually because it already has
 * another kind.
 *
 * @since 0.1.0
 * @category errors
 */
export class CanvasUnavailable extends Schema.TaggedError<
  CanvasUnavailable,
  { readonly brand: unique symbol }
>()("CanvasUnavailable", { reason: Schema.String }) {}

/**
 * What any resource creation can fail with.
 *
 * @since 0.1.0
 * @category errors
 */
export type CreateError = GpuValidationError | GpuOutOfMemory;
