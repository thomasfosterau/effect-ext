import { describe, expect, it } from "@effect/vitest";
import * as Canvas from "@thomasfosterau/effect-platform-worker-shared/Canvas";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { cdp } from "vite-plus/test/browser/context";
import { CanvasElement, DomObservers, MediaQuery } from "@thomasfosterau/effect-platform-browser";

/** A canvas in `parent` until the case's scope closes. */
const canvasIn = (parent: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const element = document.createElement("canvas");
      element.style.cssText = "display: block; width: 100px; height: 50px";
      parent.append(element);
      return element;
    }),
    (element) => Effect.sync(() => element.remove()),
  );

/** Fills the canvas it is sent, then says what colour it drew. */
const WORKER = `onmessage = ({ data }) => {
  const context = data.canvas.getContext("2d");
  context.fillStyle = "#00ff00";
  context.fillRect(0, 0, 1, 1);
  postMessage([...context.getImageData(0, 0, 1, 1).data]);
}`;

const worker = Effect.acquireRelease(
  Effect.sync(() => {
    const url = URL.createObjectURL(new Blob([WORKER], { type: "text/javascript" }));
    return { url, worker: new Worker(url) };
  }),
  (made) =>
    Effect.sync(() => {
      made.worker.terminate();
      URL.revokeObjectURL(made.url);
    }),
);

/** The slice of Playwright's `CDPSession` used here. */
interface DevTools {
  send(method: string, params: Readonly<Record<string, number | boolean>>): Promise<void>;
}

const emulate = (session: Partial<DevTools>, params: Readonly<Record<string, number | boolean>>) =>
  Effect.tryPromise({
    try: () =>
      session.send?.("Emulation.setDeviceMetricsOverride", params) ??
      Promise.reject(new TypeError("no DevTools here")),
    catch: String,
  });

/**
 * Emulates a screen with `ratio` device pixels to a CSS pixel. An emulated ratio reaches media queries only with the next
 * change to the viewport, so this makes one.
 */
const setRatio = (ratio: number) => {
  const screen = { height: 600, deviceScaleFactor: ratio, mobile: false };
  return Effect.andThen(
    emulate(cdp(), { ...screen, width: 800 }),
    emulate(cdp(), { ...screen, width: 801 }),
  );
};

const stopEmulating = Effect.ignore(
  Effect.suspend(() =>
    emulate(cdp(), { width: 0, height: 0, deviceScaleFactor: 0, mobile: false }),
  ),
);

describe("CanvasElement in the browser", () => {
  it.live("a transferred canvas is drawn on by the worker, and transfers once", () =>
    Effect.gen(function* () {
      const element = yield* canvasIn(document.body);
      const made = yield* worker;
      const drawn = yield* Effect.forkChild(
        Stream.runHead(Stream.fromEventListener<MessageEvent>(made.worker, "message")),
        { startImmediately: true },
      );
      const transfer = CanvasElement.transferToWorker(element, made.worker, {
        message: (canvas) => ({ canvas }),
      });
      yield* transfer;
      const message = yield* Effect.flatMap(Fiber.join(drawn), Effect.fromOption);
      expect(message.data).toStrictEqual([0, 255, 0, 255]);
      expect((yield* Effect.flip(transfer)).reason).toBe("InvalidState");
      expect((yield* Effect.flip(Canvas.context2d(element))).reason).toBe("InvalidState");
    }),
  );

  it.live("fits the canvas to the screen's pixels as it is resized", () =>
    Effect.gen(function* () {
      const element = yield* canvasIn(document.body);
      const sizes = yield* Queue.unbounded<CanvasElement.DevicePixels>();
      yield* CanvasElement.fitToDevicePixels(element).pipe(
        Stream.runForEach((size) => Queue.offer(sizes, size)),
        Effect.forkScoped,
      );
      const ratio = devicePixelRatio;
      expect(yield* Queue.take(sizes)).toStrictEqual({
        width: 100 * ratio,
        height: 50 * ratio,
        ratio,
      });
      element.style.width = "120px";
      expect((yield* Queue.take(sizes)).width).toBe(120 * ratio);
      expect([element.width, element.height]).toStrictEqual([120 * ratio, 50 * ratio]);
    }).pipe(Effect.provide(Layer.merge(DomObservers.layer, MediaQuery.layer))),
  );

  it.live("follows the pixel ratio of the screen", ({ skip }) =>
    Effect.gen(function* () {
      if (!navigator.userAgent.includes("Chrome/")) skip("only Chromium can emulate a pixel ratio");
      const element = yield* canvasIn(document.body);
      const sizes = yield* Queue.unbounded<CanvasElement.DevicePixels>();
      yield* CanvasElement.fitToDevicePixels(element).pipe(
        Stream.runForEach((size) => Queue.offer(sizes, size)),
        Effect.forkScoped,
      );
      // Emulation changes the ratio, and not how many pixels the browser says an element has.
      const nextRatio = Effect.map(Queue.take(sizes), ({ ratio }) => ratio);
      expect(yield* nextRatio).toBe(1);
      yield* setRatio(2);
      expect(yield* nextRatio).toBe(2);
      yield* setRatio(3);
      expect(yield* nextRatio).toBe(3);
    }).pipe(
      Effect.ensuring(stopEmulating),
      Effect.provide(Layer.merge(DomObservers.layer, MediaQuery.layer)),
    ),
  );
});
