/**
 * What only a `<canvas>` element can do: hand itself to a worker, and keep
 * its pixels matched to the screen's. For drawing contexts, bitmaps and
 * blobs, on an element or in a worker, see `Canvas` in
 * `@thomasfosterau/effect-platform-worker-shared`.
 *
 * @since 0.15.0
 */
import { CanvasError } from "@thomasfosterau/effect-platform-worker-shared/Canvas";
import type * as WorkerMessaging from "@thomasfosterau/effect-platform-worker-shared/WorkerMessaging";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as DomObservers from "./DomObservers.ts";
import { reasonOf } from "./internal/dom.ts";
import * as MediaQuery from "./MediaQuery.ts";

/**
 * The slice of an `HTMLCanvasElement` that {@link transferToWorker} calls.
 *
 * @since 0.15.0
 * @category models
 */
export type TransferableElementLike = Pick<HTMLCanvasElement, "transferControlToOffscreen">;

/**
 * The slice of an `HTMLCanvasElement` that {@link fitToDevicePixels} reads
 * and sizes. The pixel ratio is that of the window it is in.
 *
 * @since 0.15.0
 * @category models
 */
export interface SizedElementLike extends DomObservers.NodeLike {
  width: number;
  height: number;
  readonly ownerDocument: {
    readonly defaultView: { readonly devicePixelRatio: number } | null;
  };
}

/**
 * How {@link transferToWorker} posts the canvas: `message` wraps it, for a
 * worker that takes other messages too. By default the canvas is the message.
 *
 * @since 0.15.0
 * @category models
 */
export interface TransferOptions<Message> {
  readonly message: (canvas: OffscreenCanvas) => Message;
}

const transferError = (cause: unknown): CanvasError => {
  const reason = reasonOf(
    cause,
    { InvalidStateError: "InvalidState", TypeError: "Unsupported" } as const,
    "Failed",
  );
  return new CanvasError({
    operation: "transferToWorker",
    reason,
    cause,
    message: `transferToWorker: ${reason}`,
  });
};

/**
 * Hands the drawing of an element to a worker, for good: the element shows
 * what the worker draws on the `OffscreenCanvas` it receives. A canvas can be
 * handed over once, and only before it has a context; after that this fails
 * `InvalidState`. The page can no longer set its `width` and `height`, so
 * send the worker its size.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { CanvasElement } from "@thomasfosterau/effect-platform-browser"
 *
 * // In the worker: `onmessage = ({ data }) => data.canvas.getContext("2d")`.
 * const start = (element: HTMLCanvasElement, worker: Worker) =>
 *   CanvasElement.transferToWorker(element, worker, { message: (canvas) => ({ canvas }) })
 * if ("document" in globalThis) {
 *   const worker = new Worker(new URL("./render.js", import.meta.url))
 *   Effect.runPromise(start(document.createElement("canvas"), worker))
 * }
 * ```
 *
 * @since 0.15.0
 * @category transfer
 */
export const transferToWorker = <Message = OffscreenCanvas>(
  element: TransferableElementLike,
  port: WorkerMessaging.PostTargetLike,
  options?: TransferOptions<Message>,
): Effect.Effect<void, CanvasError> =>
  Effect.try({
    try: () => {
      const canvas = element.transferControlToOffscreen();
      port.postMessage((options?.message ?? identity)(canvas), [canvas]);
    },
    catch: transferError,
  });

/**
 * A canvas's size in device pixels, and how many of them make a CSS pixel.
 *
 * @since 0.15.0
 * @category models
 */
export interface DevicePixels {
  readonly width: number;
  readonly height: number;
  readonly ratio: number;
}

const ratioOf = (element: SizedElementLike): number =>
  element.ownerDocument.defaultView?.devicePixelRatio ?? 1;

/** Waits until the pixel ratio is no longer `ratio`: the window was zoomed, or moved to another screen. */
const awaitRatioChange = (ratio: number): Effect.Effect<void, never, MediaQuery.MediaQuery> =>
  MediaQuery.changes(`(resolution: ${ratio}dppx)`).pipe(
    Stream.dropWhile((matches) => !matches),
    Stream.filter((matches) => !matches),
    Stream.runHead,
    Effect.flatMap((change) => (Option.isSome(change) ? Effect.void : Effect.never)),
  );

/** The element's pixel ratio: now, then each time it changes. */
const ratios = (element: SizedElementLike): Stream.Stream<number, never, MediaQuery.MediaQuery> => {
  const read = Effect.sync(() => ratioOf(element));
  return Stream.concat(
    Stream.fromEffect(read),
    Stream.forever(Stream.fromEffect(Effect.andThen(Effect.flatMap(read, awaitRatioChange), read))),
  );
};

/** An element's size as an observer reported it, and the ratio at that moment. */
interface Measured {
  readonly entry: DomObservers.Resize;
  readonly ratio: number;
}

/**
 * The size in device pixels at `ratio`. The browser's own figure is exact,
 * where it gives one; rounding the CSS size can be a pixel out. It is stale
 * once the ratio has changed, until the observer reports again.
 */
const toDevicePixels = ({ entry, ratio: measuredAt }: Measured, ratio: number): DevicePixels =>
  Array.head(entry.devicePixelContentBoxSize).pipe(
    Option.filter(() => measuredAt === ratio),
    Option.match({
      onNone: () => ({
        width: Math.round(entry.contentRect.width * ratio),
        height: Math.round(entry.contentRect.height * ratio),
        ratio,
      }),
      onSome: ({ inlineSize, blockSize }) => ({ width: inlineSize, height: blockSize, ratio }),
    }),
  );

const isSame = (self: DevicePixels, that: DevicePixels): boolean =>
  self.width === that.width && self.height === that.height && self.ratio === that.ratio;

/** The element's sizes, by its device-pixel box where the browser observes that (not Safari). */
const sizes = (
  element: SizedElementLike,
): Stream.Stream<DomObservers.Resize, DomObservers.DomObserverError, DomObservers.DomObservers> =>
  Stream.catchIf(
    DomObservers.resize(element, { box: "device-pixel-content-box" }),
    (error) => error.reason === "InvalidOptions",
    () => DomObservers.resize(element),
  );

/**
 * Keeps the canvas's `width` and `height` at its size on screen in device
 * pixels, so that it is sharp, and gives that size: at once, then each time
 * the element is resized, the page zoomed, or the window moved to a screen
 * with another pixel ratio. Setting a canvas's size clears it, so draw again
 * after each one, scaled by `ratio` to work in CSS pixels.
 *
 * Give the element a size in CSS. Without one its size on screen follows its
 * `width` and `height`, and each change would cause the next.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as Stream from "effect/Stream"
 * import { CanvasElement, DomObservers, MediaQuery } from "@thomasfosterau/effect-platform-browser"
 * import { Canvas } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const render = (element: HTMLCanvasElement) =>
 *   Effect.gen(function* () {
 *     const context = yield* Canvas.context2d(element)
 *     yield* Stream.runForEach(CanvasElement.fitToDevicePixels(element), ({ ratio }) =>
 *       Effect.sync(() => {
 *         context.setTransform(ratio, 0, 0, ratio, 0, 0)
 *         context.fillRect(10, 10, 100, 100)
 *       }),
 *     )
 *   })
 * if ("document" in globalThis) {
 *   Effect.runFork(
 *     Effect.provide(
 *       render(document.createElement("canvas")),
 *       Layer.merge(DomObservers.layer, MediaQuery.layer),
 *     ),
 *   )
 * }
 * ```
 *
 * @since 0.15.0
 * @category sizing
 */
export const fitToDevicePixels = (
  element: SizedElementLike,
): Stream.Stream<
  DevicePixels,
  DomObservers.DomObserverError,
  DomObservers.DomObservers | MediaQuery.MediaQuery
> =>
  Stream.zipLatestWith(
    Stream.map(sizes(element), (entry): Measured => ({ entry, ratio: ratioOf(element) })),
    ratios(element),
    (measured, ratio) => toDevicePixels(measured, ratio),
  ).pipe(
    Stream.changesWith(isSame),
    Stream.tap(({ width, height }) =>
      Effect.sync(() => {
        if (element.width !== width) element.width = width;
        if (element.height !== height) element.height = height;
      }),
    ),
  );
