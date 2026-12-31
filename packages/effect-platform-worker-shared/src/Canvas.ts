/**
 * Canvases, as an element or an `OffscreenCanvas` in any worker: drawing
 * contexts that say why there is none, context loss, and `ImageBitmap`s and
 * blobs out of them. An `ImageBitmap` holds GPU memory until it is closed, so
 * here one belongs to a scope.
 *
 * To draw a scene, hand the context to `Canvas.paint` from `effect/ui/html`.
 * For WebGPU, see `GpuCanvas`; to size an element or send it to a worker, see
 * `CanvasElement` in `@thomasfosterau/effect-platform-browser`.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import type * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ambient, type EventTargetLike, reasonOf, tryPlatform } from "./PlatformAdapter.ts";

/**
 * The slice of a canvas this module calls: an `HTMLCanvasElement` and an
 * `OffscreenCanvas` both satisfy it, as does `CanvasTesting`'s double. An
 * element has `toBlob`, an `OffscreenCanvas` has `convertToBlob`.
 *
 * @since 0.15.0
 * @category models
 */
export interface CanvasLike extends EventTargetLike {
  readonly width: number;
  readonly height: number;
  getContext(contextId: "2d", settings?: CanvasRenderingContext2DSettings): Context2D | null;
  getContext(
    contextId: "webgl2",
    attributes?: WebGLContextAttributes,
  ): WebGL2RenderingContext | null;
  toBlob?(callback: BlobCallback, type?: string, quality?: number): void;
  convertToBlob?(options?: ImageEncodeOptions): Promise<Blob>;
}

/**
 * The slice of an `OffscreenCanvas` that {@link transferToBitmap} calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface TransferableCanvasLike {
  transferToImageBitmap(): ImageBitmap;
}

/**
 * A 2D context, of an element or of an `OffscreenCanvas`.
 *
 * @since 0.15.0
 * @category models
 */
export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * A rectangle in canvas or image pixels.
 *
 * @since 0.15.0
 * @category models
 */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Why a canvas call failed.
 *
 * - `Unsupported` — the browser has no such context or call, or WebGL is off.
 * - `ContextTaken` — the canvas already has a context of another type. It
 *   keeps the first one for life, so use another canvas.
 * - `ContextLost` — the context is lost. {@link retryOnLost} waits for it.
 * - `InvalidState` — the canvas was sent to a worker, or the image is not
 *   loaded or does not decode.
 * - `Security` — the canvas or the image has pixels from another origin.
 * - `Encoding` — the canvas has no pixels, or did not encode.
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type CanvasErrorReason =
  | "Unsupported"
  | "ContextTaken"
  | "ContextLost"
  | "InvalidState"
  | "Security"
  | "Encoding"
  | "Failed";

/**
 * A canvas call that failed; `operation` names it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Canvas } from "@thomasfosterau/effect-platform-worker-shared"
 * import * as CanvasTesting from "@thomasfosterau/effect-platform-worker-shared/CanvasTesting"
 *
 * const { canvas } = CanvasTesting.make({ width: 300, height: 150 })
 * const program = Effect.andThen(Canvas.context2d(canvas), Canvas.webgl2(canvas))
 * Effect.runPromise(Effect.flip(program)).then((error) => console.log(error.message))
 * // "webgl2: ContextTaken"
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class CanvasError extends Schema.TaggedError<
  CanvasError,
  { readonly brand: unique symbol }
>()("CanvasError", {
  operation: Schema.String,
  reason: Schema.Literals([
    "Unsupported",
    "ContextTaken",
    "ContextLost",
    "InvalidState",
    "Security",
    "Encoding",
    "Failed",
  ]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const REJECTIONS = {
  InvalidStateError: "InvalidState",
  SecurityError: "Security",
  EncodingError: "Encoding",
} as const satisfies Record<string, CanvasErrorReason>;

/** `convertToBlob` refuses a canvas with no pixels with an `IndexSizeError`. */
const ENCODE_REJECTIONS = { ...REJECTIONS, IndexSizeError: "Encoding" } as const;

const failure =
  (operation: string) =>
  (reason: CanvasErrorReason, cause?: unknown): CanvasError =>
    new CanvasError({ operation, reason, cause, message: `${operation}: ${reason}` });

const attempt = <A>(operation: string, run: () => A): Effect.Effect<A, CanvasError> =>
  Effect.try({
    try: run,
    catch: (cause) => failure(operation)(reasonOf(cause, REJECTIONS, "Failed"), cause),
  });

/** Whether a canvas of its own gets no `contextId` context either: the browser has none to give. */
const isMissing = (contextId: "2d" | "webgl2"): boolean =>
  Option.exists(
    ambient((global) => new global.OffscreenCanvas(1, 1)),
    (canvas) => canvas.getContext(contextId) === null,
  );

const isLost = (context: Context2D | WebGL2RenderingContext): boolean =>
  Predicate.hasProperty(context, "isContextLost") && context.isContextLost();

const contextOf = <A extends Context2D | WebGL2RenderingContext>(
  contextId: "2d" | "webgl2",
  read: () => A | null,
): Effect.Effect<A, CanvasError> => {
  const fail = failure(contextId);
  return attempt(contextId, read).pipe(
    Effect.filterOrFail(Predicate.isNotNull, () =>
      fail(isMissing(contextId) ? "Unsupported" : "ContextTaken"),
    ),
    Effect.filterOrFail(
      (context) => !isLost(context),
      () => fail("ContextLost"),
    ),
  );
};

/**
 * The canvas's 2D context. `settings` count the first time only: after that
 * the canvas gives the context it has. Fails `ContextTaken` on a canvas with
 * a context of another type.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Canvas } from "@thomasfosterau/effect-platform-worker-shared"
 * import * as CanvasTesting from "@thomasfosterau/effect-platform-worker-shared/CanvasTesting"
 *
 * const { canvas, calls } = CanvasTesting.make({ width: 300, height: 150 })
 * const program = Effect.gen(function* () {
 *   const context = yield* Canvas.context2d(canvas, { alpha: false })
 *   context.fillRect(0, 0, 10, 10)
 * })
 * Effect.runPromise(program).then(() => console.log(calls)) // [{ name: "fillRect", args: [0, 0, 10, 10] }]
 * ```
 *
 * @since 0.15.0
 * @category contexts
 */
export const context2d = (
  canvas: CanvasLike,
  settings?: CanvasRenderingContext2DSettings,
): Effect.Effect<Context2D, CanvasError> =>
  contextOf("2d", () => canvas.getContext("2d", settings));

/**
 * The canvas's WebGL 2 context. Fails `ContextLost` while it is lost, so
 * that {@link retryOnLost} waits rather than draws into nothing.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Canvas } from "@thomasfosterau/effect-platform-worker-shared"
 * import * as CanvasTesting from "@thomasfosterau/effect-platform-worker-shared/CanvasTesting"
 *
 * const { canvas, calls } = CanvasTesting.make({ width: 300, height: 150 })
 * const program = Effect.gen(function* () {
 *   const gl = yield* Canvas.webgl2(canvas, { antialias: false })
 *   gl.clearColor(0, 0, 0, 1)
 * })
 * Effect.runPromise(program).then(() => console.log(calls)) // [{ name: "clearColor", args: [0, 0, 0, 1] }]
 * ```
 *
 * @since 0.15.0
 * @category contexts
 */
export const webgl2 = (
  canvas: CanvasLike,
  attributes?: WebGLContextAttributes,
): Effect.Effect<WebGL2RenderingContext, CanvasError> =>
  contextOf("webgl2", () => canvas.getContext("webgl2", attributes));

/** The loss events: a 2D context's, then WebGL's, each what it means. */
const LOSS_EVENTS = {
  contextlost: "lost",
  webglcontextlost: "lost",
  contextrestored: "restored",
  webglcontextrestored: "restored",
} as const;

const LOSS_TYPES = [
  "contextlost",
  "webglcontextlost",
  "contextrestored",
  "webglcontextrestored",
] as const;

/**
 * Listens for loss, and gives what stops it. WebGL restores a context only
 * if the loss was cancelled; a 2D context, only if it was not.
 */
const listenLoss = (
  canvas: CanvasLike,
  onLoss: (type: "lost" | "restored") => void,
): Effect.Effect<Effect.Effect<void>> =>
  Effect.sync(() => {
    const listeners = Array.map(LOSS_TYPES, (type) => {
      const listener = (event: Event): void => {
        if (type === "webglcontextlost") event.preventDefault();
        onLoss(LOSS_EVENTS[type]);
      };
      canvas.addEventListener(type, listener);
      return { type, listener };
    });
    return Effect.sync(() =>
      Array.forEach(listeners, ({ type, listener }) => canvas.removeEventListener(type, listener)),
    );
  });

/**
 * Each time the canvas's context is lost, and restored. While this runs it
 * asks for a lost WebGL context to be restored, which the browser does not do
 * unasked. A restored context is blank and has none of its resources or state.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { Canvas } from "@thomasfosterau/effect-platform-worker-shared"
 * import * as CanvasTesting from "@thomasfosterau/effect-platform-worker-shared/CanvasTesting"
 *
 * const { canvas, lose, restore } = CanvasTesting.make({ width: 300, height: 150 })
 * const program = Effect.gen(function* () {
 *   yield* Canvas.webgl2(canvas)
 *   const events = yield* Effect.forkChild(
 *     Stream.runCollect(Stream.take(Canvas.contextLoss(canvas), 2)),
 *     { startImmediately: true },
 *   )
 *   yield* Effect.yieldNow
 *   lose()
 *   restore()
 *   return yield* Fiber.join(events)
 * })
 * Effect.runPromise(program).then(console.log) // ["lost", "restored"]
 * ```
 *
 * @since 0.15.0
 * @category context loss
 */
export const contextLoss = (canvas: CanvasLike): Stream.Stream<"lost" | "restored"> =>
  Stream.callback<"lost" | "restored">((queue) =>
    Effect.acquireRelease(
      listenLoss(canvas, (type) => {
        Queue.offerUnsafe(queue, type);
      }),
      (stop) => stop,
    ),
  );

/** One run of an effect that loss ends: `lost` fails then, and `restored` completes after. */
interface Run {
  readonly lost: Deferred.Deferred<never, CanvasError>;
  readonly restored: Deferred.Deferred<void>;
}

const makeRun: Effect.Effect<Run> = Effect.all(
  { lost: Deferred.make<never, CanvasError>(), restored: Deferred.make<void>() },
  { concurrency: 1 },
);

const settleRun = (run: Run, type: "lost" | "restored"): void => {
  if (type === "lost")
    Deferred.doneUnsafe(run.lost, Effect.fail(failure("context")("ContextLost")));
  else Deferred.doneUnsafe(run.restored, Effect.void);
};

/**
 * Runs `self` until it ends or the canvas's context is lost, whichever comes
 * first: a loss interrupts it and fails `ContextLost`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Canvas } from "@thomasfosterau/effect-platform-worker-shared"
 * import * as CanvasTesting from "@thomasfosterau/effect-platform-worker-shared/CanvasTesting"
 *
 * const { canvas, lose } = CanvasTesting.make({ width: 300, height: 150 })
 * const drawForEver = Effect.andThen(Canvas.webgl2(canvas), Effect.andThen(Effect.sync(lose), Effect.never))
 * Effect.runPromise(Effect.flip(drawForEver.pipe(Canvas.untilLost(canvas)))).then((error) =>
 *   console.log(error.reason), // "ContextLost"
 * )
 * ```
 *
 * @since 0.15.0
 * @category context loss
 */
export const untilLost =
  (canvas: CanvasLike) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E | CanvasError, R> =>
    Effect.flatMap(makeRun, (run) =>
      Effect.acquireUseRelease(
        listenLoss(canvas, (type) => settleRun(run, type)),
        () => Effect.raceFirst(Deferred.await(run.lost), self),
        (stop) => stop,
      ),
    );

const isContextLost = Predicate.compose(
  Schema.is(CanvasError),
  (error: CanvasError): error is CanvasError => error.reason === "ContextLost",
);

/**
 * Runs `self`, and when the context is lost waits for the browser to restore
 * it and runs `self` from the start, on the `schedule` (by default straight
 * away, up to three times). Get the context and make every texture, buffer
 * and program inside `self`: a restored context has none of them. The browser
 * decides when to restore, and may never do so: add `Effect.timeout` if that
 * matters.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Canvas } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const render = (canvas: OffscreenCanvas) =>
 *   Effect.gen(function* () {
 *     const gl = yield* Canvas.webgl2(canvas)
 *     gl.clear(gl.COLOR_BUFFER_BIT)
 *     return yield* Effect.never // draw each frame here
 *   }).pipe(Canvas.retryOnLost(canvas))
 * console.log(typeof render) // "function"
 * ```
 *
 * @since 0.15.0
 * @category context loss
 */
export const retryOnLost =
  (canvas: CanvasLike, options: { readonly schedule?: Schedule.Schedule<unknown> } = {}) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E | CanvasError, R> =>
    Effect.suspend(() => {
      const state = { run: Option.none<Run>() };
      // The last run ended because the context was lost. Its `restored` was
      // listened for since before it began, so it cannot be missed.
      const restored = Effect.suspend(() =>
        Option.match(state.run, {
          onNone: () => Effect.void,
          onSome: (run) => Deferred.await(run.restored),
        }),
      );
      const attemptSelf = Effect.flatMap(Effect.andThen(restored, makeRun), (run) => {
        state.run = Option.some(run);
        return Effect.raceFirst(Deferred.await(run.lost), self);
      });
      const { schedule } = options;
      return Effect.acquireUseRelease(
        listenLoss(canvas, (type) => {
          Option.map(state.run, (run) => settleRun(run, type));
        }),
        () =>
          schedule === undefined
            ? Effect.retry(attemptSelf, { while: isContextLost, times: 3 })
            : Effect.retry(attemptSelf, { while: isContextLost, schedule }),
        (stop) => stop,
      );
    });

/**
 * The function {@link bitmap} makes bitmaps with. Defaults to the ambient
 * `createImageBitmap`, read on first use, else `Option.none()`;
 * `CanvasTesting` provides one that records.
 *
 * @since 0.15.0
 * @category context
 */
export const CreateImageBitmap: Context.Reference<Option.Option<typeof createImageBitmap>> =
  /*#__PURE__*/ Context.Reference(
    "@thomasfosterau/effect-platform-worker-shared/Canvas/CreateImageBitmap",
    {
      defaultValue: () =>
        Option.map(
          ambient((global) => global.createImageBitmap),
          (create) => create.bind(globalThis),
        ),
    },
  );

/**
 * What {@link bitmap} takes: the platform's options, and `crop`, the part of
 * the source to keep.
 *
 * @since 0.15.0
 * @category models
 */
export interface BitmapOptions extends ImageBitmapOptions {
  readonly crop?: Rect;
}

const scopedBitmap = <E, R>(
  make: Effect.Effect<ImageBitmap, E, R>,
): Effect.Effect<ImageBitmap, E, R | Scope.Scope> =>
  Effect.acquireRelease(make, (image) => Effect.sync(() => image.close()));

/**
 * Decodes an image (a blob, an element, a canvas, `ImageData`) into an
 * `ImageBitmap`, closed with the scope. Once transferred elsewhere, closing
 * it here does nothing.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Canvas } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const drawIcon = (context: Canvas.Context2D, png: Blob) =>
 *   Effect.scoped(
 *     Effect.map(Canvas.bitmap(png, { resizeWidth: 32 }), (icon) => context.drawImage(icon, 0, 0)),
 *   )
 * console.log(typeof drawIcon) // "function"
 * ```
 *
 * @since 0.15.0
 * @category images
 */
export const bitmap = (
  source: ImageBitmapSource,
  { crop, ...options }: BitmapOptions = {},
): Effect.Effect<ImageBitmap, CanvasError, Scope.Scope> =>
  CreateImageBitmap.use(
    Option.match({
      onNone: () => Effect.fail(failure("createImageBitmap")("Unsupported")),
      onSome: (create) =>
        scopedBitmap(
          tryPlatform(
            () =>
              crop === undefined
                ? create(source, options)
                : create(source, crop.x, crop.y, crop.width, crop.height, options),
            REJECTIONS,
            "Failed",
            failure("createImageBitmap"),
          ),
        ),
    }),
  );

/**
 * Takes the canvas's pixels as an `ImageBitmap`, closed with the scope, and
 * leaves the canvas blank. No copy is made, so it is the cheap way to hand a
 * worker's frame to a page.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Canvas } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const sendFrame = (canvas: OffscreenCanvas, port: MessagePort) =>
 *   Effect.scoped(
 *     Effect.map(Canvas.transferToBitmap(canvas), (frame) => port.postMessage(frame, [frame])),
 *   )
 * console.log(typeof sendFrame) // "function"
 * ```
 *
 * @since 0.15.0
 * @category images
 */
export const transferToBitmap = (
  canvas: TransferableCanvasLike,
): Effect.Effect<ImageBitmap, CanvasError, Scope.Scope> =>
  scopedBitmap(attempt("transferToImageBitmap", () => canvas.transferToImageBitmap()));

/**
 * How {@link toBlob} encodes. A `type` the browser cannot encode gives a PNG:
 * read the blob's own `type`. `quality` is from 0 to 1, for JPEG and WebP.
 *
 * @since 0.15.0
 * @category models
 */
export interface EncodeOptions {
  readonly type?: string;
  readonly quality?: number;
}

/**
 * Encodes the canvas as an image, a PNG by default. Fails `Encoding` when it
 * has no pixels, and `Security` when it has another origin's.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Canvas } from "@thomasfosterau/effect-platform-worker-shared"
 * import * as CanvasTesting from "@thomasfosterau/effect-platform-worker-shared/CanvasTesting"
 *
 * const { canvas } = CanvasTesting.make({ width: 300, height: 150 })
 * Effect.runPromise(Canvas.toBlob(canvas, { type: "image/webp", quality: 0.8 })).then((blob) =>
 *   console.log(blob.type), // "image/webp"
 * )
 * ```
 *
 * @since 0.15.0
 * @category images
 */
export const toBlob = (
  canvas: CanvasLike,
  options: EncodeOptions = {},
): Effect.Effect<Blob, CanvasError> => {
  const fail = failure("toBlob");
  if ("convertToBlob" in canvas && canvas.convertToBlob !== undefined) {
    const convert = canvas.convertToBlob.bind(canvas);
    return tryPlatform(() => convert(options), ENCODE_REJECTIONS, "Failed", fail);
  }
  if (canvas.toBlob === undefined) return Effect.fail(fail("Unsupported"));
  const encode = canvas.toBlob.bind(canvas);
  return tryPlatform(
    () =>
      new Promise<Option.Option<Blob>>((resolve) => {
        encode((blob) => resolve(Option.fromNullOr(blob)), options.type, options.quality);
      }),
    ENCODE_REJECTIONS,
    "Failed",
    fail,
  ).pipe(
    Effect.flatMap(Effect.fromOption),
    Effect.catchTag("NoSuchElementError", () => Effect.fail(fail("Encoding"))),
  );
};

/**
 * Copies the canvas's pixels out, all of them or those in `rect`. It reads
 * them through the 2D context, so a WebGL canvas fails `ContextTaken`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Canvas } from "@thomasfosterau/effect-platform-worker-shared"
 * import * as CanvasTesting from "@thomasfosterau/effect-platform-worker-shared/CanvasTesting"
 *
 * const { canvas } = CanvasTesting.make({ width: 300, height: 150 })
 * Effect.runPromise(Canvas.imageData(canvas, { x: 0, y: 0, width: 2, height: 2 })).then((image) =>
 *   console.log(image.data.length), // 16
 * )
 * ```
 *
 * @since 0.15.0
 * @category images
 */
export const imageData = (canvas: CanvasLike, rect?: Rect): Effect.Effect<ImageData, CanvasError> =>
  Effect.flatMap(context2d(canvas), (context) =>
    attempt("getImageData", () =>
      context.getImageData(
        rect?.x ?? 0,
        rect?.y ?? 0,
        rect?.width ?? canvas.width,
        rect?.height ?? canvas.height,
      ),
    ),
  );
