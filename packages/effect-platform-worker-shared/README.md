# @thomasfosterau/effect-platform-worker-shared

[Effect](https://effect.website) utilities every web worker scope shares: dedicated, shared and service workers alike. It is to [`@thomasfosterau/effect-platform-worker`](../effect-platform-worker) and [`@thomasfosterau/effect-platform-service-worker`](../effect-platform-service-worker) what `@effect/platform-node-shared` is to `@effect/platform-node` and `@effect/platform-bun`. It adds what `@effect/platform-browser`'s `BrowserWorker` / `BrowserWorkerRunner` (the `effect/workers` plumbing) do not.

> [!CAUTION]
> Experimental and pre-1.0. APIs may change between minor versions; pin what you use.

## Install

```sh
pnpm add @thomasfosterau/effect-platform-worker-shared effect
```

`effect` (`^4.2.0`) is a peer dependency: keep a single copy in your app.

## Example

```ts
import { Effect, Schema, Stream } from "effect";
import { WorkerMessaging, WorkerRuntime } from "@thomasfosterau/effect-platform-worker-shared";

const Job = Schema.Struct({ id: Schema.Number });
const Done = Schema.Struct({ id: Schema.Number, ms: Schema.Number });

const program = Effect.gen(function* () {
  const page = WorkerMessaging.endpoint(self, { send: Done, receive: Job });
  yield* page.messages.pipe(Stream.runForEach((job) => page.send({ id: job.id, ms: 0 })));
});

WorkerRuntime.runMain(program);
```

## Modules

| Module | What it is |
| --- | --- |
| `WorkerScope` | The worker global as a `Context.Reference` (stubbable), `location`, `isSecureContext`, `crossOriginIsolated`, and uncaught exceptions / unhandled rejections as a `Stream`. |
| `WorkerRuntime` | `runMain` for a worker: logs uncaught errors through the main fiber's logger; `closeOnExit` ends the worker with its program. |
| `Performance` | High-resolution time, user timing and the performance timeline, the same in a window and every worker: a `Context.Reference` defaulting to the ambient `performance` and `PerformanceObserver`; `now`, `mark`, `measure` (`Option` of the entry), `observe(type, options?)` as a stream (buffered entries first), `timed(name)`, which records how long an effect ran as a measure, and `layerTracer(options?)`, which wraps the current `Tracer` so every span also shows as a measure. Every failure is a `PerformanceError`. |
| `TaskScheduler` | `withPriority(priority)` runs an effect and its forks at a `scheduler.postTask` priority (`"user-blocking"`, `"user-visible"`, `"background"`), and `yieldToMain` yields to input (`scheduler.yield()` where the agent has it). Its scheduler, `layer` and `make`, is deprecated: use `effect/ui/html`'s `HtmlScheduler.layer`, which runs in workers too and matched it on CPU-bound work and input latency in Chromium, Firefox and WebKit (`bench/scheduler.browser.ts`). |
| `AppBadge` | The Badging API, from a window or a service worker: `set(count?)` shows a count (or a plain dot without one; `0` clears it) on the installed app's icon, `clear` clears it. A count that is not a whole number from 0 up fails `InvalidCount` before the call. A `Context.Reference` defaulting to the ambient `navigator`; every failure is an `AppBadgeError` (`Unsupported`, `InvalidCount`, `NotAllowed`, `Failed`). |
| `MediaCapabilities` | Whether the agent can play (`decodingInfo`) or record (`encodingInfo`) a codec at a size and rate, and whether smoothly and efficiently, from a window or a worker. A `Context.Reference` defaulting to the ambient `navigator`; `MediaCapabilitiesError.reason` is `Unsupported`, `InvalidRequest` or `Failed`. |
| `Serial` | Web Serial, from a window or a dedicated worker: `request(options?)` opens the port picker (a window only; `supported.request` says whether it can), `ports` lists the granted ports, `connections` streams each `connect` and `disconnect`. `open(port, options)` opens a port for the scope and returns a `Connection`: `read` streams bytes (one read at a time; a recoverable line error such as `Parity` fails that read, and the next starts afresh), `write` and `writer` send bytes, `setSignals` and `signals` set and read the control lines. Closing the scope ends a running read, waits for a write to finish, then closes the port. A `Context.Reference` defaulting to the ambient `navigator.serial`; every failure is a `SerialError` carrying the `operation` and a `reason` (`Unsupported`, `NotFound`, `NotAllowed`, `InvalidState`, `Network` (unplugged), `Aborted`, `Closed`, `Break`, `Framing`, `Parity`, `BufferOverrun`, `Failed`). |
| `Usb` | WebUSB, from a window or a dedicated worker: `request({ filters })` opens the device picker (a window only; `supported.request` says whether it can), `devices` lists the granted devices, `connections` streams each `connect` and `disconnect`. `open(device, { configuration, interface, alternate? })` opens the device for the scope, selects the configuration and claims the interface, and returns a `Handle`: `transferIn(endpoint, length)` and `transferOut(endpoint, data)` for bulk and interrupt endpoints, `inbound(endpoint, length)` as a `Stream` of repeated reads, `controlTransferIn` and `controlTransferOut`, and `clearHalt`. A transfer that ends in `stall` or `babble` fails. Closing the scope releases the interface and closes the device, which aborts a transfer in flight. A `Context.Reference` defaulting to the ambient `navigator.usb`; every failure is a `UsbError` carrying the `operation` and a `reason` (`Unsupported`, `NotFound`, `NotAllowed`, `InvalidState`, `Network` (unplugged), `Aborted`, `Closed`, `Stall`, `Babble`, `Failed`). Isochronous transfers are not covered. |
| `Hid` | WebHID, from a window or a dedicated worker: `request({ filters })` opens the device picker (a window only; `supported.request` says whether it can) and returns the devices chosen (none when the user closes it), `devices` lists the granted devices, `connections` streams each `connect` and `disconnect`. `open(device)` opens the device for the scope and returns a `Handle`: `inputReports` streams each `{ reportId, data }`, `sendReport(reportId, data)` sends an output report, and `sendFeatureReport` and `receiveFeatureReport` move feature reports. Closing the scope ends `inputReports` after the reports it holds and closes the device. A `Context.Reference` defaulting to the ambient `navigator.hid`; every failure is a `HidError` carrying the `operation` and a `reason` (`Unsupported`, `NotFound`, `NotAllowed`, `InvalidState`, `Network` (unplugged), `Aborted`, `Closed`, `Failed`). |
| `Sensors` | The Generic Sensor API (Chromium only): `readings("Gyroscope", { frequency?, referenceFrame? })` starts the sensor with the stream and stops it at its end. The axis sensors (`Accelerometer`, `LinearAccelerationSensor`, `GravitySensor`, `Gyroscope`) read `{ x, y, z, timestamp }`, the orientation ones (`AbsoluteOrientationSensor`, `RelativeOrientationSensor`) `{ quaternion, timestamp }`. A slow consumer gets the latest 16 readings. A `Context.Reference` defaulting to the ambient constructors; `supported(name)` says whether the agent has one, and `SensorError.reason` is `Unsupported`, `NotAllowed`, `NotReadable` (no such sensor on the device) or `Failed`. |
| `Canvas` | Canvases, as an element or an `OffscreenCanvas` in any worker: `context2d` and `webgl2` (a `CanvasError` says why there is no context), context loss (`contextLoss`, `untilLost`, `retryOnLost`), `ImageBitmap`s closed with their scope (`bitmap`, `transferToBitmap`), `toBlob` and `imageData`. |
| `CanvasTesting` | `make({ width, height })`: a pretend canvas that records what is drawn on it (`calls`, `bitmaps`), with `lose` and `restore`. |
| `Reporting` | What the browser reports about the page or worker: `reports(types?, { buffered? })` streams content security policy violations, deprecated calls and interventions, those raised earlier first (unless `buffered: false`). `CspViolation`, `Deprecation` and `Intervention` reports have a typed `body`; any `Other` keeps the agent's. `layerLogger({ types?, level? })` logs each at `"Warn"` (or `level`), with the type, the page's URL, the blocked URL and the source line as annotations. A `Context.Reference` defaulting to the ambient `ReportingObserver`; without one (`supported: false`) there are no reports and the stream is empty. |
| `ComputePressure` | How hard the CPU is working (Chromium only): `pressure("cpu", { sampleInterval? })` streams the state now (`nominal`, `fair`, `serious` or `critical`), then each change, and stops observing when it ends. A `Context.Reference` defaulting to the ambient `PressureObserver`; `PressureError.reason` is `Unsupported`, `NotAllowed` or `Failed`. |
| `Gpu` | WebGPU, from a window or any worker with `navigator.gpu`: `GpuAdapter` and `GpuDevice` services and layers (`layer`, `layerAdapter`, `layerDevice`, `layerFrom`), the `Navigator` reference, device loss (`untilLost`, `retryOnLost`) and error scopes (`withErrorScopes`, `checked`, the `ErrorScopes` switch). |
| `GpuBuffer` | `make` and `fromData` (scoped), `encode`, `write` and `read` through a `LayoutLike` (an effect-ext `Layout` fits, and `Layout.vector`, `Layout.matrix` and `Layout.wgslIssues` match WGSL), and the `BufferUsage` and `MapMode` flags. |
| `GpuResource` | Textures and query sets (scoped), samplers, bind groups and their layouts, and the `TextureUsage` and `ShaderStage` flags. |
| `GpuPipeline` | `shaderModule` (fails with the compiler's messages), `renderPipeline`, `computePipeline`. WGSL source comes from effect-codegen. |
| `GpuCommands` | `submit` (an `Encoder` for its body, then one submit), and scoped `renderPass` / `computePass`. |
| `GpuCanvas` | A canvas (`HTMLCanvasElement` or `OffscreenCanvas`) configured for the device, and its frame's colour `target`. |
| `GpuError` | WebGPU's failures as tagged errors. |
| `GpuTesting` | `make()`: a fake `GPU` with levers (`failNext`, `shaderError`, `rejectNextPipeline`, `rejectNextMap`, `lose`) and records (`created`, `passLog`, `contents`, `submitted`). |
| `CookieStore` | Cookies in a window and a service worker: `get`, `getAll`, `set` (`expires` as a `DateTime`), `remove` and a `changes` stream over the Cookie Store API, falling back to `document.cookie` (parsed and serialised with `effect/http/Cookies`; no `changes` there) where a window lacks it. `cookie(name, schema)` reads, writes and watches one cookie through a schema. A `Context.Reference` defaulting to the ambient `cookieStore`, else `document`; every failure is a `CookieStoreError`. |
| `Caches` | The Cache Storage API as typed effects, in a window or a worker: `openCache(name)` gives a handle with `match` (an `Option`), `put`, `delete` and `keys`; `deleteCache`, `cacheNames`, and `deleteCachesExcept` to sweep old caches. Every rejection is a `CacheError`. A `Context.Reference` defaulting to the ambient `caches`; `memoryCacheStorage` for tests. |
| `StorageBuckets` | Storage Buckets (Chromium), in a window and every worker: `open(name, { persisted?, durability?, quota?, expires? })` gives a `Bucket` with its own `indexedDB`, `caches`, `directory` (for `BrowserFileSystem.layerHandle`), `persist` and `estimate`; `names` and `remove`. Without the API, `open` answers with the origin's default storage and `isolated: false`. A `Context.Reference`. |
| `EventSource` | Server-sent events in a window and in dedicated and shared workers: `connect(url, options?)` streams each event in `effect/encoding/Sse`'s `Event` shape (named `events`, `withCredentials`), through the browser's own reconnects with `Last-Event-ID`; `events(url, schema)` decodes each payload as JSON, dropping one that does not decode. A `Context.Reference` defaulting to the ambient `EventSource`; a fatal error fails with an `EventSourceError`. |
| `BrowserFileSystem` | Effect's `FileSystem` over the origin-private file system (`navigator.storage.getDirectory()`), in a window and every worker: `layer` (with `Path`), or `layerHandle(directory)` over any `FileSystemDirectoryHandle`, such as one a picker returned. A DOMException becomes the matching `SystemError` reason; what OPFS cannot do (permissions, links, times, `watch`) fails `Unknown`. Each write goes through its own writable, so it lands whole on close; in a dedicated worker, `layerWorker` (or `make(root, { syncAccess: true })`) makes `open` hold a sync access handle instead, writing in place under an exclusive lock (`Busy` while another holds it). |
| `MemoryFileSystemHandle` | An in-memory `FileSystemDirectoryHandle` that follows the platform's rules, for tests under Node and for the `FilePicker` double. |
| `Blobs` | `objectUrl(blob)`: an object URL revoked when the scope closes. `stream(blob, { chunkSize? })` reads a blob's bytes as they are pulled (failing `HtmlFiles.FileReadError`), and `fromStream(bytes, type?)` collects a byte stream into one. |
| `Compression` | gzip, deflate and raw deflate over a byte stream, through the platform's Compression Streams: `compress(format)` and `decompress(format)`, a `CompressionError` whose `reason` tells an unsupported format from corrupt or truncated bytes, and `supported(format)`. |
| `PlatformAdapter` | The kernel the platform modules share, public and unstable while more adapters move onto it: `listen` / `once` (events as a stream or one value, with `capture`, `passive`, `filter`, `preventDefault`, `stopPropagation`), `watch` (a reading, then each change, deduplicated), `observer(start, onError)` (an observer constructor as a stream of batches, disconnected when it ends), `tryPlatform(run, table, fallback, error)` (a promise call with an `AbortSignal` aborted on interruption, its rejection mapped onto a reason by `DOMException` name through `reasonOf`), `ambient(read)` (a global as an `Option`) and `signalOf` (an `AbortSignal` aborted when the scope closes). |
| `WorkerMessaging` | Schema-typed `postMessage` endpoints over any port, collecting transferables through `effect/workers/Transferable`; a scoped `MessageChannel`. |

## What Effect already provides

| Need | Effect | Here |
| --- | --- | --- |
| Workers and their messaging, `KeyValueStore`, IndexedDB | `@effect/platform-browser` | `WorkerScope`, `WorkerRuntime` and `WorkerMessaging` build the worker side beside its `BrowserWorker`; nothing else is wrapped. |
| A scheduler that yields long fiber work to input | `effect/ui/html`'s `HtmlScheduler` | Use it: `TaskScheduler.layer` and `make` are deprecated in its favour. |
| A file system | `effect/FileSystem` | `BrowserFileSystem` implements it over OPFS or a picked directory. |
| Picking and reading files through `<input type=file>` | `effect/ui/html`'s `HtmlFiles` | Not wrapped; `effect-platform-browser`'s `FilePicker` covers the File System Access pickers. |
