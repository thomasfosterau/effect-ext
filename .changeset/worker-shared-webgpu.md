---
"@thomasfosterau/effect-platform-worker-shared": minor
---

Add WebGPU as Effect services, from slop-cricket's `effect-webgpu`, for windows and workers: `Gpu` (adapter and device layers, error scopes, `retryOnLost` to rebuild after device loss), `GpuBuffer` (scoped buffers, writes and read-back through a structural `LayoutLike`, which effect-ext's `Layout` fits), `GpuResource`, `GpuPipeline`, `GpuCommands`, `GpuCanvas`, typed `GpuError`s, and `GpuTesting`, a fake GPU for tests.
