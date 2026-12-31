/**
 * The WebGPU entry points as Effect services. `GpuAdapter` and `GpuDevice`
 * are layers, so code that computes or draws asks for `GpuDevice` and the
 * app (or a test) decides how it is made. A device the layer requested is
 * destroyed with the layer's scope.
 *
 * It runs wherever `navigator.gpu` exists: a window, or a dedicated or shared
 * worker (`WorkerNavigator.gpu`).
 *
 * @since 0.1.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import {
  AdapterUnavailable,
  type CreateError,
  DeviceLost,
  DeviceRequestFailed,
  GpuOutOfMemory,
  GpuValidationError,
  WebGpuUnavailable,
} from "./GpuError.ts";

/**
 * The `GPU` object adapters come from. Defaults to `navigator.gpu` where the
 * context has one, read on first use, else `Option.none()`; provide
 * `Option.some(gpu)` to use another (a test double, say).
 *
 * @since 0.1.0
 * @category context
 */
export const Navigator: Context.Reference<Option.Option<GPU>> = /*#__PURE__*/ Context.Reference(
  "@thomasfosterau/effect-platform-worker-shared/Gpu/Navigator",
  {
    defaultValue: () =>
      Option.flatMap(Option.fromUndefinedOr(globalThis.navigator), (navigator) =>
        Option.fromUndefinedOr<GPU>(navigator.gpu),
      ),
  },
);

/**
 * A WebGPU adapter.
 *
 * @since 0.1.0
 * @category services
 */
export class GpuAdapter extends Context.Service<GpuAdapter, GPUAdapter>()(
  "@thomasfosterau/effect-platform-worker-shared/GpuAdapter",
) {}

/**
 * Asks the {@link Navigator}'s `GPU` for an adapter. Fails with
 * `WebGpuUnavailable` without WebGPU, or `AdapterUnavailable` when the
 * browser offers none.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { GpuAdapter, layerAdapter } from "@thomasfosterau/effect-platform-worker-shared/Gpu"
 *
 * const program = Effect.flip(Effect.provide(GpuAdapter.useSync((adapter) => adapter), layerAdapter()))
 * Effect.runPromise(program).then((error) => console.log(error._tag))
 * // "WebGpuUnavailable" under Node
 * ```
 *
 * @since 0.1.0
 * @category layers
 */
export const layerAdapter = (
  options?: GPURequestAdapterOptions,
): Layer.Layer<GpuAdapter, WebGpuUnavailable | AdapterUnavailable> =>
  Layer.effect(
    GpuAdapter,
    Effect.gen(function* () {
      const navigator = yield* Navigator;
      if (Option.isNone(navigator)) {
        return yield* new WebGpuUnavailable({ reason: "navigator.gpu is missing" });
      }
      const adapter = yield* Effect.tryPromise({
        try: () => navigator.value.requestAdapter(options),
        catch: (cause) => new AdapterUnavailable({ reason: String(cause) }),
      });
      if (adapter === null) {
        return yield* new AdapterUnavailable({ reason: "requestAdapter gave null" });
      }

      return adapter;
    }),
  );

/**
 * What `GpuDevice` provides.
 *
 * @since 0.1.0
 * @category models
 */
export interface Device {
  readonly device: GPUDevice;
  readonly queue: GPUQueue;
  /** Never succeeds; fails with `DeviceLost` when the device goes. */
  readonly awaitLost: Effect.Effect<never, DeviceLost>;
}

/**
 * A WebGPU device and its queue.
 *
 * @since 0.1.0
 * @category services
 */
export class GpuDevice extends Context.Service<GpuDevice, Device>()(
  "@thomasfosterau/effect-platform-worker-shared/GpuDevice",
) {}

/**
 * The `GpuDevice` service for a device, failing `awaitLost` when its
 * `lost` promise settles.
 *
 * @since 0.1.0
 * @category constructors
 */
export const fromDevice = (device: GPUDevice): Device => ({
  device,
  queue: device.queue,
  awaitLost: Effect.flatMap(
    Effect.tryPromise({
      try: () => device.lost,
      catch: (cause) => new DeviceLost({ reason: "unknown", message: String(cause) }),
    }),
    (info) => Effect.fail(new DeviceLost({ reason: info.reason, message: info.message })),
  ),
});

/**
 * Requests a device from the `GpuAdapter`, destroyed when the layer is
 * released.
 *
 * @since 0.1.0
 * @category layers
 */
export const layerDevice = (
  descriptor?: GPUDeviceDescriptor,
): Layer.Layer<GpuDevice, DeviceRequestFailed, GpuAdapter> =>
  Layer.effect(
    GpuDevice,
    Effect.gen(function* () {
      const adapter = yield* GpuAdapter;
      const device = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: () => adapter.requestDevice(descriptor),
          catch: (cause) => new DeviceRequestFailed({ cause }),
        }),
        (data) => Effect.sync(() => data.destroy()),
      );

      return fromDevice(device);
    }),
  );

/**
 * An adapter and a device in one layer.
 *
 * @since 0.1.0
 * @category layers
 */
export const layer = (options?: {
  readonly adapter?: GPURequestAdapterOptions;
  readonly device?: GPUDeviceDescriptor;
}): Layer.Layer<
  GpuDevice | GpuAdapter,
  WebGpuUnavailable | AdapterUnavailable | DeviceRequestFailed
> => Layer.provideMerge(layerDevice(options?.device), layerAdapter(options?.adapter));

/**
 * Wraps a device someone else owns; it is not destroyed when the layer is
 * released.
 *
 * @since 0.1.0
 * @category layers
 */
export const layerFrom = (device: GPUDevice): Layer.Layer<GpuDevice> =>
  Layer.succeed(GpuDevice, fromDevice(device));

/**
 * Runs `self` until it ends or the device is lost, whichever comes first.
 *
 * @since 0.1.0
 * @category device loss
 */
export const untilLost = <A, E, R>(
  self: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | DeviceLost, R | GpuDevice> =>
  GpuDevice.use(({ awaitLost }) => Effect.raceFirst(self, awaitLost));

/**
 * Runs `self` on a device from `device`, and when the device is lost builds
 * the layer again and runs `self` from the start, on the `schedule` (by
 * default straight away, up to three times). Every GPU object `self` made is
 * made again; state it keeps outside the GPU carries on.
 *
 * @since 0.1.0
 * @category device loss
 */
export const retryOnLost = <A, E, R, LE, LR>(
  self: Effect.Effect<A, E, R>,
  device: Layer.Layer<GpuDevice, LE, LR>,
  options?: { readonly schedule?: Schedule.Schedule<unknown> },
): Effect.Effect<A, E | LE | DeviceLost, Exclude<R, GpuDevice> | LR> => {
  const attempt = Effect.scoped(
    Effect.flatMap(Layer.build(Layer.fresh(device)), (context) =>
      Effect.provideContext(untilLost(self), context),
    ),
  );
  const lost = (error: E | LE | DeviceLost): boolean => Schema.is(DeviceLost)(error);
  return options?.schedule === undefined
    ? Effect.retry(attempt, { while: lost, times: 3 })
    : Effect.retry(attempt, { while: lost, schedule: options.schedule });
};

/**
 * Whether resource creation checks for errors. Each check is a round trip
 * to the GPU process, so a release build may turn it off and rely on the
 * device's `uncapturederror` event instead.
 *
 * @since 0.1.0
 * @category context
 */
export const ErrorScopes: Context.Reference<boolean> = /*#__PURE__*/ Context.Reference(
  "@thomasfosterau/effect-platform-worker-shared/Gpu/ErrorScopes",
  { defaultValue: () => true },
);

/**
 * What an error-scoped call made, and what its scopes caught.
 *
 * @since 0.1.0
 * @category models
 */
export interface Scoped<A> {
  readonly value: A;
  readonly error: Option.Option<CreateError>;
}

const caught = (
  label: string,
  memory: Option.Option<GPUError>,
  invalid: Option.Option<GPUError>,
): Option.Option<CreateError> =>
  Option.orElse(
    Option.map(
      memory,
      (error): CreateError => new GpuOutOfMemory({ label, message: error.message }),
    ),
    () =>
      Option.map(
        invalid,
        (error): CreateError => new GpuValidationError({ label, message: error.message }),
      ),
  );

/** What a popped scope caught. A rejected pop (a lost device) tells us nothing more. */
const popped = (
  pop: ReturnType<GPUDevice["popErrorScope"]>,
): Effect.Effect<Option.Option<GPUError>> =>
  Effect.orElseSucceed(
    Effect.map(
      Effect.tryPromise({
        try: () => pop,
        catch: (cause) =>
          new GpuValidationError({ label: "popErrorScope", message: String(cause) }),
      }),
      (error) => Option.fromNullOr(error),
    ),
    () => Option.none(),
  );

/**
 * Runs `make` inside validation and out-of-memory error scopes, and returns
 * its value with whatever the scopes caught. Push, create and pop happen in
 * one synchronous step, so fibers interleaving cannot mix up the scopes. A
 * throw from `make` is a defect, after both scopes are popped.
 *
 * @since 0.1.0
 * @category error scopes
 */
export const withErrorScopes = <A>(
  label: string,
  make: (device: GPUDevice) => A,
): Effect.Effect<Scoped<A>, never, GpuDevice> =>
  Effect.gen(function* () {
    const { device } = yield* GpuDevice;
    if (!(yield* ErrorScopes)) return { value: make(device), error: Option.none() };
    // Push, make and pop in one synchronous step; always pop both, or the
    // device's scope stack is left unbalanced.
    const step = yield* Effect.sync(() => {
      device.pushErrorScope("validation");
      device.pushErrorScope("out-of-memory");
      const made = Result.try(() => make(device));
      const memory = device.popErrorScope();
      const invalid = device.popErrorScope();
      return { made, memory, invalid };
    });
    const scopes = yield* Effect.all([popped(step.memory), popped(step.invalid)], {
      concurrency: 1,
    });
    const value = yield* Result.match(step.made, {
      onSuccess: Effect.succeed,
      onFailure: Effect.die,
    });

    return { value, error: caught(label, scopes[0], scopes[1]) };
  });

/**
 * As {@link withErrorScopes}, failing with what the scopes caught.
 *
 * @since 0.1.0
 * @category error scopes
 */
export const checked = <A>(
  label: string,
  make: (device: GPUDevice) => A,
): Effect.Effect<A, CreateError, GpuDevice> =>
  Effect.flatMap(withErrorScopes(label, make), ({ value, error }) =>
    Option.match(error, { onNone: () => Effect.succeed(value), onSome: Effect.fail }),
  );
