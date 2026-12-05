---
"@thomasfosterau/effect-ext": minor
---

Add `Kernel`, `ComputeBackend` and `ComputeConformance`: array kernels (maps, broadcast binary operations, reductions, scans, histograms and Philox fills) described as data, a `ComputeBackend` reference that runs them on arrays resident on a device and defaults to the CPU, and the conformance suite a GPU backend runs against the CPU.
