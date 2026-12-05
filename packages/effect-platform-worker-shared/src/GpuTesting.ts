/**
 * A pretend WebGPU for tests: enough of `GPU`, `GPUAdapter` and `GPUDevice`
 * to exercise lifetimes, error scopes, shader messages, pipeline failures,
 * device loss, passes and buffer contents without a GPU. It runs no shader:
 * buffers hold what was written or copied into them, and nothing else.
 *
 * @since 0.1.0
 */
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type { AdapterUnavailable, DeviceRequestFailed, WebGpuUnavailable } from "./GpuError.ts";
import { type GpuAdapter, type GpuDevice, layer as gpuLayer, Navigator } from "./Gpu.ts";

/**
 * Something the fake made, and whether it has been destroyed.
 *
 * @since 0.1.0
 * @category models
 */
export interface FakeObject {
  readonly kind: string;
  readonly label: string;
  destroyed: boolean;
}

/**
 * A fake `GPU` and the levers and records a test reads.
 *
 * @since 0.1.0
 * @category models
 */
export interface FakeGpu {
  readonly gpu: GPU;
  /** Every object every device made, in creation order. */
  readonly created: Array<FakeObject>;
  /** How many devices were requested (a rebuild after loss asks again). */
  readonly devicesRequested: () => number;
  /** The newest device. */
  readonly device: () => GPUDevice;
  /** Error scopes pushed and not yet popped on the newest device. */
  readonly openScopes: () => number;
  /** The next object created reports this error to its error scope. */
  readonly failNext: (filter: GPUErrorFilter, message: string) => void;
  /** Shader code containing `marker` compiles with this error at line 3, column 7. */
  readonly shaderError: (marker: string, message: string) => void;
  /** The next pipeline creation rejects as a `GPUPipelineError` would. */
  readonly rejectNextPipeline: (reason: string, message: string) => void;
  /** The next `mapAsync` rejects. */
  readonly rejectNextMap: (message: string) => void;
  /** Loses the newest device. */
  readonly lose: (reason: GPUDeviceLostReason, message: string) => void;
  /** Pass events: `render:begin`, `render:end`, `compute:begin`, `copy`, … */
  readonly passLog: Array<string>;
  /** Command buffers submitted. */
  readonly submitted: () => number;
  /** A buffer's bytes, by label (the newest buffer with that label). */
  readonly contents: (label: string) => Option.Option<Uint8Array>;
  /** An adapter and device layer over this fake. */
  readonly layer: Layer.Layer<
    GpuDevice | GpuAdapter,
    WebGpuUnavailable | AdapterUnavailable | DeviceRequestFailed
  >;
}

/**
 * @since 0.1.0
 * @category models
 */
export interface FakeOptions {
  /** `requestAdapter` gives `null`, as on a blocklisted GPU. */
  readonly noAdapter?: boolean;
}

/** WebGPU's vertex formats: `float32` has no `x1`, and 8- and 16-bit types need 2 or 4. */
const VERTEX_FORMATS =
  /^((float32|uint32|sint32)(x[234])?|(uint8|sint8|unorm8|snorm8|uint16|sint16|unorm16|snorm16|float16)(x[24])?|unorm10-10-10-2|unorm8x4-bgra)$/;

interface Scope {
  readonly filter: GPUErrorFilter;
  error: { readonly message: string } | null;
}

interface FakeBuffer {
  readonly label: string;
  readonly bytes: Uint8Array;
}

/**
 * A fresh fake. Each test makes its own.
 *
 * @since 0.1.0
 * @category constructors
 */
export const make = (options: FakeOptions = {}): FakeGpu => {
  const created: Array<FakeObject> = [];
  const passLog: Array<string> = [];
  const buffers: Array<FakeBuffer> = [];
  const shaderErrors = new Map<string, string>();
  let pending: { filter: GPUErrorFilter; message: string } | null = null;
  let pipelineRejection: { reason: string; message: string } | null = null;
  let mapRejection: string | null = null;
  let submitted = 0;
  let requested = 0;
  let newest: {
    device: GPUDevice;
    lose: (info: GPUDeviceLostInfo) => void;
    scopes: () => number;
  } | null = null;

  const makeDevice = () => {
    const self: FakeObject = { kind: "device", label: `device ${requested}`, destroyed: false };
    created.push(self);
    const scopes: Array<Scope> = [];
    const { promise: lost, resolve: resolveLost } = Promise.withResolvers<GPUDeviceLostInfo>();
    const record = <X extends object>(kind: string, label: string | undefined, extra: X) => {
      const obj: FakeObject = { kind, label: label ?? "", destroyed: false };
      created.push(obj);
      if (pending !== null) {
        const p = pending;
        pending = null;
        const scope = scopes.findLast((s) => s.filter === p.filter);
        if (scope !== undefined && scope.error === null) scope.error = { message: p.message };
      }
      return Object.assign(obj, { destroy: () => void (obj.destroyed = true) }, extra);
    };
    const pass = (kind: string) => {
      passLog.push(`${kind}:begin`);
      const noop = () => {};
      return {
        end: () => passLog.push(`${kind}:end`),
        setPipeline: noop,
        setBindGroup: noop,
        setVertexBuffer: noop,
        setIndexBuffer: noop,
        draw: noop,
        drawIndexed: noop,
        dispatchWorkgroups: (x: number, y = 1, z = 1) =>
          passLog.push(`${kind}:dispatch ${x},${y},${z}`),
      };
    };
    const pipeline = (kind: string, label: string) => {
      if (pipelineRejection !== null) {
        const r = pipelineRejection;
        pipelineRejection = null;
        return Promise.reject(Object.assign(new Error(r.message), { reason: r.reason }));
      }
      return Promise.resolve(record(kind, label, {}));
    };
    const device = {
      label: "fake",
      lost,
      queue: {
        submit: (commands: ReadonlyArray<unknown>) => void (submitted += commands.length),
        // `GpuBuffer.write` always passes a whole `ArrayBuffer`.
        writeBuffer: (target: FakeBuffer, offset: number, data: ArrayBuffer) =>
          target.bytes.set(new Uint8Array(data), offset),
        writeTexture: () => {},
      },
      pushErrorScope: (filter: GPUErrorFilter) => void scopes.push({ filter, error: null }),
      popErrorScope: () => {
        const s = scopes.pop();
        return s === undefined
          ? Promise.reject(new Error("OperationError: no error scope to pop"))
          : Promise.resolve(s.error);
      },
      createBuffer: (d: GPUBufferDescriptor) => {
        const bytes = new Uint8Array(d.size);
        const buffer = record("buffer", d.label, {
          bytes,
          size: d.size,
          usage: d.usage,
          // The whole buffer, live, whatever range was asked for.
          getMappedRange: () => bytes.buffer,
          mapAsync: () => {
            if (mapRejection === null) return Promise.resolve();
            const message = mapRejection;
            mapRejection = null;
            return Promise.reject(new Error(message));
          },
          unmap: () => {},
        });
        buffers.push(buffer);
        return buffer;
      },
      createTexture: (d: GPUTextureDescriptor) =>
        record("texture", d.label, { createView: () => ({}) }),
      createQuerySet: (d: GPUQuerySetDescriptor) => record("querySet", d.label, {}),
      createSampler: (d: GPUSamplerDescriptor) => record("sampler", d.label, {}),
      createBindGroupLayout: (d: GPUBindGroupLayoutDescriptor) =>
        record("bindGroupLayout", d.label, {}),
      createPipelineLayout: (d: GPUPipelineLayoutDescriptor) =>
        record("pipelineLayout", d.label, {}),
      createBindGroup: (d: GPUBindGroupDescriptor) => record("bindGroup", d.label, {}),
      createShaderModule: (d: GPUShaderModuleDescriptor) => {
        const marker = [...shaderErrors.keys()].find((k) => d.code.includes(k));
        const messages =
          marker === undefined
            ? [{ type: "warning", lineNum: 1, linePos: 1, message: "unused variable" }]
            : [{ type: "error", lineNum: 3, linePos: 7, message: shaderErrors.get(marker) }];
        // As in Chrome, bad WGSL is also reported to the validation scope.
        if (marker !== undefined) {
          pending = { filter: "validation", message: "Error while parsing WGSL" };
        }
        return record("shaderModule", d.label, {
          getCompilationInfo: () => Promise.resolve({ messages }),
        });
      },
      createRenderPipelineAsync: (d: GPURenderPipelineDescriptor) => {
        // As in the browser, a bad enum in the descriptor rejects the call.
        const formats = (d.vertex.buffers ?? []).flatMap((b) =>
          (b?.attributes ?? []).map((a) => a.format),
        );
        const bad = formats.find((format) => !VERTEX_FORMATS.test(format));
        return bad === undefined
          ? pipeline("renderPipeline", `${d.label}`)
          : Promise.reject(new TypeError(`The provided value '${bad}' is not a valid enum value`));
      },
      createComputePipelineAsync: (d: GPUComputePipelineDescriptor) =>
        pipeline("computePipeline", `${d.label}`),
      createCommandEncoder: () => ({
        beginRenderPass: () => pass("render"),
        beginComputePass: () => pass("compute"),
        copyBufferToBuffer: (
          source: FakeBuffer,
          sourceOffset: number,
          target: FakeBuffer,
          targetOffset: number,
          size: number,
        ) => {
          passLog.push("copy");
          target.bytes.set(source.bytes.subarray(sourceOffset, sourceOffset + size), targetOffset);
        },
        finish: () => ({}),
      }),
      destroy: () => {
        self.destroyed = true;
        resolveLost({ reason: "destroyed", message: "destroyed" });
      },
    } as unknown as GPUDevice;
    return { device, lose: resolveLost, scopes: () => scopes.length };
  };

  const adapter = {
    requestDevice: () => {
      requested++;
      newest = makeDevice();
      return Promise.resolve(newest.device);
    },
  } as unknown as GPUAdapter;

  const gpu = {
    requestAdapter: () => Promise.resolve(options.noAdapter === true ? null : adapter),
    getPreferredCanvasFormat: () => "rgba8unorm",
  } as unknown as GPU;

  return {
    gpu,
    created,
    passLog,
    devicesRequested: () => requested,
    device: () => {
      if (newest === null) throw new Error("no device has been requested");
      return newest.device;
    },
    openScopes: () => newest?.scopes() ?? 0,
    failNext: (filter, message) => {
      pending = { filter, message };
    },
    shaderError: (marker, message) => void shaderErrors.set(marker, message),
    rejectNextPipeline: (reason, message) => {
      pipelineRejection = { reason, message };
    },
    rejectNextMap: (message) => {
      mapRejection = message;
    },
    lose: (reason, message) => newest?.lose({ reason, message }),
    submitted: () => submitted,
    contents: (label) =>
      Option.map(
        Option.fromUndefinedOr(buffers.findLast((b) => b.label === label)),
        (b) => b.bytes,
      ),
    layer: Layer.provide(gpuLayer(), Layer.succeed(Navigator, Option.some(gpu))),
  };
};
