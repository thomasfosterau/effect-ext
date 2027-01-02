# @thomasfosterau/effect-platform-browser

## 0.20.0

### Patch Changes

- [#490](https://github.com/thomasfosterau/effect-ext/pull/490) [`dc9945a`](https://github.com/thomasfosterau/effect-ext/commit/dc9945aa6c13a3a5e2396fe665ab8815332cfadc) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Document that `PointerLock.lock` also fails with `InvalidState` in Firefox when the page does not have the focus.
- Updated dependencies [[`df9fa53`](https://github.com/thomasfosterau/effect-ext/commit/df9fa53114f080a7d5c80da4f63227d902ab8dde), [`f15c6ae`](https://github.com/thomasfosterau/effect-ext/commit/f15c6aed747fc0e1bc36f873f76d3eca06fe5e78)]:
  - @thomasfosterau/effect-ext@0.20.0
  - @thomasfosterau/effect-platform-worker-shared@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [[`9290869`](https://github.com/thomasfosterau/effect-ext/commit/92908695d408663dd12840663642924fd8609537)]:
  - @thomasfosterau/effect-ext@0.19.0
  - @thomasfosterau/effect-platform-worker-shared@0.19.0

## 0.18.1

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-ext@0.18.1
  - @thomasfosterau/effect-platform-worker-shared@0.18.1

## 0.18.0

### Minor Changes

- [#469](https://github.com/thomasfosterau/effect-ext/pull/469) [`df5fb7b`](https://github.com/thomasfosterau/effect-ext/commit/df5fb7b19661f3d8efc106c3faef49642ee8e3b2) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** `lang` in `SpeechRecognition`, `SpeechSynthesis` and `Nfc` records is effect-ext's `Langtag` `LanguageTag`, which a `Locale` also is, and an `Nfc` record's `mediaType` is `Mime`'s `MediaType`. Wrap a literal: `Locale.make("en-AU")`.

- [#469](https://github.com/thomasfosterau/effect-ext/pull/469) [`4048f55`](https://github.com/thomasfosterau/effect-ext/commit/4048f55a0b712d00ecd1907f3e3d89b5b4cc082d) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** the binary fields of `Credentials`' WebAuthn JSON are effect-ext's `EncodedBytes.Base64UrlString`, and `Credentials.Base64UrlString` is gone. Decode options with `CreationOptionsJson` / `RequestOptionsJson` before `register` / `authenticate`: an object literal no longer fits their type. Decoding now accepts padding and refuses a value of impossible length, so a malformed field fails there rather than as an `Encoding` error from the ceremony.

### Patch Changes

- [#467](https://github.com/thomasfosterau/effect-ext/pull/467) [`291cf2f`](https://github.com/thomasfosterau/effect-ext/commit/291cf2f324dde2c3a6f1399bb3b9e8e54b49f6bb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.

- [#473](https://github.com/thomasfosterau/effect-ext/pull/473) [`7a70a58`](https://github.com/thomasfosterau/effect-ext/commit/7a70a5849b8df8ad9cf9f4afe06c18a3f1eed602) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Bundlers now drop the parts of the library an app doesn't use. Importing one module from the root entry kept all of it, and all it reached. `dist/` has one file per module, and the calls each makes while loading are marked pure.
- Updated dependencies [[`4048f55`](https://github.com/thomasfosterau/effect-ext/commit/4048f55a0b712d00ecd1907f3e3d89b5b4cc082d), [`230bddf`](https://github.com/thomasfosterau/effect-ext/commit/230bddfb243fa0a9a2acc6a435c54dba47a188da), [`291cf2f`](https://github.com/thomasfosterau/effect-ext/commit/291cf2f324dde2c3a6f1399bb3b9e8e54b49f6bb), [`7a70a58`](https://github.com/thomasfosterau/effect-ext/commit/7a70a5849b8df8ad9cf9f4afe06c18a3f1eed602)]:
  - @thomasfosterau/effect-ext@0.18.0
  - @thomasfosterau/effect-platform-worker-shared@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies []:
  - @thomasfosterau/effect-ext@0.17.0
  - @thomasfosterau/effect-platform-worker-shared@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [[`5ff84d8`](https://github.com/thomasfosterau/effect-ext/commit/5ff84d8e1de98a9d7d9d88060742663294d7a8fa)]:
  - @thomasfosterau/effect-ext@0.16.0
  - @thomasfosterau/effect-platform-worker-shared@0.16.0

## 0.15.0

### Minor Changes

- [#445](https://github.com/thomasfosterau/effect-ext/pull/445) [`91695a8`](https://github.com/thomasfosterau/effect-ext/commit/91695a88ca5244c7aeb84c2aae9b2a5217a4249b) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Animations` and `ViewTransitions`, and view transitions between routes in `Navigation.intercept`.
  
  - `Animations.animate` runs a Web Animation to its end and cancels it when interrupted. With `commit: true` the final style stays inline. `Animations.play` keeps an animation for a scope, and `Animations.settled` waits for whatever is already animating.
  - `ViewTransitions.withViewTransition` runs an effect as a view transition's update, or plainly where the browser has none. Interrupting it skips the animation. `Browser.layer` provides the service.
  - `Navigation.intercept` takes `viewTransition`, which runs each handler's effect inside a transition of the types it returns. A `Destination` now also has `from` and `direction` (`"forward"`, `"back"` or `"none"`).

- [#453](https://github.com/thomasfosterau/effect-ext/pull/453) [`da489ff`](https://github.com/thomasfosterau/effect-ext/commit/da489ff994d53160c6c6d016ce686ed1b692c779) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add background sync registration, background fetch, static routes and share targets.
  
  - `ServiceWorkerContainer`: `registerSync`, `registerPeriodicSync`, `unregisterPeriodicSync` and `syncTags` (Chromium). `ContainerError` gains the reason `NotAllowed`.
  - `BackgroundFetch` (browser): start a download that outlives the page, follow its progress and stop it (Chromium).
  - `BackgroundFetch` (service worker): handlers for a download that succeeded, failed, was stopped or was clicked.
  - `Fetch.staticRoutes`: routes the browser follows without starting the worker.
  - `Fetch.shareTarget`: a route that decodes what another app shares, then redirects to a page.

- [#446](https://github.com/thomasfosterau/effect-ext/pull/446) [`fd4f107`](https://github.com/thomasfosterau/effect-ext/commit/fd4f1070169039b02a14454f29caf90781017de0) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Canvas` to `effect-platform-worker-shared` and `CanvasElement` to `effect-platform-browser`.
  
  - `Canvas.context2d` and `Canvas.webgl2` give a context, or a `CanvasError` that says why there is none, on an element or an `OffscreenCanvas`. `contextLoss`, `untilLost` and `retryOnLost` handle a lost context.
  - `Canvas.bitmap` and `Canvas.transferToBitmap` give an `ImageBitmap` that is closed with its scope. `Canvas.toBlob` and `Canvas.imageData` read a canvas.
  - `CanvasElement.transferToWorker` hands an element's drawing to a worker. `CanvasElement.fitToDevicePixels` keeps an element sharp as its size and the screen's pixel ratio change.
  - `CanvasTesting` (also `TestCanvas` in `BrowserTesting`) is a double that records what is drawn.

- [#443](https://github.com/thomasfosterau/effect-ext/pull/443) [`16508cd`](https://github.com/thomasfosterau/effect-ext/commit/16508cd7ddae54c41ee4fd1a6d642e9a876b19b2) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Compression`, `Blobs` and `DataTransfer`.
  
  - `Compression.compress` and `Compression.decompress` run a byte stream through the platform's gzip, deflate or raw deflate, in a window or a worker. A `CompressionError` says whether the format is unsupported or the bytes are corrupt or truncated, and `Compression.supported` tests a format.
  - `Blobs.objectUrl` makes an object URL that is revoked when its scope closes. `Blobs.stream` reads a blob's bytes, and `Blobs.fromStream` collects a byte stream into a `Blob`.
  - `DataTransfer.dragSource` makes an element draggable for a scope and fills each drag. `DataTransfer.pastes` and `DataTransfer.copies` read and answer clipboard events, and `DataTransfer.clipboardSupports` tests a clipboard type.

- [#456](https://github.com/thomasfosterau/effect-ext/pull/456) [`9e3e4ee`](https://github.com/thomasfosterau/effect-ext/commit/9e3e4eef612b9238349912d5757aff903ad94998) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add three services over Chromium's desktop APIs, each with a double in `BrowserTesting`.
  
  - `EyeDropper`: a colour from anywhere on the screen, `None` when the user presses Esc.
  - `Screens`: every screen and the one the window is on, now and as they change. `Fullscreen.enter` and `withFullscreen` take one as `{ screen }`.
  - `LocalFonts`: the installed fonts, each file read only when asked for.

- [#432](https://github.com/thomasfosterau/effect-ext/pull/432) [`ff4f801`](https://github.com/thomasfosterau/effect-ext/commit/ff4f801a8dee4d7615ca839e66017188c41644ab) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Dialog`, `Popover` and `ShadowDom`, form-associated and shadow-rooted custom elements, and font loading.
  
  - `Dialog.modal` shows a `<dialog>` modally and answers its `returnValue`, or `None` when it is cancelled; interrupting it closes the dialog. `Dialog.show` holds one open for a scope, and `Dialog.cancels` streams its `cancel` events.
  - `Popover.open` shows a popover for a scope and hides it afterwards only if it opened it and it is still showing. `Popover.toggles` streams `toggle` events, and `Popover.whileOpen` runs an effect while a popover shows.
  - `ShadowDom.attach`, `stylesheet`, `resolveStyles` and `adopt` attach shadow roots and adopt constructed stylesheets.
  - `CustomElements.define` takes `shadow`, `formAssociated`, `formReset`, `formStateRestore` and `formDisabled`. Each lifecycle effect also gets the element's `Parts`: its `ElementInternals` and its shadow root.
  - `Document.fontsReady`, `loadFont` and `addFont` cover the Font Loading API. `addFont` removes the face when its scope closes.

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

- [#455](https://github.com/thomasfosterau/effect-ext/pull/455) [`a95ba08`](https://github.com/thomasfosterau/effect-ext/commit/a95ba084840dc5e4f92bccce43d02c7a2a9016e7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Nfc` (Web NFC: scan tags as a stream, write to them, lock them) and `ContactPicker` (`navigator.contacts`), both Chromium on Android only, with the `TestNfc` and `TestContactPicker` doubles.

- [#444](https://github.com/thomasfosterau/effect-ext/pull/444) [`72da31a`](https://github.com/thomasfosterau/effect-ext/commit/72da31a36515a0c7d236809e99d821b8b7fc1e05) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `PageLifecycle`, `StorageEvents` and `StorageBuckets`.
  
  - `PageLifecycle` follows a page into and out of the back/forward cache, and through Chromium's freeze and resume. `onHide` starts a flush inside the event, and `refreshOnRestore` runs an effect again when a page is restored. `Browser.layer` provides it, and `TestPageLifecycle` is its double.
  - `StorageEvents.changes` streams what other tabs write to `localStorage` or `sessionStorage`, and `StorageEvents.keyValueStoreChanges` decodes one key with a schema. `TestStorageEvents` is its double.
  - `StorageBuckets.open` opens a named bucket with its own IndexedDB, caches and file system. Where the browser has no buckets it answers with the origin's default storage.

- [#457](https://github.com/thomasfosterau/effect-ext/pull/457) [`085be4f`](https://github.com/thomasfosterau/effect-ext/commit/085be4f477222b9f05e232f6b6669c92b1d38b0f) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Payments`, the Payment Request API as one effect that owns the browser's payment sheet: it opens it, runs your `settle` to charge the payment (or ask for a retry), and closes it however it ends. `BrowserTesting` gains `TestPayments`, which pays as the user would.

- [#452](https://github.com/thomasfosterau/effect-ext/pull/452) [`c5fd080`](https://github.com/thomasfosterau/effect-ext/commit/c5fd08042a4cd9a69136cabbbd07a08d33cf4645) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add browser reports, compute pressure and Trusted Types.
  
  - `Reporting` (worker-shared): policy violations, deprecations and interventions as a stream, and `layerLogger` to send them to Effect's logger.
  - `ComputePressure` (worker-shared): how hard the CPU is working, as a stream (Chromium).
  - `TrustedTypes`: policies by name for pages that require Trusted Types, giving plain strings where the browser lacks them.
  - `BrowserTesting`: `TestReporting`, `TestComputePressure` and `TestTrustedTypes`.

- [#454](https://github.com/thomasfosterau/effect-ext/pull/454) [`0382b5c`](https://github.com/thomasfosterau/effect-ext/commit/0382b5cbf3b6bda4b84cdf390279c5cb4cef7776) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add WebRTC and WebTransport.
  
  - `Rtc` (browser): peer connections that close with their scope, `perfectNegotiation` over any signalling, and data channels as `effect/socket` `Socket`s, which `SocketApi` speaks over.
  - `WebTransport` (worker-shared): a session with an HTTP/3 server, its streams as `Stream`s and `Sink`s, and datagrams.
  - `BrowserTesting` gains `TestRtc`, two or more peers in one process, and `TestWebTransport`, an in-memory server.

- [#447](https://github.com/thomasfosterau/effect-ext/pull/447) [`25f9ff4`](https://github.com/thomasfosterau/effect-ext/commit/25f9ff4204e7786a79ec6914bfe674475c5d936f) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Windows`: popups, iframes, and messages between them that check who is speaking.
  
  - `Windows.popup` and `Windows.frame` open a window or an iframe that closes with its scope. `Windows.closed` waits for the user to close a popup.
  - `Windows.endpoint` is a schema-typed conversation with another window. It takes messages only from that window and only on an accepted origin. Sending to `"*"` needs `allowAnyOrigin: true`.
  - `Windows.connect` and `Windows.accept` hand over a `MessagePort` after a checked handshake, whichever page is ready first.
  - `Windows.storageAccess` wraps the Storage Access API.
  - `TestWindows` in `BrowserTesting` plays both windows. `Browser.layer` provides the service.

### Patch Changes

- Updated dependencies [[`08ad444`](https://github.com/thomasfosterau/effect-ext/commit/08ad44403ca835f26543b5094fed98d3e893c714), [`fd4f107`](https://github.com/thomasfosterau/effect-ext/commit/fd4f1070169039b02a14454f29caf90781017de0), [`16508cd`](https://github.com/thomasfosterau/effect-ext/commit/16508cd7ddae54c41ee4fd1a6d642e9a876b19b2), [`4022306`](https://github.com/thomasfosterau/effect-ext/commit/4022306edd42692fc786874583a587888eeb5a57), [`e303198`](https://github.com/thomasfosterau/effect-ext/commit/e30319881e54c08e35d5f5638e661755e6a2af62), [`162c2a0`](https://github.com/thomasfosterau/effect-ext/commit/162c2a006a65120158c035ee84585b1e927a98b5), [`3687518`](https://github.com/thomasfosterau/effect-ext/commit/3687518576d51163d3e7782f7add14021d8537c9), [`f663685`](https://github.com/thomasfosterau/effect-ext/commit/f6636859fa3e75daa18db4ca2e8051ce180f8c52), [`e5fc08b`](https://github.com/thomasfosterau/effect-ext/commit/e5fc08b4f6d434b709fd38c19f7d23ba9dc3b480), [`3b9d594`](https://github.com/thomasfosterau/effect-ext/commit/3b9d594f7851c8271528abcc8ebc0b5b1bdf1c4d), [`3f50577`](https://github.com/thomasfosterau/effect-ext/commit/3f50577e8506dbf349daab6a6e90cb9c2eb0fa0d), [`4e7ed3a`](https://github.com/thomasfosterau/effect-ext/commit/4e7ed3a64749565dabf242d8e3af713c834735e1), [`72da31a`](https://github.com/thomasfosterau/effect-ext/commit/72da31a36515a0c7d236809e99d821b8b7fc1e05), [`c5fd080`](https://github.com/thomasfosterau/effect-ext/commit/c5fd08042a4cd9a69136cabbbd07a08d33cf4645), [`0382b5c`](https://github.com/thomasfosterau/effect-ext/commit/0382b5cbf3b6bda4b84cdf390279c5cb4cef7776), [`db8ccbc`](https://github.com/thomasfosterau/effect-ext/commit/db8ccbc99d07dab213c1a461bd16274007be155a), [`6e1e028`](https://github.com/thomasfosterau/effect-ext/commit/6e1e02841da4ac0567d67de434d097a8d85b1e4a)]:
  - @thomasfosterau/effect-platform-worker-shared@0.15.0
  - @thomasfosterau/effect-ext@0.15.0

## 0.14.1

### Patch Changes

- Updated dependencies [[`3cbce35`](https://github.com/thomasfosterau/effect-ext/commit/3cbce356ae22532dab197b9ff1f9fb3875e25915), [`080b3ec`](https://github.com/thomasfosterau/effect-ext/commit/080b3ec5dd242631e0b3a90f07d5927f00c0eb97)]:
  - @thomasfosterau/effect-ext@0.14.1
  - @thomasfosterau/effect-platform-worker-shared@0.14.1

## 0.14.0

### Patch Changes

- Updated dependencies [[`a4edee2`](https://github.com/thomasfosterau/effect-ext/commit/a4edee20dc7c47add1a0c4410195d8526309e46a)]:
  - @thomasfosterau/effect-ext@0.14.0
  - @thomasfosterau/effect-platform-worker-shared@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [[`5cf1fd7`](https://github.com/thomasfosterau/effect-ext/commit/5cf1fd71669ac59b400e8ede16f759040c9adfa6), [`f5026d3`](https://github.com/thomasfosterau/effect-ext/commit/f5026d3c6fbdcf7e4bc725b802e3dea980dc70b9)]:
  - @thomasfosterau/effect-ext@0.13.0
  - @thomasfosterau/effect-platform-worker-shared@0.13.0

## 0.12.0

### Minor Changes

- [#401](https://github.com/thomasfosterau/effect-ext/pull/401) [`f763b45`](https://github.com/thomasfosterau/effect-ext/commit/f763b45d41ec1df1d7fda70e6d5cabc6d8c20100) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The Effect line moves in lockstep: every `@effect/*` peer (`@effect/ai-anthropic`, `@effect/ai-cloudflare`, `@effect/platform-browser`, `@effect/platform-node`) now needs `^4.2.0`, the floor `effect` already had. Install the `@effect/*` packages at the same release as `effect`.

- [#399](https://github.com/thomasfosterau/effect-ext/pull/399) [`e3361e1`](https://github.com/thomasfosterau/effect-ext/commit/e3361e16378c3677e34b3c58812de8ae60853322) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `UiSources`: `PageVisibility`, `Navigator`, `MediaQuery` and `Frames` as the platform sources `effect/ui` reads (`Query.Visibility`, `Query.Connectivity`, `HtmlSubscription.MediaQueries`, `HtmlSubscription.AnimationFrames`), so an `effect/ui` app runs on the same services and `BrowserTesting` doubles as the rest of the page.

### Patch Changes

- Updated dependencies [[`3d2eb9c`](https://github.com/thomasfosterau/effect-ext/commit/3d2eb9ce90a0c1d4693f3b6ade7b293803e19413), [`7cc3d2a`](https://github.com/thomasfosterau/effect-ext/commit/7cc3d2a564fc4c482622061a4812330bc8d23473), [`b48f068`](https://github.com/thomasfosterau/effect-ext/commit/b48f068a1ff17ffe3e60c9e2db377046b339ff2f), [`60903d6`](https://github.com/thomasfosterau/effect-ext/commit/60903d64046c34636857adbe091fd43e44cdbf6c), [`e3361e1`](https://github.com/thomasfosterau/effect-ext/commit/e3361e16378c3677e34b3c58812de8ae60853322), [`c202dec`](https://github.com/thomasfosterau/effect-ext/commit/c202dec468eb616fc486ac5520969babf61231d8), [`f763b45`](https://github.com/thomasfosterau/effect-ext/commit/f763b45d41ec1df1d7fda70e6d5cabc6d8c20100), [`3e6fa6d`](https://github.com/thomasfosterau/effect-ext/commit/3e6fa6ddb76c7817f3e614786c53fb55cd489b18), [`4424fb9`](https://github.com/thomasfosterau/effect-ext/commit/4424fb99cd307d69b145f401309f6200b73b4f1c), [`12384bf`](https://github.com/thomasfosterau/effect-ext/commit/12384bf1bc7a920ac3591827bef6bcd0f9543444), [`a1cb9b4`](https://github.com/thomasfosterau/effect-ext/commit/a1cb9b4b4a1bc109c052b6ac406c955282ee8f4d), [`dc17224`](https://github.com/thomasfosterau/effect-ext/commit/dc172244d84b9ffc76e4053e477ca76db2f85cd4), [`5bbe3f2`](https://github.com/thomasfosterau/effect-ext/commit/5bbe3f20c6ff63016afc37f2ee492879f5a32b78), [`3b0e062`](https://github.com/thomasfosterau/effect-ext/commit/3b0e0627ebaaa1305cda6a7eeb8198c6e5579387)]:
  - @thomasfosterau/effect-ext@0.12.0
  - @thomasfosterau/effect-platform-worker-shared@0.12.0

## 0.11.0

### Minor Changes

- [#379](https://github.com/thomasfosterau/effect-ext/pull/379) [`c5e6b29`](https://github.com/thomasfosterau/effect-ext/commit/c5e6b29c5908652c05f6cd67dbf259a818d6a3e8) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `AppTabs`: app-level tabs that each keep their own back and forward history, captured page state and scroll position, persisted through a `KeyValueStore`, for a Safari-style tab switcher. The router reports each navigation and writes the returned tag into the entry's state; a browser Back that would leave the current tab steps back within it instead.

- [#383](https://github.com/thomasfosterau/effect-ext/pull/383) [`941c56a`](https://github.com/thomasfosterau/effect-ext/commit/941c56aef64f6aff502d89b9ba8d2f82d4632e17) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `PlatformAdapter`, the shared kernel for the web platform modules (unstable): `listen` and `once`, `watch`, `observer`, `tryPlatform` with `reasonOf`, `ambient` and `signalOf`. `AppBadge`, `CookieStore`, `Performance`, the device modules, `DomObservers` and the service worker modules now build on it.
  
  `DomEvents` gains a sliding `buffer` option, `perFrame` (at most the latest event per animation frame), `delegate` (one listener on a root, with the matching element), typed custom events (`customEvent`, `dispatch`, `custom`) and pointer `drags` under pointer capture.

- [#387](https://github.com/thomasfosterau/effect-ext/pull/387) [`206033b`](https://github.com/thomasfosterau/effect-ext/commit/206033b92f9b7295d631ef762f1272df42fb6e12) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `TextSelection`: Web Annotation selectors over the DOM, on effect-ext's `TextAnchor`. `describe` turns a `Range` (or the user's `Selection`) under a root into quote and position selectors, plus a `RangeSelector` over the nearest elements with an `id`; `anchor` finds the passage again as a `Range` after edits before, inside or after it, failing with `TextAnchor.AnchorError` when it is gone; `Highlighter` draws ranges with the CSS Custom Highlight API, or wraps their text in `<mark>` elements where the browser lacks it.

### Patch Changes

- [#384](https://github.com/thomasfosterau/effect-ext/pull/384) [`f35c4d9`](https://github.com/thomasfosterau/effect-ext/commit/f35c4d9697a8898d05c00ea3a5c4afa7c7cbb137) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** the AI model tags now report fields a provider may not supply as `T | undefined`, as `effect/ai`'s own `EmbeddingModel` does, instead of `Option<T>`. This covers `usage.inputTokens` (`RerankerModel`, `ClassifierModel`, `ImageModel`, `ModerationModel`), `usage.inputCharacters` (`SpeechModel`), `usage.durationSeconds` (`VoiceConversionModel`), and a moderation result's `flags` and a moderation response's `modelId`. Both the `ProviderResponse` contracts and the `Schema.Class` response models change. The encoded form is unchanged: an unreported value is still an omitted key.
  
  To migrate, read these fields as plain values: replace `Option.getOrUndefined(response.usage.inputTokens)` with `response.usage.inputTokens`, or wrap the field with `Option.fromUndefinedOr(...)` where you still want an `Option`. A provider built with `make` now returns `undefined` (or the number) in place of `Option.none()` (or `Option.some(n)`).
- Updated dependencies [[`f8cdfb4`](https://github.com/thomasfosterau/effect-ext/commit/f8cdfb4532019feb832e68842379861eb97d0537), [`f35c4d9`](https://github.com/thomasfosterau/effect-ext/commit/f35c4d9697a8898d05c00ea3a5c4afa7c7cbb137), [`6342746`](https://github.com/thomasfosterau/effect-ext/commit/6342746b87dfd0ff7a3b5074a482773ae06c8882), [`941c56a`](https://github.com/thomasfosterau/effect-ext/commit/941c56aef64f6aff502d89b9ba8d2f82d4632e17), [`af4059b`](https://github.com/thomasfosterau/effect-ext/commit/af4059befeea60c797645fefbabf4121519793bd), [`7acb694`](https://github.com/thomasfosterau/effect-ext/commit/7acb694e12bdede27250383e3611123de60cf8c9), [`7a22b8e`](https://github.com/thomasfosterau/effect-ext/commit/7a22b8e4b27dd4347ccc973b9554db0e16084dbd)]:
  - @thomasfosterau/effect-ext@0.11.0
  - @thomasfosterau/effect-platform-worker-shared@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [[`84f360d`](https://github.com/thomasfosterau/effect-ext/commit/84f360d8dabe7fb7fb7bf35b877c55421918b2d3)]:
  - @thomasfosterau/effect-ext@0.10.0
  - @thomasfosterau/effect-platform-worker-shared@0.10.0

## 0.9.0

### Minor Changes

- [#334](https://github.com/thomasfosterau/effect-ext/pull/334) [`5730ef4`](https://github.com/thomasfosterau/effect-ext/commit/5730ef472f1c2a29875619b569d344e9885e8e72) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Navigation.navigate` refuses a URL whose scheme is not `http:` or `https:` with an `InvalidUrl` `NavigationError`, so a `javascript:` or `data:` target taken from a `?next=` parameter is no longer run. Pass `schemes` to allow others (`DEFAULT_SCHEMES` holds the default), and `sameOrigin: true` to refuse a target on another origin, the guard for a redirect target read from the URL. Over the Navigation API the target is now resolved against the current entry's URL before it is handed to `navigation.navigate`, as the `history` fallback already did.

### Patch Changes

- Updated dependencies [[`5730ef4`](https://github.com/thomasfosterau/effect-ext/commit/5730ef472f1c2a29875619b569d344e9885e8e72)]:
  - @thomasfosterau/effect-ext@0.9.0
  - @thomasfosterau/effect-platform-worker-shared@0.9.0

## 0.2.3

### Patch Changes

- Updated dependencies [[`7b64659`](https://github.com/thomasfosterau/effect-ext/commit/7b64659197145ab5754673b86fe6669279ee14f6)]:
  - @thomasfosterau/effect-ext@0.8.0

## 0.2.2

### Patch Changes

- Updated dependencies [[`f38568f`](https://github.com/thomasfosterau/effect-ext/commit/f38568f26f83e34258408709ba496bf0ff89041e)]:
  - @thomasfosterau/effect-ext@0.7.0

## 0.2.1

### Patch Changes

- Updated dependencies [[`7ee3ebd`](https://github.com/thomasfosterau/effect-ext/commit/7ee3ebd4f6e314186ebc8004a5a2f131386e428a), [`b493643`](https://github.com/thomasfosterau/effect-ext/commit/b4936432d68ffe557e8a95d549711a041e84c3dd), [`65eb9f8`](https://github.com/thomasfosterau/effect-ext/commit/65eb9f8aed0e8e12d7a5fc6e0203cae21fbe769e), [`cd0a0c9`](https://github.com/thomasfosterau/effect-ext/commit/cd0a0c9bbc35a09f9d5cf0ec7d9ad93212a8ce56), [`32b3f97`](https://github.com/thomasfosterau/effect-ext/commit/32b3f97f592c8ff82ea6eb9bc60db5ccd9ec4b86), [`67bdc78`](https://github.com/thomasfosterau/effect-ext/commit/67bdc781d53b708209034eb5441562a452a5d364), [`87bb1da`](https://github.com/thomasfosterau/effect-ext/commit/87bb1dac676eb14cca14e58454a94c4df6ed522c)]:
  - @thomasfosterau/effect-ext@0.6.0
  - @thomasfosterau/effect-platform-worker-shared@0.3.0

## 0.2.0

### Minor Changes

- [#232](https://github.com/thomasfosterau/effect-ext/pull/232) [`b792ce3`](https://github.com/thomasfosterau/effect-ext/commit/b792ce3817fe956e764d186d3a4005e1990ddf59) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Credentials` gains the rest of the Credential Management API: `storePassword` and `password` (`PasswordCredential`), `identity` and `disconnectIdentity` (FedCM), and `preventSilentAccess`, with a `Network` failure reason for FedCM. `TestCredentials` gains a password store and scripted identity providers.

- [#258](https://github.com/thomasfosterau/effect-ext/pull/258) [`7c981b4`](https://github.com/thomasfosterau/effect-ext/commit/7c981b497b2cd24cd1df2407a78281586d38c048) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds the DOM as Effect services and modules. `Document` (any document: element creation, ready state and `awaitReadyState`, focus, `Option`-returning queries that narrow through a refinement, and its events as a stream) and `HtmlDocument`, which extends it with `createElement` typed by tag, `body`, `head` and the title; `HtmlDocument.layer` provides both. `Element.make` and `HtmlElement.make` create elements with their attributes and children through those services, with `setAttribute`, `append`, a scoped `mount` and the rest failing as a `DomError`; `HtmlElement` has a type for every HTML element class and `is(tag)` to narrow a queried element. `CustomElements.define` registers a custom element whose `connected` effect runs in a scope that closes on disconnect. `DomEvents` turns any event target's events into a `Stream` (`events`) or an `Effect` (`next`), typed by the target's DOM event map. `Browser.layer` includes `HtmlDocument` and `CustomElements`.

- [#254](https://github.com/thomasfosterau/effect-ext/pull/254) [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Require Effect 4.2: every package's `effect` peer is now `^4.2.0`. The `effect-evals` CLI builds on 4.2's `PathFilter`-based `FileSystem.glob`, and the cookie-store test double reads 4.2's array-valued `Cookies.cookies`.

- [#230](https://github.com/thomasfosterau/effect-ext/pull/230) [`8b56c61`](https://github.com/thomasfosterau/effect-ext/commit/8b56c61489a9053e3c90d0421eaa14bcce0657f7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `FileDrop` to effect-platform-browser: `drops(target)` streams each drop onto an element as its items, each a `File` or `Directory` handle (Chromium's `getAsFileSystemHandle`, the same handles `FilePicker` returns, so a dropped directory becomes a `FileSystem` through `BrowserFileSystem`) or, where the agent has none, a `Blob` with the dropped `File`. `BrowserTesting` gains `TestFileDrop`, a drop target whose `Control` drops paths from an in-memory disk.

- [#229](https://github.com/thomasfosterau/effect-ext/pull/229) [`a2fb0fe`](https://github.com/thomasfosterau/effect-ext/commit/a2fb0fe64cca255b2bd0454ef6f8d160b071e91b) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds handle permissions to `FilePicker`: `permission(handle, mode)` reads a file or directory handle's permission (`granted`, `denied` or `prompt`) and `requestPermission(handle, mode)` asks the user for it, failing `NotAllowed` without a user gesture. `fileSystem` takes a stored directory `handle` in place of the picker, asking for the permission it lacks first. `TestFilePicker`'s `Control` gains `stored`, `setPermission`, `respondToRequest` and `permissionRequests`, and the handles it picks answer permission calls.

- [#236](https://github.com/thomasfosterau/effect-ext/pull/236) [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Brand every `Schema` error and value class (`Schema.TaggedError<Self, { readonly brand: unique symbol }>`, and the same on effect-ext's AI response classes such as `ClassifyResponse`, `RerankResponse` and `SpeechResponse`). A structurally identical object no longer type-checks where one of these classes is expected: construct it with `new` instead.

- [#237](https://github.com/thomasfosterau/effect-ext/pull/237) [`115b582`](https://github.com/thomasfosterau/effect-ext/commit/115b58281c8dd5722513e6aad7ff87147df57720) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Speaker` and `Dictation` to effect-ext: provider-neutral services for speech said out loud on the device (`say`) and live speech to text (`listen`, a stream of `Transcript` readings), each built with `make` and failing only with `AiError`.
  
  effect-platform-browser now depends on effect-ext and adds two modules. `AudioOutput` plays audio bytes through an `<audio>` element, finishing when the clip ends; `Browser.layer` includes it, and `BrowserTesting` adds `TestAudioOutput`. `LiveSpeech` provides `Speaker` and `Dictation` as layers over the browser: `speakerFromSynthesis` (the browser's own voices), `speakerFromModel` (any `SpeechModel`, played through `AudioOutput`) and `dictationFromRecognition` (the browser's own recogniser), mapping each browser failure onto an `AiError` reason.

- [#254](https://github.com/thomasfosterau/effect-ext/pull/254) [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Speech-to-text is now Effect's own `TranscriptionModel` from `effect/ai` (new in Effect 4.2); effect-ext's `TranscriptionModel` module and subpath are removed.
  
  - `ElevenLabsTranscriptionModel.layer` provides `effect/ai`'s `TranscriptionModel`. Call `TranscriptionModel.transcribe({ audio: { mediaType, data } })`, where `data` is bytes, base64 text or a `URL` (sent to Scribe as `cloud_storage_url`). A stream of chunks is no longer accepted: collect it first. Segment offsets and the duration are `Duration`s, absent values are `undefined` rather than `Option`, and `usage.durationSeconds` is `usage.audioDuration`. `transcribeLive` fails with `InvalidUserInputError`, since Scribe has no live endpoint.
  - `Dictation.listen` streams `effect/ai` `TranscriptionModel.SegmentUpdate`s (`{ _tag: "SegmentUpdate", id, text, final }`, `id` the phrase's index as a string) instead of `Dictation.Transcript`, which is removed. Providers still supply `{ index, text, isFinal }` readings, so `LiveSpeech.dictationFromRecognition` is unchanged apart from what it emits.

### Patch Changes

- Updated dependencies [[`fc5d945`](https://github.com/thomasfosterau/effect-ext/commit/fc5d945237f10a0716c48b7b6a97bb555084e404), [`397a00e`](https://github.com/thomasfosterau/effect-ext/commit/397a00e6c4ece2d8ff30dfc0edb2449ebc76ebcd), [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`38a568d`](https://github.com/thomasfosterau/effect-ext/commit/38a568debd5c5388d22a6f2b154e08d2a8d9e9fe), [`c874466`](https://github.com/thomasfosterau/effect-ext/commit/c874466831d09a9a00fbe8a41b006ebc8b2dd723), [`6f3812e`](https://github.com/thomasfosterau/effect-ext/commit/6f3812e4832fda75a366d0d827fbf34fc4595489), [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`c990546`](https://github.com/thomasfosterau/effect-ext/commit/c9905461377966b77322fd36af58d4317d995c3f), [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300), [`d4e6fc5`](https://github.com/thomasfosterau/effect-ext/commit/d4e6fc52ff67ee4a8151fa9d2da7bd15eaa02300), [`16cc82a`](https://github.com/thomasfosterau/effect-ext/commit/16cc82af9fb07ebf02d5d4af0c696e0ca6baf7b8), [`f7ff718`](https://github.com/thomasfosterau/effect-ext/commit/f7ff718c15df6fbca782df5e482b83be5e1ba7e9), [`e16823f`](https://github.com/thomasfosterau/effect-ext/commit/e16823f3bd3df737d98180dfdaf0d9d7b4b41fce), [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`115b582`](https://github.com/thomasfosterau/effect-ext/commit/115b58281c8dd5722513e6aad7ff87147df57720), [`82b2c9d`](https://github.com/thomasfosterau/effect-ext/commit/82b2c9d8d376a543a52fd6bd0f984732242e41fc), [`9298de4`](https://github.com/thomasfosterau/effect-ext/commit/9298de4afa4a67bd1df7a31118a71f6cf69c785b), [`462aaff`](https://github.com/thomasfosterau/effect-ext/commit/462aafff37447bbed1b267f72c6a31175ba47969), [`4092266`](https://github.com/thomasfosterau/effect-ext/commit/4092266f70bcd05ed613f823a9d02437e8ee3ae5)]:
  - @thomasfosterau/effect-ext@0.5.0
  - @thomasfosterau/effect-platform-worker-shared@0.2.0

## 0.1.0

### Minor Changes

- [#214](https://github.com/thomasfosterau/effect-ext/pull/214) [`da28834`](https://github.com/thomasfosterau/effect-ext/commit/da288348abeaca4dd71d83509e9b4e3b58a282ac) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Bluetooth`: Web Bluetooth's picker (`request`), `devices`, `availability`, and a scoped GATT connection (`connect`) whose services and characteristics `read`, `write` and stream `notifications`, failing `Disconnected` when the link drops. `Browser.layer` includes it, and `BrowserTesting` adds `TestBluetooth`, an in-memory GATT tree with a `Control` that answers the picker, drops links and pushes notifications.

- [#172](https://github.com/thomasfosterau/effect-ext/pull/172) [`c36ba2b`](https://github.com/thomasfosterau/effect-ext/commit/c36ba2b2eb3ff3163513af7fdb1a70f7246ab048) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds the browser services that were effect-ext's `Browser`, one subpath each: `Locks`, `Navigator`, `PageVisibility`, `MediaQuery`, `WakeLock`, `Broadcast`, `IdleDetection`, `Battery`, `Fullscreen`, `ScreenOrientation`, `Notifications` and `PermissionStatus`, with `Browser.layer` providing them all. `BrowserTesting` holds the in-memory doubles for them and for `@effect/platform-browser`'s services. `@effect/platform-browser` is now a peer.

- [#193](https://github.com/thomasfosterau/effect-ext/pull/193) [`a69b6e8`](https://github.com/thomasfosterau/effect-ext/commit/a69b6e8f38252134fbf2759f402bddf9ea385538) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `CookieStore` to effect-platform-worker-shared: cookies in a window and a service worker over the Cookie Store API, falling back to `document.cookie` (through `effect/http/Cookies`) where a window lacks it, with `get`, `getAll`, `set` (`expires` as a `DateTime`), `remove`, a `changes` stream, and `cookie(name, schema)` for one cookie read, written and watched through a schema. effect-platform-browser's `BrowserTesting` gains `TestCookieStore`, an in-memory jar behind either API.

- [#187](https://github.com/thomasfosterau/effect-ext/pull/187) [`199544e`](https://github.com/thomasfosterau/effect-ext/commit/199544e9b0f6f8c0b0288a52c3d280cba8ec037a) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `Credentials`: passkeys (WebAuthn) in the JSON shapes a server sends and expects back, with schemas for the creation and request options and both responses, `register`, `authenticate` (conditional mediation included), `capabilities` and the credential signals. `TestCredentials` is an in-memory authenticator. `Credentials` is in `Browser.layer`.

- [#173](https://github.com/thomasfosterau/effect-ext/pull/173) [`a729e08`](https://github.com/thomasfosterau/effect-ext/commit/a729e0873f6d2ef51b84e0a451f3e9f2e251718f) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `DomObservers`: `IntersectionObserver`, `ResizeObserver` and `MutationObserver` as streams (`intersection`, `resize`, `mutation`), each owning one observer for the stream's lifetime, plus `awaitVisible` and `whileVisible`. `Browser.layer` provides it, and `BrowserTesting`'s `TestDomObservers` doubles it.

- [#188](https://github.com/thomasfosterau/effect-ext/pull/188) [`36a0426`](https://github.com/thomasfosterau/effect-ext/commit/36a04261a50ddffc5a3644253608d0646f279e1b) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `EventSource` to effect-platform-worker-shared: server-sent events in a window and in dedicated and shared workers, as a stream of `effect/encoding/Sse` events through the browser's own reconnects, with `events(url, schema)` to decode JSON payloads. `EventSourceClient` is a context reference that defaults to the ambient `EventSource`. effect-platform-browser's `BrowserTesting` gains `TestEventSource`, an in-memory server.

- [#178](https://github.com/thomasfosterau/effect-ext/pull/178) [`3819ce1`](https://github.com/thomasfosterau/effect-ext/commit/3819ce16c7aac48abee4dab6a5fa7aa6d5f3e589) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `BrowserFileSystem`, Effect's `FileSystem` over the origin-private file system in a window or any worker, and `MemoryFileSystemHandle`, an in-memory directory handle for tests. Add `FilePicker` to the browser package (the File System Access open, save and directory pickers, with `fileSystem` to work in a picked directory through `FileSystem`) and its `TestFilePicker` double.

- [#213](https://github.com/thomasfosterau/effect-ext/pull/213) [`7d93aac`](https://github.com/thomasfosterau/effect-ext/commit/7d93aac4d55404268eb9220ce51aa25f137ad460) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `Hid` to `effect-platform-worker-shared`: WebHID from a window or a dedicated worker. `request`, `devices` and `connections` reach the granted devices; `open` holds a device for a scope and returns a `Handle` that streams its input reports and sends output and feature reports. `BrowserTesting` gains `TestHid`, in-memory devices to drive it.

- [#205](https://github.com/thomasfosterau/effect-ext/pull/205) [`bc03884`](https://github.com/thomasfosterau/effect-ext/commit/bc03884599326079978301f98d922b4031156280) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `AppBadge` to effect-platform-worker-shared: the Badging API (`set(count?)`, `clear`) from a window or a service worker, as a context reference over the ambient `navigator`.
  
  Add `InstalledApp` to effect-platform-browser: the deferred install prompt (`installPrompt`, `installable`, `prompt`), `installed`, the launch queue's `launches` (with file handles), `relatedApps`, and `displayMode` / `displayModeChanges` over `MediaQuery`. `Browser.layer` includes it. `BrowserTesting` adds `TestInstalledApp` and `TestAppBadge`.

- [#182](https://github.com/thomasfosterau/effect-ext/pull/182) [`fc10d3c`](https://github.com/thomasfosterau/effect-ext/commit/fc10d3ccc61c0371b7c21064393cd7b85677390e) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `MediaDevices`: camera, microphone and screen capture as scoped streams whose tracks stop when the scope closes; the device list and its changes; `trackEnded` and `attach`; and `record`, which turns a stream into the `MediaRecorder`'s `Blob` chunks. `Browser.layer` provides it, and `BrowserTesting`'s `TestMediaDevices` doubles devices, captures and the recorder.

- [#176](https://github.com/thomasfosterau/effect-ext/pull/176) [`7262d5a`](https://github.com/thomasfosterau/effect-ext/commit/7262d5a2dd3973762f3c220adc713fb4159a2609) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Navigation`: the current URL and its changes, `navigate`, `back` and `forward`, history state typed by a `Schema`, and `intercept`, which runs an Effect for each navigation a router takes over. It works over the Navigation API, falling back to `history` and `popstate` where the browser lacks it. `Browser.layer` provides it, and `BrowserTesting`'s `TestNavigation` doubles both modes.

- [#175](https://github.com/thomasfosterau/effect-ext/pull/175) [`147be83`](https://github.com/thomasfosterau/effect-ext/commit/147be83ee06f5ad000bcf418cfafa0871ab3d1da) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `Performance` to effect-platform-worker-shared: high-resolution time, user timing (`mark`, `measure`, `timed`) and the performance timeline as a stream (`observe`), the same in a window and every worker, as a context reference over the ambient `performance`. Add `WebVitals` to effect-platform-browser: LCP, CLS, INP, FCP and TTFB as streams over that timeline, each a pure fold that runs over fixture entries, plus `BrowserTesting`'s `TestPerformance`, a timeline on a manual clock.

- [#170](https://github.com/thomasfosterau/effect-ext/pull/170) [`985319c`](https://github.com/thomasfosterau/effect-ext/commit/985319ce5d7c1611105b4cf3424549b69af0a1de) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - New package: browser main-thread APIs beyond `@effect/platform-browser`. `ServiceWorkerContainer` is the page's side of a service worker (register, `ready`, updates, the waiting worker, the controller and its changes, and the controller as a schema-typed `WorkerMessaging` endpoint). `PushManager` is Web Push subscriptions (`subscribe`, `getSubscription`, `unsubscribe`, `permissionState`, and `toJson` checked against the `SubscriptionJson` schema).

- [#197](https://github.com/thomasfosterau/effect-ext/pull/197) [`41de55f`](https://github.com/thomasfosterau/effect-ext/commit/41de55fb03e247a2bafd2e53d847d58ce8d84259) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Peer on `effect` `^4.1.0` (and `@effect/platform-browser` `^4.1.0` for the browser package). They use `FileSystem.DirectoryEntry`, `FileSystem.lstat` and `Semaphore.takeScoped`, which first shipped in Effect 4.1.0, so the old `^4.0.0` range was never met.

- [#199](https://github.com/thomasfosterau/effect-ext/pull/199) [`32689b6`](https://github.com/thomasfosterau/effect-ext/commit/32689b608ab4a6425ada98d6e53c4a98a1ad6cd8) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `TaskScheduler` to effect-platform-worker-shared: an `effect/Scheduler` over `scheduler.postTask` (falling back to a `MessageChannel`), with `layer`, `withPriority` and `yieldToMain`. Add `Frames` to effect-platform-browser (animation frames and idle callbacks), part of `Browser.layer`, with the `TestFrames` double.

- [#211](https://github.com/thomasfosterau/effect-ext/pull/211) [`6516e9a`](https://github.com/thomasfosterau/effect-ext/commit/6516e9a3532092b296755cf33ff82cb86e823cf2) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `Serial` to `effect-platform-worker-shared`: Web Serial from a window or a dedicated worker. `request`, `ports` and `connections` reach the granted ports; `open` holds a port for a scope and returns a `Connection` that streams reads, writes bytes and sets the control lines, and closes the port when the scope closes. `BrowserTesting` gains `TestSerial`, in-memory ports to drive it.

- [#184](https://github.com/thomasfosterau/effect-ext/pull/184) [`087c39b`](https://github.com/thomasfosterau/effect-ext/commit/087c39be754be3a5a181a5993740a5c7ed6e6b7c) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `SpeechSynthesis` (the browser's text to speech: `speak`, word and sentence `boundaries`, `voices`) and `SpeechRecognition` (speech to text from the microphone: `listen`, `once`), with `TestSpeechSynthesis` and `TestSpeechRecognition` doubles. Both are in `Browser.layer`.

- [#212](https://github.com/thomasfosterau/effect-ext/pull/212) [`2b05221`](https://github.com/thomasfosterau/effect-ext/commit/2b05221d425df5597537142f436b59413589a3f9) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Adds `Usb` to `effect-platform-worker-shared`: WebUSB from a window or a dedicated worker. `request`, `devices` and `connections` reach the granted devices; `open` holds a device for a scope with a configuration selected and an interface claimed, and returns a `Handle` for bulk, interrupt and control transfers (with `inbound` streaming an endpoint's reads). `BrowserTesting` gains `TestUsb`, in-memory devices to drive it.

### Patch Changes

- Updated dependencies [[`a69b6e8`](https://github.com/thomasfosterau/effect-ext/commit/a69b6e8f38252134fbf2759f402bddf9ea385538), [`36a0426`](https://github.com/thomasfosterau/effect-ext/commit/36a04261a50ddffc5a3644253608d0646f279e1b), [`3819ce1`](https://github.com/thomasfosterau/effect-ext/commit/3819ce16c7aac48abee4dab6a5fa7aa6d5f3e589), [`7d93aac`](https://github.com/thomasfosterau/effect-ext/commit/7d93aac4d55404268eb9220ce51aa25f137ad460), [`bc03884`](https://github.com/thomasfosterau/effect-ext/commit/bc03884599326079978301f98d922b4031156280), [`147be83`](https://github.com/thomasfosterau/effect-ext/commit/147be83ee06f5ad000bcf418cfafa0871ab3d1da), [`41de55f`](https://github.com/thomasfosterau/effect-ext/commit/41de55fb03e247a2bafd2e53d847d58ce8d84259), [`32689b6`](https://github.com/thomasfosterau/effect-ext/commit/32689b608ab4a6425ada98d6e53c4a98a1ad6cd8), [`6516e9a`](https://github.com/thomasfosterau/effect-ext/commit/6516e9a3532092b296755cf33ff82cb86e823cf2), [`2b05221`](https://github.com/thomasfosterau/effect-ext/commit/2b05221d425df5597537142f436b59413589a3f9), [`36f1784`](https://github.com/thomasfosterau/effect-ext/commit/36f1784a83a61c7a122fc670b627461c89335b2f)]:
  - @thomasfosterau/effect-platform-worker-shared@0.1.0
