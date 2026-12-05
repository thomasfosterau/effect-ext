# @thomasfosterau/effect-platform-webgpu

WebGPU as Effect services, ported from slop-cricket's `effect-webgpu` without its WebGL 2 fallback.

## Boundary

Peer: `effect`. Dependency: `@thomasfosterau/effect-ext` (`Layout` only; `.fallowrc.json` zone `webgpu`, allowed into `effect-ext`). No WGSL generation here: that is effect-codegen's, and this package never imports it.

## Invariants

- **Nothing reads a global at import.** `Gpu.Navigator` reads `navigator.gpu` on first use, as an `Option`, so the modules load in a worker, a server render or a test runner; the usage flags are this package's own constants, never installed on `globalThis`.
- **Every failure WebGPU reports is a typed error** in the Effect that caused it: error scopes (`checked`), compiler messages, pipeline and map rejections, device loss. A throw from the platform inside `withErrorScopes` is a defect, raised only after both scopes are popped.
- **Push, create and pop are one synchronous step**, so fibers cannot interleave error scopes.
- **GPU memory is scoped**: buffers, textures and query sets are destroyed with their scope; a device is destroyed only when this package requested it (`layerFrom` borrows).
- **`retryOnLost` rebuilds the device layer on each attempt** (`Layer.fresh`), so everything made from the lost device is made again.
- **`GpuTesting` mirrors the browser where tests depend on it**: bad WGSL is also reported to the validation scope, a bad vertex format rejects the pipeline promise, and popping an empty scope stack rejects. Its lint allowances (casts to the platform interfaces) are scoped to that file.
