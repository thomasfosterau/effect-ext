---
"@thomasfosterau/effect-ext": minor
---

`Parallel`: a value that does not encode or decode with a task's schemas, on the page or in the worker, and a worker with no handler for the task, now fail with `ParallelError` instead of dying, so a stale worker bundle can be caught and retried. `ParallelError` gains a `reason` (`WorkerFailed`, `UnknownTask`, `Encode` or `Decode`, exported as `ParallelErrorReason`), which defaults to `WorkerFailed` when constructed. A custom `Parallel` service's `run` and a `Handler`'s `run` may now fail with `ParallelError`.
