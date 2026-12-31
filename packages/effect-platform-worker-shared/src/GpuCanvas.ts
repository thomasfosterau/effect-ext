/**
 * A canvas configured for the device, for the life of the layer's scope. It
 * takes an `HTMLCanvasElement` or an `OffscreenCanvas`, so it renders from a
 * worker too.
 *
 * @since 0.1.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { CanvasUnavailable } from "./GpuError.ts";
import { GpuDevice, Navigator } from "./Gpu.ts";

/**
 * What the layer needs of a canvas: an `HTMLCanvasElement` or an
 * `OffscreenCanvas` (so it renders from a worker too), or a test double.
 *
 * @since 0.1.0
 * @category models
 */
export interface CanvasLike {
  getContext(contextId: "webgpu"): unknown;
}

/**
 * What `GpuCanvas` provides.
 *
 * @since 0.1.0
 * @category models
 */
export interface Canvas {
  readonly canvas: CanvasLike;
  readonly context: GPUCanvasContext;
  readonly format: GPUTextureFormat;
}

/**
 * A canvas the device draws into.
 *
 * @since 0.1.0
 * @category services
 */
export class GpuCanvas extends Context.Service<GpuCanvas, Canvas>()(
  "@thomasfosterau/effect-platform-worker-shared/GpuCanvas",
) {}

const isGpuContext = (context: unknown): context is GPUCanvasContext =>
  Predicate.hasProperty(context, "getCurrentTexture") &&
  Predicate.hasProperty(context, "configure");

/** The canvas's `webgpu` context, if it gives one. */
const webgpuContext = (canvas: CanvasLike): Option.Option<GPUCanvasContext> =>
  Option.liftPredicate(canvas.getContext("webgpu"), isGpuContext);

/**
 * Configures `canvas` for the `GpuDevice`, unconfigured when the layer is
 * released. The format defaults to the `GPU`'s preferred canvas format
 * (`bgra8unorm` where there is no `GPU` to ask), and the alpha mode to
 * `opaque`.
 *
 * @since 0.1.0
 * @category layers
 */
export const layer = (
  canvas: CanvasLike,
  options?: {
    readonly format?: GPUTextureFormat;
    readonly alphaMode?: GPUCanvasAlphaMode;
  },
): Layer.Layer<GpuCanvas, CanvasUnavailable, GpuDevice> =>
  Layer.effect(
    GpuCanvas,
    Effect.gen(function* () {
      const { device } = yield* GpuDevice;
      const navigator = yield* Navigator;
      const format =
        options?.format ??
        Option.match(navigator, {
          onNone: (): GPUTextureFormat => "bgra8unorm",
          onSome: (gpu) => gpu.getPreferredCanvasFormat(),
        });
      const context = yield* Effect.acquireRelease(
        Effect.suspend(() =>
          Option.match(webgpuContext(canvas), {
            onNone: () =>
              Effect.fail(new CanvasUnavailable({ reason: 'getContext("webgpu") gave null' })),
            onSome: (ctx) => {
              ctx.configure({ device, format, alphaMode: options?.alphaMode ?? "opaque" });
              return Effect.succeed(ctx);
            },
          }),
        ),
        (ctx) => Effect.sync(() => ctx.unconfigure()),
      );

      return { canvas, context, format };
    }),
  );

/**
 * The canvas's texture for this frame, as a colour attachment that clears
 * to `clear` and stores.
 *
 * @since 0.1.0
 * @category rendering
 */
export const target = (
  clear: GPUColor = [0, 0, 0, 1],
): Effect.Effect<GPURenderPassColorAttachment, never, GpuCanvas> =>
  GpuCanvas.useSync(({ context }) => ({
    view: context.getCurrentTexture().createView(),
    clearValue: clear,
    loadOp: "clear",
    storeOp: "store",
  }));
