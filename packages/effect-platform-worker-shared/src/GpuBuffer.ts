/**
 * GPU buffers as scoped resources, written and read through a layout, so one
 * layout describes the bytes on both sides. An effect-ext `Layout` is one:
 * `Layout.vector`, `Layout.matrix` and `Layout.wgslIssues` match WGSL.
 *
 * @since 0.1.0
 */
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { type CreateError, MapError } from "./GpuError.ts";
import { checked, GpuDevice } from "./Gpu.ts";

/**
 * `GPUBufferUsage`'s flags, defined here so they exist where the global does
 * not (a worker without WebGPU, a test runner).
 *
 * @since 0.1.0
 * @category constants
 */
export const BufferUsage = {
  MAP_READ: 0x1,
  MAP_WRITE: 0x2,
  COPY_SRC: 0x4,
  COPY_DST: 0x8,
  INDEX: 0x10,
  VERTEX: 0x20,
  UNIFORM: 0x40,
  STORAGE: 0x80,
  INDIRECT: 0x100,
  QUERY_RESOLVE: 0x200,
} as const;

/**
 * `GPUMapMode`'s flags.
 *
 * @since 0.1.0
 * @category constants
 */
export const MapMode = { READ: 0x1, WRITE: 0x2 } as const;

/**
 * A descriptor with a label, which every error names.
 *
 * @since 0.1.0
 * @category models
 */
export type Labelled<D> = D & { readonly label: string };

/**
 * A buffer, destroyed when the scope closes.
 *
 * @since 0.1.0
 * @category constructors
 */
export const make = (
  descriptor: Labelled<GPUBufferDescriptor>,
): Effect.Effect<GPUBuffer, CreateError, GpuDevice | Scope.Scope> =>
  Effect.acquireRelease(
    checked(descriptor.label, (device) => device.createBuffer(descriptor)),
    (buffer) => Effect.sync(() => buffer.destroy()),
  );

const align4 = (count: number) => Math.ceil(count / 4) * 4;

const bytesOf = (data: ArrayBuffer | ArrayBufferView<ArrayBuffer>) =>
  data instanceof ArrayBuffer
    ? new Uint8Array(data)
    : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

/**
 * A buffer holding `data` from creation, padded to a multiple of 4 bytes.
 *
 * @since 0.1.0
 * @category constructors
 */
export const fromData = (
  label: string,
  usage: GPUBufferUsageFlags,
  data: ArrayBuffer | ArrayBufferView<ArrayBuffer>,
): Effect.Effect<GPUBuffer, CreateError, GpuDevice | Scope.Scope> =>
  Effect.map(
    make({ label, size: align4(bytesOf(data).byteLength), usage, mappedAtCreation: true }),
    (buffer) => {
      new Uint8Array(buffer.getMappedRange()).set(bytesOf(data));
      buffer.unmap();
      return buffer;
    },
  );

/**
 * How a value sits in bytes: its `size`, and how to `read` and `write` it at
 * a byte offset. Structural, so an effect-ext `Layout` fits without this
 * package depending on effect-ext.
 *
 * @since 0.1.0
 * @category models
 */
export interface LayoutLike<A> {
  readonly size: number;
  read(view: DataView, byteOffset: number): A;
  write(view: DataView, byteOffset: number, value: A): void;
}

/**
 * Encodes `values` with `layout`, one every `layout.size` bytes, as the
 * GPU reads them.
 *
 * @example
 * ```ts
 * import { encode, type LayoutLike } from "@thomasfosterau/effect-platform-worker-shared/GpuBuffer"
 *
 * // WGSL `struct Light { direction: vec3f, intensity: f32 }`: 16 bytes.
 * const Light: LayoutLike<{ direction: [number, number, number]; intensity: number }> = {
 *   size: 16,
 *   read: (view, at) => ({
 *     direction: [0, 4, 8].map((k) => view.getFloat32(at + k, true)) as [number, number, number],
 *     intensity: view.getFloat32(at + 12, true),
 *   }),
 *   write: (view, at, { direction, intensity }) => {
 *     direction.forEach((v, k) => view.setFloat32(at + 4 * k, v, true))
 *     view.setFloat32(at + 12, intensity, true)
 *   },
 * }
 * const bytes = encode(Light, [{ direction: [0, 1, 0], intensity: 2 }])
 * console.log(bytes.byteLength, new Float32Array(bytes)[3])
 * // → 16 2
 * ```
 *
 * @since 0.1.0
 * @category encoding
 */
export const encode = <A>(layout: LayoutLike<A>, values: ReadonlyArray<A>): ArrayBuffer => {
  const data = new ArrayBuffer(align4(layout.size * values.length));
  const view = new DataView(data);
  values.forEach((value, index) => layout.write(view, index * layout.size, value));
  return data;
};

/**
 * Writes `values` into `buffer` (which needs `COPY_DST`) at byte `offset`,
 * through the queue.
 *
 * @since 0.1.0
 * @category writing
 */
export const write = <A>(
  buffer: GPUBuffer,
  layout: LayoutLike<A>,
  values: ReadonlyArray<A>,
  options?: { readonly offset?: number },
): Effect.Effect<void, never, GpuDevice> =>
  GpuDevice.useSync(({ queue }) =>
    queue.writeBuffer(buffer, options?.offset ?? 0, encode(layout, values)),
  );

/**
 * Reads `count` values of `layout` back from `source` (which needs
 * `COPY_SRC`), such as what a compute pass wrote: copied to a mappable
 * buffer, waited for, and decoded with the layout that wrote them. The
 * staging buffer is destroyed when this ends. A round trip to the GPU, so
 * for results, tests and tools rather than every frame.
 *
 * @since 0.1.0
 * @category reading
 */
export const read = <A>(
  label: string,
  source: GPUBuffer,
  layout: LayoutLike<A>,
  options?: { readonly count?: number; readonly offset?: number },
): Effect.Effect<Array<A>, CreateError | MapError, GpuDevice> =>
  Effect.scoped(
    Effect.gen(function* () {
      const { device, queue } = yield* GpuDevice;
      const count = options?.count ?? 1;
      const size = align4(layout.size * count);
      const staging = yield* make({
        label: `${label} read back`,
        size,
        usage: BufferUsage.MAP_READ | BufferUsage.COPY_DST,
      });
      const encoder = device.createCommandEncoder({ label: `${label} read back` });
      encoder.copyBufferToBuffer(source, options?.offset ?? 0, staging, 0, size);
      queue.submit([encoder.finish()]);
      yield* Effect.tryPromise({
        try: () => staging.mapAsync(MapMode.READ),
        catch: (cause) => new MapError({ label, message: String(cause) }),
      });

      const view = new DataView(staging.getMappedRange(0, size).slice(0));
      staging.unmap();
      return Array.from({ length: count }, (_, index) => layout.read(view, index * layout.size));
    }),
  );
