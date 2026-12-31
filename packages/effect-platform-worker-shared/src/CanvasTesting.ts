/**
 * A pretend canvas for tests under Node: it records what is drawn on it and
 * draws nothing. It keeps the rules callers get wrong: one type of context
 * for life, contexts that are lost and come back only when asked, and
 * bitmaps that stay open until closed.
 *
 * @since 0.15.0
 */
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { type CanvasLike, CreateImageBitmap, type TransferableCanvasLike } from "./Canvas.ts";

/**
 * One call on a context. Setting a property is a call named after it, with
 * `=`: `{ name: "fillStyle=", args: ["red"] }`.
 *
 * @since 0.15.0
 * @category models
 */
export interface CanvasCall {
  readonly name: string;
  readonly args: ReadonlyArray<unknown>;
}

/**
 * A bitmap the double made, and whether it has been closed.
 *
 * @since 0.15.0
 * @category models
 */
export interface TestBitmap {
  readonly width: number;
  readonly height: number;
  closed: boolean;
}

/**
 * A pretend canvas, its levers and what it recorded.
 *
 * - `canvas` — hand it to the code under test. `getImageData` gives blank
 *   pixels, `measureText` gives 0, and `convertToBlob` gives a blob whose
 *   text is the canvas's size.
 * - `calls` — every call on its context, in order.
 * - `bitmaps` — every bitmap made of it, or through {@link TestCanvas.layer}.
 * - `lose` / `restore` — loses the context, and restores it. As in a browser,
 *   `restore` does nothing for a WebGL context whose loss nobody cancelled.
 * - `layer` — provides `Canvas.CreateImageBitmap`, so that `Canvas.bitmap`
 *   makes bitmaps that `bitmaps` records.
 *
 * @since 0.15.0
 * @category models
 */
export interface TestCanvas {
  readonly canvas: CanvasLike & TransferableCanvasLike;
  readonly calls: Array<CanvasCall>;
  readonly bitmaps: Array<TestBitmap>;
  readonly lose: () => void;
  readonly restore: () => void;
  readonly layer: Layer.Layer<never>;
}

/** What a context's method gives. */
const resultOf = (name: string, [, , width = 0, height = 0]: ReadonlyArray<number>) => {
  if (name === "getImageData") {
    const data = new Uint8ClampedArray(width * height * 4);
    return { width, height, data, colorSpace: "srgb" };
  }
  if (name === "measureText") return { width: 0 };
  return name.endsWith("Gradient") ? { addColorStop: () => undefined } : undefined;
};

/**
 * A fresh canvas. Each test makes its own.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Canvas } from "@thomasfosterau/effect-platform-worker-shared"
 * import * as CanvasTesting from "@thomasfosterau/effect-platform-worker-shared/CanvasTesting"
 *
 * const { canvas, bitmaps } = CanvasTesting.make({ width: 640, height: 480 })
 * const program = Effect.andThen(
 *   Canvas.context2d(canvas),
 *   Effect.scoped(Canvas.transferToBitmap(canvas)),
 * )
 * Effect.runPromise(program).then(() => console.log(bitmaps)) // [{ width: 640, height: 480, closed: true }]
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (size: { readonly width: number; readonly height: number }): TestCanvas => {
  const calls: Array<CanvasCall> = [];
  const bitmaps: Array<TestBitmap> = [];
  let state: "live" | "lost" | "abandoned" = "live";

  const makeContext = () => {
    const own = new Map<PropertyKey, unknown>([
      ["isContextLost", () => state !== "live"],
      ["then", undefined],
    ]);
    const record =
      (name: string) =>
      (...args: ReadonlyArray<number>) => {
        calls.push({ name, args });
        return resultOf(name, args);
      };
    return new Proxy(
      {},
      {
        has: () => true,
        get: (_, key) => (own.has(key) || Predicate.isSymbol(key) ? own.get(key) : record(key)),
        set: (_, key, value) => {
          calls.push({ name: `${String(key)}=`, args: [value] });
          own.set(key, value);
          return true;
        },
      },
    ) as unknown as CanvasRenderingContext2D & WebGL2RenderingContext;
  };

  let taken: { readonly id: string; readonly context: ReturnType<typeof makeContext> } | null =
    null;

  const makeBitmap = (width: number, height: number): ImageBitmap => {
    const bitmap: TestBitmap = { width, height, closed: false };
    bitmaps.push(bitmap);
    // A closed bitmap has no size.
    return {
      get width() {
        return bitmap.closed ? 0 : width;
      },
      get height() {
        return bitmap.closed ? 0 : height;
      },
      close: () => void (bitmap.closed = true),
    };
  };

  const canvas = Object.assign(new EventTarget(), {
    width: size.width,
    height: size.height,
    getContext: (id: string) => {
      taken ??= { id, context: makeContext() };
      return taken.id === id ? taken.context : null;
    },
    transferToImageBitmap: () => {
      if (taken === null) throw new DOMException("the canvas has no context", "InvalidStateError");
      return makeBitmap(canvas.width, canvas.height);
    },
    convertToBlob: (options?: ImageEncodeOptions) =>
      canvas.width === 0 || canvas.height === 0
        ? Promise.reject(new DOMException("the canvas has no pixels", "IndexSizeError"))
        : Promise.resolve(
            new Blob([`${canvas.width}x${canvas.height}`], { type: options?.type ?? "image/png" }),
          ),
  });

  const createBitmap = (
    source: { readonly width?: number; readonly height?: number },
    ...crop: ReadonlyArray<unknown>
  ) => {
    const [, , width, height] = crop.length >= 4 ? crop : [0, 0, source.width, source.height];
    return Promise.resolve(makeBitmap(Number(width ?? 0), Number(height ?? 0)));
  };

  return {
    canvas,
    calls,
    bitmaps,
    lose: () => {
      if (taken === null || state !== "live") return;
      state = "lost";
      const isWebGL = taken.id === "webgl2";
      const event = new Event(isWebGL ? "webglcontextlost" : "contextlost", { cancelable: true });
      const isCancelled = !canvas.dispatchEvent(event);
      if (isCancelled !== isWebGL) state = "abandoned";
    },
    restore: () => {
      if (taken === null || state !== "lost") return;
      state = "live";
      canvas.dispatchEvent(
        new Event(taken.id === "webgl2" ? "webglcontextrestored" : "contextrestored"),
      );
    },
    layer: Layer.succeed(
      CreateImageBitmap,
      Option.some(createBitmap as unknown as typeof createImageBitmap),
    ),
  };
};
