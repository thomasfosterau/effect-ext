---
"@thomasfosterau/effect-ext": minor
---

Add `Parallel`, a worker pool on `effect/workers` and `effect/rpc` that splits `[0, n)` into chunks, each writing its own slice of arrays the workers share. Arrays from `Parallel.alloc` are in shared memory where it is available and are copied per chunk elsewhere, through the same API; `Parallel.layerInline` runs the same handlers in-thread for runtimes without threads.
