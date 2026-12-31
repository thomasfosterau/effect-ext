import { describe, expect, it } from "@effect/vitest";
import {
  Gpu,
  GpuBuffer,
  GpuCanvas,
  GpuCommands,
  GpuError,
  GpuPipeline,
  GpuResource,
} from "@thomasfosterau/effect-platform-worker-shared";
import * as GpuTesting from "@thomasfosterau/effect-platform-worker-shared/GpuTesting";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

const UNIFORM = GpuBuffer.BufferUsage.UNIFORM;

const destroyed = (fake: GpuTesting.FakeGpu, kind: string) =>
  Array.map(
    Array.filter(fake.created, (fakeObject) => fakeObject.kind === kind),
    (fakeObject) => [fakeObject.label, fakeObject.destroyed],
  );

describe("Gpu", () => {
  it.effect("fails with WebGpuUnavailable without navigator.gpu", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Effect.provide(
          Gpu.GpuAdapter.useSync((service) => service),
          Gpu.layerAdapter(),
        ),
      );
      expect(error._tag).toBe("WebGpuUnavailable");
    }),
  );

  it.effect("fails with AdapterUnavailable when the browser offers none", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make({ noAdapter: true });
      const error = yield* Effect.flip(
        Effect.provide(
          Gpu.GpuDevice.useSync((service) => service),
          fake.layer,
        ),
      );
      expect(error._tag).toBe("AdapterUnavailable");
    }),
  );

  it.effect("fails with AdapterUnavailable when requestAdapter rejects", () =>
    Effect.gen(function* () {
      const gpu = GpuTesting.make().gpu;
      const rejecting = Object.assign(Object.create(gpu), {
        requestAdapter: () => Promise.reject("blocked"),
      });
      const error = yield* Effect.flip(
        Effect.provide(
          Gpu.GpuAdapter.useSync((service) => service),
          Gpu.layerAdapter(),
        ).pipe(Effect.provideService(Gpu.Navigator, Option.some(rejecting))),
      );
      expect(error).toMatchObject({ _tag: "AdapterUnavailable", reason: "blocked" });
    }),
  );

  it.effect("fails with DeviceRequestFailed when requestDevice rejects", () =>
    Effect.gen(function* () {
      const adapter = { requestDevice: () => Promise.reject("limit") };
      const error = yield* Effect.flip(
        Effect.provide(
          Gpu.GpuDevice.useSync((service) => service),
          Gpu.layerDevice().pipe(
            Layer.provide(
              Layer.succeed(
                Gpu.GpuAdapter,
                // SAFETY: the device layer calls only `requestDevice`.
                adapter as never,
              ),
            ),
          ),
        ),
      );
      expect(error._tag).toBe("DeviceRequestFailed");
    }),
  );

  it.effect("destroys the device it requested when the layer is released", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      expect(() => fake.device()).toThrow("no device has been requested");
      expect(fake.openScopes()).toBe(0);
      yield* Effect.scoped(Effect.provide(Effect.void, fake.layer));
      expect(fake.device().label).toBe("fake");
      expect(destroyed(fake, "device")).toEqual([["device 1", true]]);
    }),
  );

  it.effect("leaves a borrowed device alone", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const owned = yield* Layer.build(fake.layer);
          const { device } = Context.get(owned, Gpu.GpuDevice);
          yield* Effect.scoped(Effect.provide(Effect.void, Gpu.layerFrom(device)));
          expect(destroyed(fake, "device")).toEqual([["device 1", false]]);
        }),
      );
      expect(destroyed(fake, "device")).toEqual([["device 1", true]]);
    }),
  );
});

describe("error scopes", () => {
  it.effect("turns error scopes into typed errors and keeps the stack balanced", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      yield* Effect.scoped(
        Effect.gen(function* () {
          fake.failNext("out-of-memory", "4096² is too big");
          const oom = yield* Effect.flip(
            GpuResource.texture({
              label: "sun.shadow",
              size: [4096, 4096],
              format: "depth32float",
              usage: GpuResource.TextureUsage.RENDER_ATTACHMENT,
            }),
          );
          expect(oom).toMatchObject({ _tag: "GpuOutOfMemory", label: "sun.shadow" });
          fake.failNext("validation", "usage 0 is invalid");
          const invalid = yield* Effect.flip(GpuBuffer.make({ label: "bad", size: 4, usage: 0 }));
          expect(invalid).toMatchObject({
            _tag: "GpuValidationError",
            label: "bad",
            message: "usage 0 is invalid",
          });
          expect(fake.openScopes()).toBe(0);
        }),
      ).pipe(Effect.provide(fake.layer));
    }),
  );

  it.effect("pops both scopes before a throw becomes a defect", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const exit = yield* Effect.exit(Gpu.checked("throws", () => decodeURIComponent("%"))).pipe(
        Effect.provide(fake.layer),
      );
      expect(exit._tag).toBe("Failure");
      expect(fake.openScopes()).toBe(0);
    }),
  );

  it.effect("reads a rejected pop as nothing caught", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const value = yield* Gpu.checked("unbalanced", (device) => {
        device.popErrorScope().catch(() => null);
        return 1;
      }).pipe(Effect.provide(fake.layer));
      expect(value).toBe(1);
    }),
  );

  it.effect("can skip the error-scope round trips", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      fake.failNext("validation", "would have been caught");
      const made = yield* Effect.scoped(
        GpuBuffer.make({ label: "fast", size: 4, usage: UNIFORM }).pipe(
          Effect.as(true),
          Effect.provide(fake.layer),
          Effect.provideService(Gpu.ErrorScopes, false),
        ),
      );
      expect(made).toBe(true);
    }),
  );
});

describe("GpuResource", () => {
  it.effect("destroys textures and query sets when their scope closes, not before", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const atlas = yield* GpuResource.texture({
            label: "atlas",
            size: [4, 4],
            format: "rgba8unorm",
            usage: GpuResource.TextureUsage.TEXTURE_BINDING,
          });
          yield* GpuResource.querySet({ label: "timings", type: "timestamp", count: 2 });
          const { queue } = yield* Gpu.GpuDevice;
          queue.writeTexture({ texture: atlas }, new Uint8Array(64), {}, [4, 4]);
          expect(atlas.createView()).toEqual({});
          expect(destroyed(fake, "texture")).toEqual([["atlas", false]]);
        }),
      ).pipe(Effect.provide(fake.layer));
      expect([...destroyed(fake, "texture"), ...destroyed(fake, "querySet")]).toEqual([
        ["atlas", true],
        ["timings", true],
      ]);
    }),
  );

  it.effect("creates samplers, layouts and bind groups through error scopes", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      yield* Effect.gen(function* () {
        const layout = yield* GpuResource.bindGroupLayout({
          label: "camera",
          entries: [
            {
              binding: 0,
              visibility: GpuResource.ShaderStage.VERTEX,
              buffer: { type: "uniform" },
            },
          ],
        });
        yield* GpuResource.pipelineLayout({ label: "scene", bindGroupLayouts: [layout] });
        yield* GpuResource.bindGroup({ label: "camera", layout, entries: [] });
        fake.failNext("validation", "bad filter");
        const error = yield* Effect.flip(GpuResource.sampler({ label: "linear" }));
        expect(error).toMatchObject({ _tag: "GpuValidationError", label: "linear" });
      }).pipe(Effect.provide(fake.layer));
      expect(Array.map(fake.created, (fakeObject) => fakeObject.kind)).toEqual([
        "device",
        "bindGroupLayout",
        "pipelineLayout",
        "bindGroup",
        "sampler",
      ]);
    }),
  );
});

describe("GpuPipeline", () => {
  it.effect("reports WGSL errors with their positions, and lets warnings through", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      fake.shaderError("vec5f", "unresolved type 'vec5f'");
      yield* Effect.gen(function* () {
        yield* GpuPipeline.shaderModule("fine", "@vertex fn v() {}");
        const error = yield* Effect.flip(GpuPipeline.shaderModule("crowd", "var x: vec5f;"));
        expect(error).toMatchObject({ _tag: "ShaderCompileError", label: "crowd" });
        expect(
          Schema.is(GpuError.ShaderCompileError)(error)
            ? Array.map(error.messages, (message) => [
                message.line,
                message.column,
                message.message,
              ])
            : [],
        ).toEqual([[3, 7, "unresolved type 'vec5f'"]]);
      }).pipe(Effect.provide(fake.layer));
    }),
  );

  it.effect("fails with the validation scope's error when the compiler is silent", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      fake.failNext("validation", "too many bindings");
      const error = yield* Effect.flip(GpuPipeline.shaderModule("silent", "fn f() {}")).pipe(
        Effect.provide(fake.layer),
      );
      expect(error).toMatchObject({ _tag: "GpuValidationError", message: "too many bindings" });
    }),
  );

  it.effect("fails pipeline creation with the browser's reason", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      yield* Effect.gen(function* () {
        const module = yield* GpuPipeline.shaderModule("shader", "fn main() {}");
        yield* GpuPipeline.computePipeline({
          label: "sum",
          layout: "auto",
          compute: { module },
        });
        fake.rejectNextPipeline("validation", "layout mismatch at group 1");
        // Not a `GPUVertexFormat`, which is what the browser rejects.
        const notAFormat = yield* Schema.decodeEffect(Schema.Any)("float32x1");
        const rejected = yield* Effect.flip(
          GpuPipeline.computePipeline({ label: "players", layout: "auto", compute: { module } }),
        );
        expect(rejected).toMatchObject({
          _tag: "PipelineError",
          label: "players",
          reason: "validation",
          message: "layout mismatch at group 1",
        });
        const badFormat = yield* Effect.flip(
          GpuPipeline.renderPipeline({
            label: "flags",
            layout: "auto",
            vertex: {
              module,
              buffers: [
                {
                  arrayStride: 4,
                  attributes: [{ format: notAFormat, offset: 0, shaderLocation: 0 }],
                },
              ],
            },
          }),
        );
        expect(badFormat).toMatchObject({
          _tag: "PipelineError",
          label: "flags",
          reason: "unknown",
        });
        expect(badFormat.message).toContain("float32x1");
        yield* GpuPipeline.renderPipeline({
          label: "mesh",
          layout: "auto",
          vertex: { module, buffers: [null] },
        });
        yield* GpuPipeline.renderPipeline({
          label: "fullscreen",
          layout: "auto",
          vertex: { module },
        });
      }).pipe(Effect.provide(fake.layer));
      expect(
        Array.filter(fake.created, (fakeObject) => fakeObject.kind.endsWith("Pipeline")).length,
      ).toBe(3);
    }),
  );

  it.effect("fails when the compiler cannot be asked", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const error = yield* Effect.gen(function* () {
        const { device } = yield* Gpu.GpuDevice;
        device.createShaderModule = () =>
          Object.assign(Object.create(null), { getCompilationInfo: () => Promise.reject("lost") });
        return yield* Effect.flip(GpuPipeline.shaderModule("late", "fn f() {}"));
      }).pipe(Effect.provide(fake.layer));
      expect(error).toMatchObject({ _tag: "ShaderCompileError", label: "late" });
    }),
  );

  it.effect("describes a rejection that is not an Error", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const error = yield* Effect.gen(function* () {
        const { device } = yield* Gpu.GpuDevice;
        device.createComputePipelineAsync = () => Promise.reject("gone");
        return yield* Effect.flip(
          GpuPipeline.computePipeline({
            label: "odd",
            layout: "auto",
            compute: { module: device.createShaderModule({ code: "" }) },
          }),
        );
      }).pipe(Effect.provide(fake.layer));
      expect(error).toMatchObject({ reason: "unknown", message: "gone" });
    }),
  );
});

describe("GpuCommands", () => {
  it.effect("ends every pass and submits once", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      yield* GpuCommands.submit(
        Effect.scoped(
          Effect.gen(function* () {
            const pass = yield* GpuCommands.computePass();
            pass.dispatchWorkgroups(4);
            const render = yield* GpuCommands.renderPass({ colorAttachments: [] });
            render.draw(3);
          }),
        ),
      ).pipe(Effect.provide(fake.layer));
      expect(fake.passLog).toEqual([
        "compute:begin",
        "compute:dispatch 4,1,1",
        "render:begin",
        "render:end",
        "compute:end",
      ]);
      expect(fake.submitted()).toBe(1);
    }),
  );

  it.effect("still ends the pass when the body fails, and submits nothing", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const error = yield* Effect.flip(
        GpuCommands.submit(
          Effect.scoped(
            Effect.gen(function* () {
              yield* GpuCommands.renderPass({ colorAttachments: [] });
              return yield* Effect.fail("no mesh" as const);
            }),
          ),
        ),
      ).pipe(Effect.provide(fake.layer));
      expect(error).toBe("no mesh");
      expect(fake.passLog).toEqual(["render:begin", "render:end"]);
      expect(fake.submitted()).toBe(0);
    }),
  );
});

/** WGSL `struct Particle { position: vec3f, speed: f32 }`, as effect-ext's `Layout` encodes it. */
const Particle: GpuBuffer.LayoutLike<{
  readonly position: ReadonlyArray<number>;
  readonly speed: number;
}> = {
  size: 16,
  read: (view, at) => ({
    position: Array.map([0, 4, 8], (position) => view.getFloat32(at + position, true)),
    speed: view.getFloat32(at + 12, true),
  }),
  write: (view, at, { position, speed }) => {
    Array.forEach(position, (value, index) => view.setFloat32(at + 4 * index, value, true));
    view.setFloat32(at + 12, speed, true);
  },
};

const scalar = (size: 1 | 4): GpuBuffer.LayoutLike<number> => ({
  size,
  read: (view, at) => (size === 1 ? view.getUint8(at) : view.getUint32(at, true)),
  write: (view, at, value) =>
    size === 1 ? view.setUint8(at, value) : view.setUint32(at, value, true),
});

describe("GpuBuffer", () => {
  it("encodes values one layout size apart", () => {
    const bytes = new Float32Array(
      GpuBuffer.encode(Particle, [
        { position: [1, 2, 3], speed: 4 },
        { position: [5, 6, 7], speed: 8 },
      ]),
    );
    expect(globalThis.Array.from(bytes)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(GpuBuffer.encode(scalar(1), [1]).byteLength).toBe(4);
  });

  it.effect("writes through the queue and reads back through a staging buffer", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const values = yield* Effect.scoped(
        Effect.gen(function* () {
          const source = yield* GpuBuffer.make({
            label: "particles",
            size: Particle.size * 3,
            usage: GpuBuffer.BufferUsage.STORAGE | GpuBuffer.BufferUsage.COPY_SRC,
          });
          yield* GpuBuffer.write(source, Particle, [{ position: [9, 9, 9], speed: 9 }]);
          yield* GpuBuffer.write(source, Particle, [{ position: [1, 2, 3], speed: 4 }], {
            offset: Particle.size,
          });
          return yield* GpuBuffer.read("particles", source, Particle, { count: 3 });
        }),
      ).pipe(Effect.provide(fake.layer));
      expect(values).toEqual([
        { position: [9, 9, 9], speed: 9 },
        { position: [1, 2, 3], speed: 4 },
        { position: [0, 0, 0], speed: 0 },
      ]);
      expect(fake.passLog).toEqual(["copy"]);
      expect(destroyed(fake, "buffer")).toEqual([
        ["particles", true],
        ["particles read back", true],
      ]);
    }),
  );

  it.effect("fills a buffer at creation, padded to 4 bytes", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const [first, second] = yield* Effect.scoped(
        Effect.gen(function* () {
          const raw = yield* GpuBuffer.fromData("raw", UNIFORM, new Uint8Array([1, 2, 3]).buffer);
          const view = yield* GpuBuffer.fromData(
            "view",
            UNIFORM,
            new Uint16Array([0, 7, 9]).subarray(1),
          );

          return [raw, view] as const;
        }),
      ).pipe(Effect.provide(fake.layer));
      expect([first.size, second.size]).toEqual([4, 4]);
      expect(Option.map(fake.contents("raw"), globalThis.Array.from)).toEqual(
        Option.some([1, 2, 3, 0]),
      );
      expect(Option.map(fake.contents("view"), globalThis.Array.from)).toEqual(
        Option.some([7, 0, 9, 0]),
      );
      expect(fake.contents("missing")).toEqual(Option.none());
    }),
  );

  it.effect("fails with MapError when mapping is refused", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      fake.rejectNextMap("device lost");
      const error = yield* Effect.flip(
        Effect.scoped(
          Effect.flatMap(GpuBuffer.make({ label: "out", size: 4, usage: 0 }), (source) =>
            GpuBuffer.read("out", source, scalar(4)),
          ),
        ),
      ).pipe(Effect.provide(fake.layer));
      expect(error).toMatchObject({
        _tag: "MapError",
        label: "out",
        message: "Error: device lost",
      });
    }),
  );
});

const canvas = (context: unknown): GpuCanvas.CanvasLike => ({ getContext: () => context });

describe("GpuCanvas", () => {
  it.effect("configures the canvas for the scope, with the preferred format", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const log: Array<string> = [];
      const context = {
        configure: (current: GPUCanvasConfiguration) =>
          log.push(`configure ${current.format} ${current.alphaMode}`),
        unconfigure: () => log.push("unconfigure"),
        getCurrentTexture: () => ({ createView: () => "view" }),
      };
      const attachment = yield* Effect.scoped(
        GpuCanvas.target().pipe(
          Effect.provide(Layer.provideMerge(GpuCanvas.layer(canvas(context)), fake.layer)),
          Effect.provideService(Gpu.Navigator, Option.some(fake.gpu)),
        ),
      );
      expect(attachment).toMatchObject({ view: "view", loadOp: "clear", storeOp: "store" });
      expect(log).toEqual(["configure rgba8unorm opaque", "unconfigure"]);
    }),
  );

  it.effect("takes a format without a GPU to ask", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const context = { configure: () => {}, unconfigure: () => {}, getCurrentTexture: () => ({}) };
      const format = yield* Effect.scoped(
        GpuCanvas.GpuCanvas.useSync((current) => current.format).pipe(
          Effect.provide(Layer.provideMerge(GpuCanvas.layer(canvas(context)), fake.layer)),
          Effect.provideService(Gpu.Navigator, Option.none()),
        ),
      );
      expect(format).toBe("bgra8unorm");
      const chosen = yield* Effect.scoped(
        GpuCanvas.GpuCanvas.useSync((current) => current.format).pipe(
          Effect.provide(
            Layer.provideMerge(
              GpuCanvas.layer(canvas(context), { format: "rgba16float" }),
              fake.layer,
            ),
          ),
        ),
      );
      expect(chosen).toBe("rgba16float");
    }),
  );

  it.effect("fails with CanvasUnavailable when the canvas has no webgpu context", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const error = yield* Effect.flip(
        Effect.scoped(
          Effect.provide(
            GpuCanvas.GpuCanvas.useSync((service) => service),
            Layer.provideMerge(GpuCanvas.layer(canvas(null)), fake.layer),
          ),
        ),
      );
      expect(error._tag).toBe("CanvasUnavailable");
    }),
  );
});

describe("device loss", () => {
  it.effect("stops a running effect with DeviceLost", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const error = yield* Effect.flip(
        Effect.gen(function* () {
          fake.lose("unknown", "driver reset");
          return yield* Gpu.untilLost(Effect.never);
        }),
      ).pipe(Effect.provide(fake.layer));
      expect(error).toMatchObject({
        _tag: "DeviceLost",
        reason: "unknown",
        message: "driver reset",
      });
    }),
  );

  it.effect("rebuilds the device and everything made from it", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const session = Effect.scoped(
        Effect.gen(function* () {
          yield* GpuBuffer.make({ label: "camera", size: 80, usage: UNIFORM });
          if (fake.devicesRequested() === 1) fake.lose("unknown", "gpu process crashed");
          // The first device is lost while this waits.
          if (fake.devicesRequested() === 1) return yield* Effect.never;

          return fake.devicesRequested();
        }),
      );
      const result = yield* Gpu.retryOnLost(session, fake.layer);
      expect(result).toBe(2);
      expect(destroyed(fake, "buffer")).toEqual([
        ["camera", true],
        ["camera", true],
      ]);
      expect(destroyed(fake, "device")).toEqual([
        ["device 1", true],
        ["device 2", true],
      ]);
    }),
  );

  it.effect("reports a lost promise that rejects as DeviceLost", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const error = yield* Effect.scoped(
        Effect.gen(function* () {
          const { device } = Context.get(yield* Layer.build(fake.layer), Gpu.GpuDevice);
          const odd = Object.assign(Object.create(device), { lost: Promise.reject("gone") });
          return yield* Effect.flip(Gpu.fromDevice(odd).awaitLost);
        }),
      );
      expect(error).toMatchObject({ _tag: "DeviceLost", reason: "unknown", message: "gone" });
    }),
  );

  it.effect("gives up after the schedule", () =>
    Effect.gen(function* () {
      const fake = GpuTesting.make();
      const error = yield* Effect.flip(
        Gpu.retryOnLost(
          Effect.flatMap(
            Effect.sync(() => fake.lose("unknown", "again")),
            () => Effect.never,
          ),
          fake.layer,
          { schedule: Schedule.recurs(1) },
        ),
      );
      expect(error._tag).toBe("DeviceLost");
      expect(fake.devicesRequested()).toBe(2);
    }),
  );
});
