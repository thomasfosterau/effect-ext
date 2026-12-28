---
"@thomasfosterau/effect-platform-service-worker": minor
---

Add `ServiceWorkerRunner.onConnect`, a handler for `ServiceWorker.make` that serves the runner through a `ServiceWorker`: registered synchronously, it buffers a page's connect message until the runner started from the same `WorkerRunnerPlatform` runs, so a page that connects as the worker's first event is served. `Events.onMessage` now ignores `ServiceWorkerRunner.CONNECT` instead of logging it as dropped.
