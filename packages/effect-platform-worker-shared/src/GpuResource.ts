/**
 * Textures, query sets, samplers, bind groups and their layouts. Textures and
 * query sets hold GPU memory, so they are scoped and destroyed when their
 * scope closes; the rest are checked through error scopes.
 *
 * @since 0.1.0
 */
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { Labelled } from "./GpuBuffer.ts";
import type { CreateError } from "./GpuError.ts";
import { checked, type GpuDevice } from "./Gpu.ts";

/**
 * `GPUTextureUsage`'s flags.
 *
 * @since 0.1.0
 * @category constants
 */
export const TextureUsage = {
  COPY_SRC: 0x1,
  COPY_DST: 0x2,
  TEXTURE_BINDING: 0x4,
  STORAGE_BINDING: 0x8,
  RENDER_ATTACHMENT: 0x10,
} as const;

/**
 * `GPUShaderStage`'s flags.
 *
 * @since 0.1.0
 * @category constants
 */
export const ShaderStage = { VERTEX: 0x1, FRAGMENT: 0x2, COMPUTE: 0x4 } as const;

/**
 * A texture, destroyed when the scope closes.
 *
 * @since 0.1.0
 * @category constructors
 */
export const texture = (
  descriptor: Labelled<GPUTextureDescriptor>,
): Effect.Effect<GPUTexture, CreateError, GpuDevice | Scope.Scope> =>
  Effect.acquireRelease(
    checked(descriptor.label, (device) => device.createTexture(descriptor)),
    (target) => Effect.sync(() => target.destroy()),
  );

/**
 * A query set, destroyed when the scope closes.
 *
 * @since 0.1.0
 * @category constructors
 */
export const querySet = (
  descriptor: Labelled<GPUQuerySetDescriptor>,
): Effect.Effect<GPUQuerySet, CreateError, GpuDevice | Scope.Scope> =>
  Effect.acquireRelease(
    checked(descriptor.label, (device) => device.createQuerySet(descriptor)),
    (query) => Effect.sync(() => query.destroy()),
  );

/**
 * @since 0.1.0
 * @category constructors
 */
export const sampler = (
  descriptor: Labelled<GPUSamplerDescriptor>,
): Effect.Effect<GPUSampler, CreateError, GpuDevice> =>
  checked(descriptor.label, (device) => device.createSampler(descriptor));

/**
 * @since 0.1.0
 * @category constructors
 */
export const bindGroupLayout = (
  descriptor: Labelled<GPUBindGroupLayoutDescriptor>,
): Effect.Effect<GPUBindGroupLayout, CreateError, GpuDevice> =>
  checked(descriptor.label, (device) => device.createBindGroupLayout(descriptor));

/**
 * @since 0.1.0
 * @category constructors
 */
export const pipelineLayout = (
  descriptor: Labelled<GPUPipelineLayoutDescriptor>,
): Effect.Effect<GPUPipelineLayout, CreateError, GpuDevice> =>
  checked(descriptor.label, (device) => device.createPipelineLayout(descriptor));

/**
 * @since 0.1.0
 * @category constructors
 */
export const bindGroup = (
  descriptor: Labelled<GPUBindGroupDescriptor>,
): Effect.Effect<GPUBindGroup, CreateError, GpuDevice> =>
  checked(descriptor.label, (device) => device.createBindGroup(descriptor));
