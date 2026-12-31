/**
 * Unit tests for `CanvasElement` over fakes: which size is chosen as the
 * element and the pixel ratio change. Real pixels are in
 * `tests/browser/CanvasElement.browser.ts`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { CanvasElement, DomObservers, MediaQuery } from "@thomasfosterau/effect-platform-browser";
import {
  TestDomObservers,
  TestMediaQuery,
} from "@thomasfosterau/effect-platform-browser/BrowserTesting";

/** A canvas in a window whose pixel ratio a test can change. */
const element = (devicePixelRatio: number) => {
  const defaultView = { devicePixelRatio };
  const canvas = { nodeName: "CANVAS", width: 300, height: 150, ownerDocument: { defaultView } };
  return { canvas, defaultView };
};

const detached: CanvasElement.TransferableElementLike = {
  transferControlToOffscreen: () => {
    throw new DOMException("already transferred", "InvalidStateError");
  },
};

/** The sizes the canvas is given, as they come. */
const watch = (canvas: CanvasElement.SizedElementLike) =>
  Effect.gen(function* () {
    const sizes = yield* Queue.unbounded<CanvasElement.DevicePixels>();
    yield* CanvasElement.fitToDevicePixels(canvas).pipe(
      Stream.runForEach((size) => Queue.offer(sizes, size)),
      Effect.forkScoped({ startImmediately: true }),
    );

    return sizes;
  });

describe("CanvasElement.fitToDevicePixels", () => {
  it.effect("sizes the canvas as the element and the pixel ratio change", () =>
    Effect.gen(function* () {
      const observers = yield* TestDomObservers.Control;
      const media = yield* TestMediaQuery.Control;
      const { canvas, defaultView } = element(1);
      yield* observers.setSize(canvas, { width: 100, height: 51 });
      const sizes = yield* watch(canvas);
      expect(yield* Queue.take(sizes)).toStrictEqual({ width: 100, height: 51, ratio: 1 });
      expect([canvas.width, canvas.height]).toStrictEqual([100, 51]);

      yield* observers.setSize(canvas, { width: 200, height: 51 });
      expect(yield* Queue.take(sizes)).toStrictEqual({ width: 200, height: 51, ratio: 1 });

      // The observer has not reported yet: the last CSS size, at the new ratio.
      defaultView.devicePixelRatio = 1.5;
      yield* media.set("(resolution: 1.5dppx)", true);
      yield* media.set("(resolution: 1dppx)", false);
      expect(yield* Queue.take(sizes)).toStrictEqual({ width: 300, height: 77, ratio: 1.5 });

      defaultView.devicePixelRatio = 2;
      yield* media.set("(resolution: 1.5dppx)", false);
      expect(yield* Queue.take(sizes)).toStrictEqual({ width: 400, height: 102, ratio: 2 });
      expect([canvas.width, canvas.height]).toStrictEqual([400, 102]);

      yield* observers.setSize(canvas, { width: 400, height: 60 });
      expect(yield* Queue.take(sizes)).toStrictEqual({ width: 400, height: 60, ratio: 2 });
      yield* observers.setSize(canvas, { width: 0, height: 0 });
      expect(yield* Queue.take(sizes)).toStrictEqual({ width: 0, height: 0, ratio: 2 });
      defaultView.devicePixelRatio = 1;
      yield* media.set("(resolution: 2dppx)", true);
      yield* media.set("(resolution: 2dppx)", false);
      expect(yield* Queue.take(sizes)).toStrictEqual({ width: 0, height: 0, ratio: 1 });
    }).pipe(
      Effect.provide(
        Layer.merge(
          TestDomObservers.layer(),
          TestMediaQuery.layer({ "(resolution: 1dppx)": true }),
        ),
      ),
    ),
  );

  it.effect("rounds the CSS size where the browser has no device-pixel box, and no window", () => {
    const boxes: Array<string> = [];
    class ContentBoxObserver {
      readonly #deliver: (entries: ReadonlyArray<DomObservers.ResizeEntryLike>) => void;
      constructor(deliver: (entries: ReadonlyArray<DomObservers.ResizeEntryLike>) => void) {
        this.#deliver = deliver;
      }
      observe(target: DomObservers.NodeLike, options?: ResizeObserverOptions): void {
        boxes.push(options?.box ?? "default");
        if (options?.box !== undefined) throw new TypeError("not a valid enum value");
        const contentRect = { x: 0, y: 0, width: 10.4, height: 20.5 };
        this.#deliver([{ target, contentRect }]);
      }
      disconnect(): void {
        boxes.push("disconnected");
      }
    }
    const canvas = { ...element(1).canvas, ownerDocument: { defaultView: null } };
    return Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const sizes = yield* watch(canvas);
          expect(yield* Queue.take(sizes)).toStrictEqual({ width: 10, height: 21, ratio: 1 });
          yield* TestClock.adjust("1 second");
          expect(yield* Queue.size(sizes)).toBe(0);
        }),
      );
      expect(boxes).toStrictEqual(["device-pixel-content-box", "default", "disconnected"]);
    }).pipe(
      Effect.provideService(
        DomObservers.DomObservers,
        DomObservers.make({ ResizeObserver: ContentBoxObserver }),
      ),
      Effect.provideService(MediaQuery.MediaQuery, MediaQuery.make()),
    );
  });
});

describe("CanvasElement.transferToWorker", () => {
  it.effect("fails InvalidState for a canvas already sent or drawn on", () =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(
        CanvasElement.transferToWorker(detached, { postMessage: () => undefined }),
      );
      expect(failed.message).toBe("transferToWorker: InvalidState");
    }),
  );

  it.effect("posts the canvas in the message asked for, and transfers it", () =>
    Effect.gen(function* () {
      const offscreen: OffscreenCanvas = Object.create({});
      const posted: Array<ReadonlyArray<unknown>> = [];
      const port = {
        postMessage: (...args: ReadonlyArray<unknown>) => {
          posted.push(args);
        },
      };
      const canvas = { transferControlToOffscreen: () => offscreen };
      yield* CanvasElement.transferToWorker(canvas, port);
      yield* CanvasElement.transferToWorker(canvas, port, { message: (sent) => ({ sent }) });
      const seen = Array.map(posted, ([message, transfer]) => [message, transfer]);
      expect(seen[0]?.[0]).toBe(offscreen);
      expect(seen).toStrictEqual([
        [offscreen, [offscreen]],
        [{ sent: offscreen }, [offscreen]],
      ]);
    }),
  );
});
