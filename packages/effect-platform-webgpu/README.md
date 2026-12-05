# @thomasfosterau/effect-platform-webgpu

WebGPU as Effect services: adapter and device layers, scoped buffers, textures and pipelines, buffers written and read through effect-ext `Layout`s, typed errors from WebGPU's error scopes, compiler and pipeline promises, and a retry that rebuilds everything when the device is lost. It runs in a window and in dedicated and shared workers (`WorkerNavigator.gpu`), and fails with `WebGpuUnavailable` where WebGPU is missing. `GpuTesting` is a fake GPU, so tests run without one.

```sh
pnpm add effect @thomasfosterau/effect-ext @thomasfosterau/effect-platform-webgpu
```

```ts
import * as Layout from "@thomasfosterau/effect-ext/Layout";
import { Gpu, GpuBuffer, GpuCommands, GpuPipeline } from "@thomasfosterau/effect-platform-webgpu";
import { Effect } from "effect";

const Particle = Layout.struct({ position: Layout.vector(Layout.f32, 3), mass: Layout.f32 });

const step = (code: string, particles: ReadonlyArray<Layout.Type<typeof Particle>>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { BufferUsage } = GpuBuffer;
      const buffer = yield* GpuBuffer.fromData(
        "particles",
        BufferUsage.STORAGE | BufferUsage.COPY_SRC,
        GpuBuffer.encode(Particle, particles),
      );
      const module = yield* GpuPipeline.shaderModule("step", code);
      const pipeline = yield* GpuPipeline.computePipeline({
        label: "step",
        layout: "auto",
        compute: { module },
      });
      const { device } = yield* Gpu.GpuDevice;
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer } }],
      });
      yield* GpuCommands.submit(
        Effect.scoped(
          Effect.map(GpuCommands.computePass(), (pass) => {
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(Math.ceil(particles.length / 64));
          }),
        ),
      );
      return yield* GpuBuffer.read("particles", buffer, Particle, { count: particles.length });
    }),
  );

// The device is requested here, and the whole run starts again if it is lost.
const program = (code: string) =>
  Gpu.retryOnLost(step(code, [{ position: [0, 0, 0], mass: 1 }]), Gpu.layer());
```

## Modules

| Module | What it is |
| --- | --- |
| `Gpu` | `GpuAdapter` and `GpuDevice` services and layers (`layer`, `layerAdapter`, `layerDevice`, `layerFrom`), the `Navigator` reference, device loss (`untilLost`, `retryOnLost`) and error scopes (`withErrorScopes`, `checked`, the `ErrorScopes` switch) |
| `GpuBuffer` | `make` and `fromData` (scoped), `encode`, `write` and `read` through a `Layout`, and the `BufferUsage` and `MapMode` flags |
| `GpuResource` | Textures and query sets (scoped), samplers, bind groups and their layouts, and the `TextureUsage` and `ShaderStage` flags |
| `GpuPipeline` | `shaderModule` (fails with the compiler's messages), `renderPipeline`, `computePipeline` |
| `GpuCommands` | `submit` (an `Encoder` for its body, then one submit), and scoped `renderPass` / `computePass` |
| `GpuCanvas` | A canvas (`HTMLCanvasElement` or `OffscreenCanvas`) configured for the device, and its frame's colour `target` |
| `GpuError` | The tagged errors |
| `GpuTesting` | `make()`: a fake `GPU` with levers (`failNext`, `shaderError`, `rejectNextPipeline`, `rejectNextMap`, `lose`) and records (`created`, `passLog`, `contents`, `submitted`) |

## Layouts

A buffer's bytes are described once, by an effect-ext `Layout`, and `GpuBuffer.encode`, `write` and `read` use it on the CPU side. `Layout.vector` and `Layout.matrix` give WGSL's `vecN` and `matCxR` alignment (a field may sit in a `vec3`'s padding), struct and array layouts of them match WGSL's host-shareable layout, and `Layout.wgslIssues(layout, "uniform")` lists what a uniform buffer does not allow. WGSL source, struct declarations included, comes from effect-codegen.

## Coming from slop-cricket's `effect-webgpu`

| slop-cricket | here |
| --- | --- |
| `GpuAdapter.layer(options, gpu)` | `Gpu.layerAdapter(options)`, with `gpu` provided as `Gpu.Navigator` |
| `GpuDevice.layer` / `layerDefault` / `layerFrom` / `fromDevice` | `Gpu.layerDevice` / `Gpu.layer` / `Gpu.layerFrom` / `Gpu.fromDevice` |
| `GpuDevice.layerWebGL2`, `layerAuto`, `backend` | Not here: the WebGL 2 fallback stays in slop-cricket |
| `untilLost`, retrying with `Layer.fresh` | `Gpu.untilLost`, `Gpu.retryOnLost` |
| `withErrorScopes` (`error: X \| null`), `checked`, `ErrorScopes` | The same in `Gpu`, with `error: Option<X>` |
| `buffer`, `bufferWith`, `read` | `GpuBuffer.make`, `GpuBuffer.fromData`, `GpuBuffer.read` (a `Layout` and `{ count, offset }`) |
| `texture`, `querySet`, `sampler`, `bindGroupLayout`, `pipelineLayout`, `bindGroup` | The same in `GpuResource` |
| `shaderModule(label, code, { glsl })`, `renderPipeline`, `computePipeline` | The same in `GpuPipeline`, without the GLSL hook |
| `GpuCanvas.layer`, `canvasTarget` | `GpuCanvas.layer` (with `format` and `alphaMode` options), `GpuCanvas.target` |
| `Encoder`, `frame`, `renderPass`, `computePass` | `GpuCommands.Encoder`, `GpuCommands.submit`, `renderPass`, `computePass` |
| `installGpuConstants` | `GpuBuffer.BufferUsage`, `MapMode`, `GpuResource.TextureUsage`, `ShaderStage`: no globals are installed |
| `Layout.struct("Name", …)`, `vec3f`, `mat4x4f`, `alloc`, `declarations` | effect-ext `Layout.struct`, `Layout.vector(Layout.f32, 3)`, `Layout.matrix(Layout.f32, 4, 4)`, `GpuBuffer.encode`; WGSL declarations from effect-codegen |
| `makeFakeGpu` | `GpuTesting.make`, whose buffers also keep what is written and copied into them |

Peers: `effect`. Dependency: `@thomasfosterau/effect-ext`. Types come from TypeScript's own `dom` lib, which includes WebGPU.
