# @thomasfosterau/effect-platform-worker-shared

## 0.20.0

No changes in this release.

## 0.19.0

No changes in this release.

## 0.18.1

No changes in this release.

## 0.18.0

### Patch Changes

- [#467](https://github.com/thomasfosterau/effect-ext/pull/467) [`291cf2f`](https://github.com/thomasfosterau/effect-ext/commit/291cf2f324dde2c3a6f1399bb3b9e8e54b49f6bb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.

- [#473](https://github.com/thomasfosterau/effect-ext/pull/473) [`7a70a58`](https://github.com/thomasfosterau/effect-ext/commit/7a70a5849b8df8ad9cf9f4afe06c18a3f1eed602) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Bundlers now drop the parts of the library an app doesn't use. Importing one module from the root entry kept all of it, and all it reached. `dist/` has one file per module, and the calls each makes while loading are marked pure.

## 0.17.0

No changes in this release.

## 0.16.0

No changes in this release.

## 0.15.0

### Minor Changes

- [#451](https://github.com/thomasfosterau/effect-ext/pull/451) [`08ad444`](https://github.com/thomasfosterau/effect-ext/commit/08ad44403ca835f26543b5094fed98d3e893c714) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Caches` (the Cache Storage API as typed effects) moves to `effect-platform-worker-shared`, so a page can use it without depending on the service worker package.
  
  **Deprecated:** `@thomasfosterau/effect-platform-service-worker/Caches`, and `Caches` from that package's index. Both re-export the new module, and are removed in 0.16.0. Import `@thomasfosterau/effect-platform-worker-shared/Caches` instead.

- [#446](https://github.com/thomasfosterau/effect-ext/pull/446) [`fd4f107`](https://github.com/thomasfosterau/effect-ext/commit/fd4f1070169039b02a14454f29caf90781017de0) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Canvas` to `effect-platform-worker-shared` and `CanvasElement` to `effect-platform-browser`.
  
  - `Canvas.context2d` and `Canvas.webgl2` give a context, or a `CanvasError` that says why there is none, on an element or an `OffscreenCanvas`. `contextLoss`, `untilLost` and `retryOnLost` handle a lost context.
  - `Canvas.bitmap` and `Canvas.transferToBitmap` give an `ImageBitmap` that is closed with its scope. `Canvas.toBlob` and `Canvas.imageData` read a canvas.
  - `CanvasElement.transferToWorker` hands an element's drawing to a worker. `CanvasElement.fitToDevicePixels` keeps an element sharp as its size and the screen's pixel ratio change.
  - `CanvasTesting` (also `TestCanvas` in `BrowserTesting`) is a double that records what is drawn.

- [#443](https://github.com/thomasfosterau/effect-ext/pull/443) [`16508cd`](https://github.com/thomasfosterau/effect-ext/commit/16508cd7ddae54c41ee4fd1a6d642e9a876b19b2) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Compression`, `Blobs` and `DataTransfer`.
  
  - `Compression.compress` and `Compression.decompress` run a byte stream through the platform's gzip, deflate or raw deflate, in a window or a worker. A `CompressionError` says whether the format is unsupported or the bytes are corrupt or truncated, and `Compression.supported` tests a format.
  - `Blobs.objectUrl` makes an object URL that is revoked when its scope closes. `Blobs.stream` reads a blob's bytes, and `Blobs.fromStream` collects a byte stream into a `Blob`.
  - `DataTransfer.dragSource` makes an element draggable for a scope and fills each drag. `DataTransfer.pastes` and `DataTransfer.copies` read and answer clipboard events, and `DataTransfer.clipboardSupports` tests a clipboard type.

- [#450](https://github.com/thomasfosterau/effect-ext/pull/450) [`f663685`](https://github.com/thomasfosterau/effect-ext/commit/f6636859fa3e75daa18db4ca2e8051ce180f8c52) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add input devices and sensors.
  
  - `Gamepads`: connected pads, their buttons and sticks at each animation frame, and rumble that stops when interrupted.
  - `PointerLock`: raw mouse movement for the lifetime of a scope.
  - `Keyboard`: keys taken from the system while fullscreen, and the user's layout (Chromium).
  - `Motion`: device orientation and motion, with the permission some browsers ask for.
  - `Sensors` (worker-shared): accelerometer, gyroscope and orientation sensors as streams (Chromium).
  - `BrowserTesting`: `TestGamepads`, `TestPointerLock`, `TestKeyboard`, `TestMotion` and `TestSensors`.

- [#449](https://github.com/thomasfosterau/effect-ext/pull/449) [`3b9d594`](https://github.com/thomasfosterau/effect-ext/commit/3b9d594f7851c8271528abcc8ebc0b5b1bdf1c4d) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add media services.
  
  - `WebAudio`: scoped audio contexts, `resume` that says when a user gesture is missing, `decode`, `worklet`, `render`, `levels` per animation frame, and `layerAudioOutput` to play `AudioOutput` clips (and `LiveSpeech.speakerFromModel`) through a graph.
  - `MediaSession`: lock-screen and headset controls as a stream, with scoped metadata.
  - `PictureInPicture`: a floating video or window for as long as a scope is open.
  - `MediaCapabilities`, in worker-shared: how well the agent plays or records a codec.
  
  `BrowserTesting` has a double for each, and `Browser.layer` provides the three window services.

- [#444](https://github.com/thomasfosterau/effect-ext/pull/444) [`72da31a`](https://github.com/thomasfosterau/effect-ext/commit/72da31a36515a0c7d236809e99d821b8b7fc1e05) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `PageLifecycle`, `StorageEvents` and `StorageBuckets`.
  
  - `PageLifecycle` follows a page into and out of the back/forward cache, and through Chromium's freeze and resume. `onHide` starts a flush inside the event, and `refreshOnRestore` runs an effect again when a page is restored. `Browser.layer` provides it, and `TestPageLifecycle` is its double.
  - `StorageEvents.changes` streams what other tabs write to `localStorage` or `sessionStorage`, and `StorageEvents.keyValueStoreChanges` decodes one key with a schema. `TestStorageEvents` is its double.
  - `StorageBuckets.open` opens a named bucket with its own IndexedDB, caches and file system. Where the browser has no buckets it answers with the origin's default storage.

- [#452](https://github.com/thomasfosterau/effect-ext/pull/452) [`c5fd080`](https://github.com/thomasfosterau/effect-ext/commit/c5fd08042a4cd9a69136cabbbd07a08d33cf4645) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add browser reports, compute pressure and Trusted Types.
  
  - `Reporting` (worker-shared): policy violations, deprecations and interventions as a stream, and `layerLogger` to send them to Effect's logger.
  - `ComputePressure` (worker-shared): how hard the CPU is working, as a stream (Chromium).
  - `TrustedTypes`: policies by name for pages that require Trusted Types, giving plain strings where the browser lacks them.
  - `BrowserTesting`: `TestReporting`, `TestComputePressure` and `TestTrustedTypes`.

- [#454](https://github.com/thomasfosterau/effect-ext/pull/454) [`0382b5c`](https://github.com/thomasfosterau/effect-ext/commit/0382b5cbf3b6bda4b84cdf390279c5cb4cef7776) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add WebRTC and WebTransport.
  
  - `Rtc` (browser): peer connections that close with their scope, `perfectNegotiation` over any signalling, and data channels as `effect/socket` `Socket`s, which `SocketApi` speaks over.
  - `WebTransport` (worker-shared): a session with an HTTP/3 server, its streams as `Stream`s and `Sink`s, and datagrams.
  - `BrowserTesting` gains `TestRtc`, two or more peers in one process, and `TestWebTransport`, an in-memory server.

## 0.14.1

No changes in this release.

## 0.14.0

No changes in this release.

## 0.13.0

No changes in this release.

## 0.12.0

### Minor Changes

- [#399](https://github.com/thomasfosterau/effect-ext/pull/399) [`e3361e1`](https://github.com/thomasfosterau/effect-ext/commit/e3361e16378c3677e34b3c58812de8ae60853322) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Deprecate `TaskScheduler.make` and `TaskScheduler.layer` in favour of `effect/ui/html`'s `HtmlScheduler`, which runs in a window and in every worker scope, and in a benchmark (`bench/scheduler.browser.ts`) matched it on CPU-bound fiber work and on input latency in Chromium, Firefox and WebKit.
  
  To migrate, replace `TaskScheduler.layer()` with `HtmlScheduler.layer()` (`import { HtmlScheduler } from "effect/ui/html"`). For a priority, replace `TaskScheduler.layer({ priority: "background" })` with `yield* Effect.yieldNowWith(1)` at the start of the background work (below 0 is `"user-blocking"`). `TaskScheduler.withPriority` and `yieldToMain` stay.

## 0.11.0

### Minor Changes

- [#383](https://github.com/thomasfosterau/effect-ext/pull/383) [`941c56a`](https://github.com/thomasfosterau/effect-ext/commit/941c56aef64f6aff502d89b9ba8d2f82d4632e17) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `PlatformAdapter`, the shared kernel for the web platform modules (unstable): `listen` and `once`, `watch`, `observer`, `tryPlatform` with `reasonOf`, `ambient` and `signalOf`. `AppBadge`, `CookieStore`, `Performance`, the device modules, `DomObservers` and the service worker modules now build on it.
  
  `DomEvents` gains a sliding `buffer` option, `perFrame` (at most the latest event per animation frame), `delegate` (one listener on a root, with the matching element), typed custom events (`customEvent`, `dispatch`, `custom`) and pointer `drags` under pointer capture.

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.3.0

### Minor Changes

- [#269](https://github.com/thomasfosterau/effect-ext/pull/269) [`87bb1da`](https://github.com/thomasfosterau/effect-ext/commit/87bb1dac676eb14cca14e58454a94c4df6ed522c) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add WebGPU as Effect services, from slop-cricket's `effect-webgpu`, for windows and workers: `Gpu` (adapter and device layers, error scopes, `retryOnLost` to rebuild after device loss), `GpuBuffer` (scoped buffers, writes and read-back through a structural `LayoutLike`, which effect-ext's `Layout` fits), `GpuResource`, `GpuPipeline`, `GpuCommands`, `GpuCanvas`, typed `GpuError`s, and `GpuTesting`, a fake GPU for tests.

## 0.2.0

### Minor Changes

- [#254](https://github.com/thomasfosterau/effect-ext/pull/254) [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Require Effect 4.2: every package's `effect` peer is now `^4.2.0`. The `effect-evals` CLI builds on 4.2's `PathFilter`-based `FileSystem.glob`, and the cookie-store test double reads 4.2's array-valued `Cookies.cookies`.

- [#236](https://github.com/thomasfosterau/effect-ext/pull/236) [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Brand every `Schema` error and value class (`Schema.TaggedError<Self, { readonly brand: unique symbol }>`, and the same on effect-ext's AI response classes such as `ClassifyResponse`, `RerankResponse` and `SpeechResponse`). A structurally identical object no longer type-checks where one of these classes is expected: construct it with `new` instead.

- [#227](https://github.com/thomasfosterau/effect-ext/pull/227) [`16cc82a`](https://github.com/thomasfosterau/effect-ext/commit/16cc82af9fb07ebf02d5d4af0c696e0ca6baf7b8) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `Performance.layerTracer` and `Performance.measuredTracer`: wrap the current `Tracer` so that every sampled Effect span is also recorded as a user-timing measure (visible in the browser's performance panel) when it ends. Options filter spans by name and attach a span's cloneable attributes as the measure's `detail`. A refused measure is dropped, so tracing never fails the traced effect.

- [#231](https://github.com/thomasfosterau/effect-ext/pull/231) [`82b2c9d`](https://github.com/thomasfosterau/effect-ext/commit/82b2c9d8d376a543a52fd6bd0f984732242e41fc) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds sync access handles to `BrowserFileSystem`: `make(root, { syncAccess: true })`, `layerHandle(root, { syncAccess: true })` and the new `layerWorker` (OPFS in a dedicated worker) make `open` hold a `FileSystemSyncAccessHandle` for the file's scope, so reads and writes go in place under an exclusive lock instead of through a swap file each; a file already locked fails `Busy`, and a handle without sync access falls back to writables. `MemoryFileSystemHandle` gains in-memory sync access handles that lock the file as the platform does.

## 0.1.0

### Minor Changes

- [#193](https://github.com/thomasfosterau/effect-ext/pull/193) [`a69b6e8`](https://github.com/thomasfosterau/effect-ext/commit/a69b6e8f38252134fbf2759f402bddf9ea385538) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `CookieStore` to effect-platform-worker-shared: cookies in a window and a service worker over the Cookie Store API, falling back to `document.cookie` (through `effect/http/Cookies`) where a window lacks it, with `get`, `getAll`, `set` (`expires` as a `DateTime`), `remove`, a `changes` stream, and `cookie(name, schema)` for one cookie read, written and watched through a schema. effect-platform-browser's `BrowserTesting` gains `TestCookieStore`, an in-memory jar behind either API.

- [#188](https://github.com/thomasfosterau/effect-ext/pull/188) [`36a0426`](https://github.com/thomasfosterau/effect-ext/commit/36a04261a50ddffc5a3644253608d0646f279e1b) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `EventSource` to effect-platform-worker-shared: server-sent events in a window and in dedicated and shared workers, as a stream of `effect/encoding/Sse` events through the browser's own reconnects, with `events(url, schema)` to decode JSON payloads. `EventSourceClient` is a context reference that defaults to the ambient `EventSource`. effect-platform-browser's `BrowserTesting` gains `TestEventSource`, an in-memory server.

- [#178](https://github.com/thomasfosterau/effect-ext/pull/178) [`3819ce1`](https://github.com/thomasfosterau/effect-ext/commit/3819ce16c7aac48abee4dab6a5fa7aa6d5f3e589) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `BrowserFileSystem`, Effect's `FileSystem` over the origin-private file system in a window or any worker, and `MemoryFileSystemHandle`, an in-memory directory handle for tests. Add `FilePicker` to the browser package (the File System Access open, save and directory pickers, with `fileSystem` to work in a picked directory through `FileSystem`) and its `TestFilePicker` double.

- [#213](https://github.com/thomasfosterau/effect-ext/pull/213) [`7d93aac`](https://github.com/thomasfosterau/effect-ext/commit/7d93aac4d55404268eb9220ce51aa25f137ad460) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `Hid` to `effect-platform-worker-shared`: WebHID from a window or a dedicated worker. `request`, `devices` and `connections` reach the granted devices; `open` holds a device for a scope and returns a `Handle` that streams its input reports and sends output and feature reports. `BrowserTesting` gains `TestHid`, in-memory devices to drive it.

- [#205](https://github.com/thomasfosterau/effect-ext/pull/205) [`bc03884`](https://github.com/thomasfosterau/effect-ext/commit/bc03884599326079978301f98d922b4031156280) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `AppBadge` to effect-platform-worker-shared: the Badging API (`set(count?)`, `clear`) from a window or a service worker, as a context reference over the ambient `navigator`.
  
  Add `InstalledApp` to effect-platform-browser: the deferred install prompt (`installPrompt`, `installable`, `prompt`), `installed`, the launch queue's `launches` (with file handles), `relatedApps`, and `displayMode` / `displayModeChanges` over `MediaQuery`. `Browser.layer` includes it. `BrowserTesting` adds `TestInstalledApp` and `TestAppBadge`.

- [#175](https://github.com/thomasfosterau/effect-ext/pull/175) [`147be83`](https://github.com/thomasfosterau/effect-ext/commit/147be83ee06f5ad000bcf418cfafa0871ab3d1da) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Performance` to effect-platform-worker-shared: high-resolution time, user timing (`mark`, `measure`, `timed`) and the performance timeline as a stream (`observe`), the same in a window and every worker, as a context reference over the ambient `performance`. Add `WebVitals` to effect-platform-browser: LCP, CLS, INP, FCP and TTFB as streams over that timeline, each a pure fold that runs over fixture entries, plus `BrowserTesting`'s `TestPerformance`, a timeline on a manual clock.

- [#197](https://github.com/thomasfosterau/effect-ext/pull/197) [`41de55f`](https://github.com/thomasfosterau/effect-ext/commit/41de55fb03e247a2bafd2e53d847d58ce8d84259) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Peer on `effect` `^4.1.0` (and `@effect/platform-browser` `^4.1.0` for the browser package). They use `FileSystem.DirectoryEntry`, `FileSystem.lstat` and `Semaphore.takeScoped`, which first shipped in Effect 4.1.0, so the old `^4.0.0` range was never met.

- [#199](https://github.com/thomasfosterau/effect-ext/pull/199) [`32689b6`](https://github.com/thomasfosterau/effect-ext/commit/32689b608ab4a6425ada98d6e53c4a98a1ad6cd8) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `TaskScheduler` to effect-platform-worker-shared: an `effect/Scheduler` over `scheduler.postTask` (falling back to a `MessageChannel`), with `layer`, `withPriority` and `yieldToMain`. Add `Frames` to effect-platform-browser (animation frames and idle callbacks), part of `Browser.layer`, with the `TestFrames` double.

- [#211](https://github.com/thomasfosterau/effect-ext/pull/211) [`6516e9a`](https://github.com/thomasfosterau/effect-ext/commit/6516e9a3532092b296755cf33ff82cb86e823cf2) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `Serial` to `effect-platform-worker-shared`: Web Serial from a window or a dedicated worker. `request`, `ports` and `connections` reach the granted ports; `open` holds a port for a scope and returns a `Connection` that streams reads, writes bytes and sets the control lines, and closes the port when the scope closes. `BrowserTesting` gains `TestSerial`, in-memory ports to drive it.

- [#212](https://github.com/thomasfosterau/effect-ext/pull/212) [`2b05221`](https://github.com/thomasfosterau/effect-ext/commit/2b05221d425df5597537142f436b59413589a3f9) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `Usb` to `effect-platform-worker-shared`: WebUSB from a window or a dedicated worker. `request`, `devices` and `connections` reach the granted devices; `open` holds a device for a scope with a configuration selected and an interface claimed, and returns a `Handle` for bulk, interrupt and control transfers (with `inbound` streaming an endpoint's reads). `BrowserTesting` gains `TestUsb`, in-memory devices to drive it.

- [#165](https://github.com/thomasfosterau/effect-ext/pull/165) [`36f1784`](https://github.com/thomasfosterau/effect-ext/commit/36f1784a83a61c7a122fc670b627461c89335b2f) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - New packages. `effect-platform-worker-shared`: the worker global as a context reference, a worker `runMain`, and schema-typed `postMessage` endpoints. `effect-platform-worker`: dedicated and shared worker globals, their names and lifecycle, and their pages as endpoints. `effect-platform-service-worker`: Cache Storage, the caching strategies and `fetch` routes, extendable-event listeners, persistent notifications and the worker's clients, all from inside the worker. Its `Caches`, `Fetch`, `Events` and `Notifications` modules are effect-ext's former `ServiceWorker` subpath.
