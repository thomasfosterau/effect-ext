/**
 * Recording and submitting commands. `submit` gives its body a command
 * encoder as the `Encoder` service and submits once the body is done; passes
 * are scoped, so they are always ended, even if the body fails.
 *
 * Keep the hot path plain: an Effect per submit and per pass, then an
 * ordinary loop over draws or dispatches inside `Effect.sync`.
 *
 * @since 0.1.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { GpuDevice } from "./Gpu.ts";

/**
 * The command encoder `submit` is recording into.
 *
 * @since 0.1.0
 * @category services
 */
export class Encoder extends Context.Service<Encoder, GPUCommandEncoder>()(
  "@thomasfosterau/effect-platform-worker-shared/Encoder",
) {}

/**
 * Runs `body` with a fresh `Encoder` and submits what it recorded; nothing
 * is submitted if `body` fails.
 *
 * @since 0.1.0
 * @category submitting
 */
export const submit = <A, E, R>(
  body: Effect.Effect<A, E, R>,
  descriptor?: GPUCommandEncoderDescriptor,
): Effect.Effect<A, E, GpuDevice | Exclude<R, Encoder>> =>
  Effect.gen(function* () {
    const { device, queue } = yield* GpuDevice;
    const encoder = device.createCommandEncoder(descriptor);
    const result = yield* Effect.provideService(body, Encoder, encoder);

    queue.submit([encoder.finish()]);
    return result;
  });

/**
 * A render pass, ended when its scope closes.
 *
 * @since 0.1.0
 * @category passes
 */
export const renderPass = (
  descriptor: GPURenderPassDescriptor,
): Effect.Effect<GPURenderPassEncoder, never, Encoder | Scope.Scope> =>
  Effect.acquireRelease(
    Encoder.useSync((encoder) => encoder.beginRenderPass(descriptor)),
    (pass) => Effect.sync(() => pass.end()),
  );

/**
 * A compute pass, ended when its scope closes.
 *
 * @since 0.1.0
 * @category passes
 */
export const computePass = (
  descriptor?: GPUComputePassDescriptor,
): Effect.Effect<GPUComputePassEncoder, never, Encoder | Scope.Scope> =>
  Effect.acquireRelease(
    Encoder.useSync((encoder) => encoder.beginComputePass(descriptor)),
    (pass) => Effect.sync(() => pass.end()),
  );
