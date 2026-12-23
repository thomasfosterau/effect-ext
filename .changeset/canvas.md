---
"@thomasfosterau/effect-platform-worker-shared": minor
"@thomasfosterau/effect-platform-browser": minor
---

Add `Canvas` to `effect-platform-worker-shared` and `CanvasElement` to `effect-platform-browser`.

- `Canvas.context2d` and `Canvas.webgl2` give a context, or a `CanvasError` that says why there is none, on an element or an `OffscreenCanvas`. `contextLoss`, `untilLost` and `retryOnLost` handle a lost context.
- `Canvas.bitmap` and `Canvas.transferToBitmap` give an `ImageBitmap` that is closed with its scope. `Canvas.toBlob` and `Canvas.imageData` read a canvas.
- `CanvasElement.transferToWorker` hands an element's drawing to a worker. `CanvasElement.fitToDevicePixels` keeps an element sharp as its size and the screen's pixel ratio change.
- `CanvasTesting` (also `TestCanvas` in `BrowserTesting`) is a double that records what is drawn.
