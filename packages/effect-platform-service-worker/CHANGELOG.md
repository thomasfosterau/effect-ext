# @thomasfosterau/effect-platform-service-worker

## 0.20.0

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-platform-worker-shared@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-platform-worker-shared@0.19.0

## 0.18.1

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-platform-worker-shared@0.18.1

## 0.18.0

### Patch Changes

- [#467](https://github.com/thomasfosterau/effect-ext/pull/467) [`291cf2f`](https://github.com/thomasfosterau/effect-ext/commit/291cf2f324dde2c3a6f1399bb3b9e8e54b49f6bb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.

- [#473](https://github.com/thomasfosterau/effect-ext/pull/473) [`7a70a58`](https://github.com/thomasfosterau/effect-ext/commit/7a70a5849b8df8ad9cf9f4afe06c18a3f1eed602) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Bundlers now drop the parts of the library an app doesn't use. Importing one module from the root entry kept all of it, and all it reached. `dist/` has one file per module, and the calls each makes while loading are marked pure.
- Updated dependencies [[`291cf2f`](https://github.com/thomasfosterau/effect-ext/commit/291cf2f324dde2c3a6f1399bb3b9e8e54b49f6bb), [`7a70a58`](https://github.com/thomasfosterau/effect-ext/commit/7a70a5849b8df8ad9cf9f4afe06c18a3f1eed602)]:
  - @thomasfosterau/effect-platform-worker-shared@0.18.0

## 0.17.0

### Minor Changes

- [#463](https://github.com/thomasfosterau/effect-ext/pull/463) [`745443c`](https://github.com/thomasfosterau/effect-ext/commit/745443c90cca4384fa054b6f41255ac03c127eeb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `ServiceWorkerRunner.onConnect`, a handler for `ServiceWorker.make` that serves the runner through a `ServiceWorker`: registered synchronously, it buffers a page's connect message until the runner started from the same `WorkerRunnerPlatform` runs, so a page that connects as the worker's first event is served. `Events.onMessage` now ignores `ServiceWorkerRunner.CONNECT` instead of logging it as dropped.

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-platform-worker-shared@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-platform-worker-shared@0.16.0

## 0.15.0

### Minor Changes

- [#453](https://github.com/thomasfosterau/effect-ext/pull/453) [`da489ff`](https://github.com/thomasfosterau/effect-ext/commit/da489ff994d53160c6c6d016ce686ed1b692c779) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add background sync registration, background fetch, static routes and share targets.
  
  - `ServiceWorkerContainer`: `registerSync`, `registerPeriodicSync`, `unregisterPeriodicSync` and `syncTags` (Chromium). `ContainerError` gains the reason `NotAllowed`.
  - `BackgroundFetch` (browser): start a download that outlives the page, follow its progress and stop it (Chromium).
  - `BackgroundFetch` (service worker): handlers for a download that succeeded, failed, was stopped or was clicked.
  - `Fetch.staticRoutes`: routes the browser follows without starting the worker.
  - `Fetch.shareTarget`: a route that decodes what another app shares, then redirects to a page.

- [#451](https://github.com/thomasfosterau/effect-ext/pull/451) [`08ad444`](https://github.com/thomasfosterau/effect-ext/commit/08ad44403ca835f26543b5094fed98d3e893c714) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Caches` (the Cache Storage API as typed effects) moves to `effect-platform-worker-shared`, so a page can use it without depending on the service worker package.
  
  **Deprecated:** `@thomasfosterau/effect-platform-service-worker/Caches`, and `Caches` from that package's index. Both re-export the new module, and are removed in 0.16.0. Import `@thomasfosterau/effect-platform-worker-shared/Caches` instead.

- [#428](https://github.com/thomasfosterau/effect-ext/pull/428) [`d8fcae7`](https://github.com/thomasfosterau/effect-ext/commit/d8fcae7d552ecd48f7c4bf438f052cad76fab767) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - A service worker is now a list of handlers that one synchronous call registers: `ServiceWorker.run(ServiceWorker.make(...handlers), layer)`. The layer is built inside the first event, so it may be asynchronous.
  
  New: `Lifecycle.onInstall`, `Lifecycle.onActivate`, `Lifecycle.migrate` (activation work that is retried until it succeeds, before the worker serves anything) and `Lifecycle.skipWaiting`; `Events.onEvent` for an extendable event with no handler of its own.
  
  **Breaking:** the listener builders are gone. Pass the handler to `ServiceWorker.make` instead of calling `addEventListener`:
  
  - `Events.extendableListener` → `Lifecycle.onInstall` / `Lifecycle.onActivate` (each takes an effect, not a callback), or `Events.onEvent`
  - `Events.messageListener` / `pushListener` / `syncListener` / `periodicSyncListener` → `Events.onMessage` / `onPush` / `onSync` / `onPeriodicSync`
  - `Fetch.fetchListener` → `Fetch.onFetch`
  - `Notifications.notificationClickListener` / `notificationCloseListener` → `Notifications.onNotificationClick` / `onNotificationClose`
  - `CookieSubscriptions.cookieChangeListener` → `CookieSubscriptions.onCookieChange`
  
  Fixed: an `install` handler that threw before returning its effect let the browser activate the version with nothing installed.

### Patch Changes

- Updated dependencies [[`08ad444`](https://github.com/thomasfosterau/effect-ext/commit/08ad44403ca835f26543b5094fed98d3e893c714), [`fd4f107`](https://github.com/thomasfosterau/effect-ext/commit/fd4f1070169039b02a14454f29caf90781017de0), [`16508cd`](https://github.com/thomasfosterau/effect-ext/commit/16508cd7ddae54c41ee4fd1a6d642e9a876b19b2), [`f663685`](https://github.com/thomasfosterau/effect-ext/commit/f6636859fa3e75daa18db4ca2e8051ce180f8c52), [`3b9d594`](https://github.com/thomasfosterau/effect-ext/commit/3b9d594f7851c8271528abcc8ebc0b5b1bdf1c4d), [`72da31a`](https://github.com/thomasfosterau/effect-ext/commit/72da31a36515a0c7d236809e99d821b8b7fc1e05), [`c5fd080`](https://github.com/thomasfosterau/effect-ext/commit/c5fd08042a4cd9a69136cabbbd07a08d33cf4645), [`0382b5c`](https://github.com/thomasfosterau/effect-ext/commit/0382b5cbf3b6bda4b84cdf390279c5cb4cef7776)]:
  - @thomasfosterau/effect-platform-worker-shared@0.15.0

## 0.14.1

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-platform-worker-shared@0.14.1

## 0.14.0

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-platform-worker-shared@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-platform-worker-shared@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [[`e3361e1`](https://github.com/thomasfosterau/effect-ext/commit/e3361e16378c3677e34b3c58812de8ae60853322)]:
  - @thomasfosterau/effect-platform-worker-shared@0.12.0

## 0.11.0

### Patch Changes

- [#383](https://github.com/thomasfosterau/effect-ext/pull/383) [`941c56a`](https://github.com/thomasfosterau/effect-ext/commit/941c56aef64f6aff502d89b9ba8d2f82d4632e17) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `PlatformAdapter`, the shared kernel for the web platform modules (unstable): `listen` and `once`, `watch`, `observer`, `tryPlatform` with `reasonOf`, `ambient` and `signalOf`. `AppBadge`, `CookieStore`, `Performance`, the device modules, `DomObservers` and the service worker modules now build on it.
  
  `DomEvents` gains a sliding `buffer` option, `perFrame` (at most the latest event per animation frame), `delegate` (one listener on a root, with the matching element), typed custom events (`customEvent`, `dispatch`, `custom`) and pointer `drags` under pointer capture.
- Updated dependencies [[`941c56a`](https://github.com/thomasfosterau/effect-ext/commit/941c56aef64f6aff502d89b9ba8d2f82d4632e17)]:
  - @thomasfosterau/effect-platform-worker-shared@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-platform-worker-shared@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-platform-worker-shared@0.9.0

## 0.2.1

### Patch Changes

- Updated dependencies [[`87bb1da`](https://github.com/thomasfosterau/effect-ext/commit/87bb1dac676eb14cca14e58454a94c4df6ed522c)]:
  - @thomasfosterau/effect-platform-worker-shared@0.3.0

## 0.2.0

### Minor Changes

- [#236](https://github.com/thomasfosterau/effect-ext/pull/236) [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `CacheHandle.keys` is an `Effect` rather than a function returning one: write `yield* cache.keys` instead of `yield* cache.keys()`.

- [#254](https://github.com/thomasfosterau/effect-ext/pull/254) [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Require Effect 4.2: every package's `effect` peer is now `^4.2.0`. The `effect-evals` CLI builds on 4.2's `PathFilter`-based `FileSystem.glob`, and the cookie-store test double reads 4.2's array-valued `Cookies.cookies`.

- [#236](https://github.com/thomasfosterau/effect-ext/pull/236) [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Brand every `Schema` error and value class (`Schema.TaggedError<Self, { readonly brand: unique symbol }>`, and the same on effect-ext's AI response classes such as `ClassifyResponse`, `RerankResponse` and `SpeechResponse`). A structurally identical object no longer type-checks where one of these classes is expected: construct it with `new` instead.

- [#228](https://github.com/thomasfosterau/effect-ext/pull/228) [`fecc71f`](https://github.com/thomasfosterau/effect-ext/commit/fecc71f3a1fa5b63d6cdce19570aa1bae06af0aa) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `CookieSubscriptions` to effect-platform-service-worker: cookie change subscriptions inside a service worker. `subscribe`, `unsubscribe` and `subscriptions` go through `self.registration.cookies` (a context reference, `Unsupported` outside a service worker), and `cookieChangeListener` turns `cookiechange` events into `CookieStore.CookieChange` values for a handler run inside `waitUntil`. `memoryCookieSubscriptions` is an in-memory manager for tests.

### Patch Changes

- Updated dependencies [[`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300), [`16cc82a`](https://github.com/thomasfosterau/effect-ext/commit/16cc82af9fb07ebf02d5d4af0c696e0ca6baf7b8), [`82b2c9d`](https://github.com/thomasfosterau/effect-ext/commit/82b2c9d8d376a543a52fd6bd0f984732242e41fc)]:
  - @thomasfosterau/effect-platform-worker-shared@0.2.0

## 0.1.0

### Minor Changes

- [#197](https://github.com/thomasfosterau/effect-ext/pull/197) [`41de55f`](https://github.com/thomasfosterau/effect-ext/commit/41de55fb03e247a2bafd2e53d847d58ce8d84259) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Peer on `effect` `^4.1.0` (and `@effect/platform-browser` `^4.1.0` for the browser package). They use `FileSystem.DirectoryEntry`, `FileSystem.lstat` and `Semaphore.takeScoped`, which first shipped in Effect 4.1.0, so the old `^4.0.0` range was never met.

- [#171](https://github.com/thomasfosterau/effect-ext/pull/171) [`f29bb3a`](https://github.com/thomasfosterau/effect-ext/commit/f29bb3a9265b2daf3fb5f94009fb3d73955b02ce) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Events.pushListener`, `syncListener` and `periodicSyncListener`; the `NavigationPreload` module and `Fetch.withNavigationPreload`; and `ServiceWorkerRunner`, an `effect/workers` runner platform whose clients are pages, each connected over its own `MessagePort`.

- [#165](https://github.com/thomasfosterau/effect-ext/pull/165) [`36f1784`](https://github.com/thomasfosterau/effect-ext/commit/36f1784a83a61c7a122fc670b627461c89335b2f) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - New packages. `effect-platform-worker-shared`: the worker global as a context reference, a worker `runMain`, and schema-typed `postMessage` endpoints. `effect-platform-worker`: dedicated and shared worker globals, their names and lifecycle, and their pages as endpoints. `effect-platform-service-worker`: Cache Storage, the caching strategies and `fetch` routes, extendable-event listeners, persistent notifications and the worker's clients, all from inside the worker. Its `Caches`, `Fetch`, `Events` and `Notifications` modules are effect-ext's former `ServiceWorker` subpath.

### Patch Changes

- Updated dependencies [[`a69b6e8`](https://github.com/thomasfosterau/effect-ext/commit/a69b6e8f38252134fbf2759f402bddf9ea385538), [`36a0426`](https://github.com/thomasfosterau/effect-ext/commit/36a04261a50ddffc5a3644253608d0646f279e1b), [`3819ce1`](https://github.com/thomasfosterau/effect-ext/commit/3819ce16c7aac48abee4dab6a5fa7aa6d5f3e589), [`7d93aac`](https://github.com/thomasfosterau/effect-ext/commit/7d93aac4d55404268eb9220ce51aa25f137ad460), [`bc03884`](https://github.com/thomasfosterau/effect-ext/commit/bc03884599326079978301f98d922b4031156280), [`147be83`](https://github.com/thomasfosterau/effect-ext/commit/147be83ee06f5ad000bcf418cfafa0871ab3d1da), [`41de55f`](https://github.com/thomasfosterau/effect-ext/commit/41de55fb03e247a2bafd2e53d847d58ce8d84259), [`32689b6`](https://github.com/thomasfosterau/effect-ext/commit/32689b608ab4a6425ada98d6e53c4a98a1ad6cd8), [`6516e9a`](https://github.com/thomasfosterau/effect-ext/commit/6516e9a3532092b296755cf33ff82cb86e823cf2), [`2b05221`](https://github.com/thomasfosterau/effect-ext/commit/2b05221d425df5597537142f436b59413589a3f9), [`36f1784`](https://github.com/thomasfosterau/effect-ext/commit/36f1784a83a61c7a122fc670b627461c89335b2f)]:
  - @thomasfosterau/effect-platform-worker-shared@0.1.0
