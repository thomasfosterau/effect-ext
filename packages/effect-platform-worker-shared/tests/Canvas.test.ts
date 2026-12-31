/** `Canvas` where the browser's part is missing or refuses, and the double's own records. */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as Canvas from "@thomasfosterau/effect-platform-worker-shared/Canvas";
import * as CanvasTesting from "@thomasfosterau/effect-platform-worker-shared/CanvasTesting";
import { installGlobals } from "./globals.ts";

const ambientBitmap = CanvasTesting.make({ width: 7, height: 7 });

/** A browser with WebGL turned off, and a `createImageBitmap` that refuses to be called unbound. */
installGlobals({
  OffscreenCanvas: class {
    getContext(contextId: string) {
      return contextId === "2d" ? {} : null;
    }
  },
  createImageBitmap(this: unknown) {
    return this === globalThis
      ? Promise.resolve({ width: 1, height: 1, close: () => undefined })
      : Promise.reject(new TypeError("Illegal invocation"));
  },
});

const size = { width: 4, height: 2 };

/** A canvas whose every call is `fields`' or missing. */
const canvasWith = (fields: Partial<Canvas.CanvasLike>): Canvas.CanvasLike =>
  Object.assign(new EventTarget(), { ...size, getContext: () => null }, fields);

const refuse = (name: string) => () => {
  throw new DOMException("refused", name);
};

describe("Canvas contexts", () => {
  it.effect("tells a missing context from a taken one, and a sent canvas from both", () =>
    Effect.gen(function* () {
      const sent = canvasWith({ getContext: refuse("InvalidStateError") });
      const errors = yield* Effect.forEach(
        [
          Effect.asVoid(Canvas.webgl2(canvasWith({}))),
          Canvas.context2d(canvasWith({})),
          Canvas.context2d(sent),
        ],
        (effect) => Effect.flip(effect),
        { concurrency: 1 },
      );
      expect(Array.map(errors, (error) => error.message)).toStrictEqual([
        "webgl2: Unsupported",
        "2d: ContextTaken",
        "2d: InvalidState",
      ]);
    }),
  );
});

describe("Canvas.toBlob on an element", () => {
  it.effect("passes the type and quality on, and says why it failed", () =>
    Effect.gen(function* () {
      const seen: Array<unknown> = [];
      const element = canvasWith({
        toBlob: (callback, ...options) => {
          seen.push(options);
          callback(new Blob(["jpeg"]));
        },
      });
      yield* Canvas.toBlob(element, { type: "image/jpeg", quality: 0.5 });
      expect(seen).toStrictEqual([["image/jpeg", 0.5]]);
      const errors = yield* Effect.forEach(
        [
          canvasWith({ toBlob: (callback) => callback(null) }),
          canvasWith({ toBlob: refuse("SecurityError") }),
          canvasWith({}),
        ],
        (canvas) => Effect.flip(Canvas.toBlob(canvas)),
        { concurrency: 1 },
      );
      expect(Array.map(errors, (error) => error.reason)).toStrictEqual([
        "Encoding",
        "Security",
        "Unsupported",
      ]);
    }),
  );
});

describe("Canvas.bitmap", () => {
  it.effect("calls the ambient createImageBitmap on the global", () =>
    Effect.gen(function* () {
      expect((yield* Canvas.bitmap(new Blob([]))).width).toBe(1);
    }),
  );

  it.effect("fails Unsupported without one", () =>
    Effect.gen(function* () {
      const failed = Effect.flip(Canvas.bitmap(new Blob([])));
      expect((yield* failed).reason).toBe("Unsupported");
    }).pipe(Effect.provideService(Canvas.CreateImageBitmap, Option.none())),
  );

  it.effect("crops, and closes with the scope", () => {
    const { canvas, bitmaps, layer } = ambientBitmap;
    const source = Object.assign(Object.create({}), { width: canvas.width, height: canvas.height });
    return Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Canvas.bitmap(source);
          yield* Canvas.bitmap(source, { crop: { x: 1, y: 1, width: 3, height: 2 } });
          yield* Canvas.bitmap(new Blob([]));
          expect(Array.map(bitmaps, ({ closed }) => closed)).toStrictEqual([false, false, false]);
        }),
      );
      expect(bitmaps).toStrictEqual([
        { width: 7, height: 7, closed: true },
        { width: 3, height: 2, closed: true },
        { width: 0, height: 0, closed: true },
      ]);
    }).pipe(Effect.provide(layer));
  });
});

describe("Canvas.retryOnLost", () => {
  it.live("gives up when its schedule does, and leaves other failures alone", () =>
    Effect.gen(function* () {
      const { canvas, lose, restore } = CanvasTesting.make(size);
      const state = { runs: 0 };
      const losing = Canvas.webgl2(canvas).pipe(
        Effect.andThen(
          Effect.sync(() => {
            state.runs += 1;
            lose();
          }),
        ),
        Effect.andThen(Effect.never),
      );
      const restoring = Canvas.contextLoss(canvas).pipe(
        Stream.filter((type) => type === "lost"),
        Stream.runForEach(() => Effect.sync(restore)),
      );
      yield* Effect.forkScoped(restoring, { startImmediately: true });
      const twice = losing.pipe(Canvas.retryOnLost(canvas, { schedule: Schedule.recurs(1) }));
      expect((yield* Effect.flip(twice)).reason).toBe("ContextLost");
      expect(state.runs).toBe(2);
      const other = Effect.fail("shader" as const).pipe(Canvas.retryOnLost(canvas));
      expect(yield* Effect.flip(other)).toBe("shader");
    }),
  );
});

describe("CanvasTesting", () => {
  it.effect("records calls and properties, and answers what drawing code reads", () =>
    Effect.gen(function* () {
      const { canvas, calls } = CanvasTesting.make(size);
      const context = yield* Canvas.context2d(canvas);
      context.fillStyle = "red";
      context.fillText("hi", 1, 2);
      context.createLinearGradient(0, 0, 1, 1).addColorStop(0, "red");
      expect([context.fillStyle, context.measureText("hi").width]).toStrictEqual(["red", 0]);
      expect(Array.map(calls, ({ name, args }) => [name, ...args])).toStrictEqual([
        ["fillStyle=", "red"],
        ["fillText", "hi", 1, 2],
        ["createLinearGradient", 0, 0, 1, 1],
        ["measureText", "hi"],
      ]);
    }),
  );

  it.effect("restores a WebGL context only when its loss was cancelled, and a 2D one unless", () =>
    Effect.gen(function* () {
      const unheard = CanvasTesting.make(size);
      unheard.lose();
      yield* Canvas.webgl2(unheard.canvas);
      unheard.restore();
      unheard.lose();
      unheard.lose();
      unheard.restore();
      expect((yield* Effect.flip(Canvas.webgl2(unheard.canvas))).reason).toBe("ContextLost");

      const plain = CanvasTesting.make(size);
      yield* Canvas.context2d(plain.canvas);
      const events = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(Canvas.contextLoss(plain.canvas), 2)),
        { startImmediately: true },
      );
      yield* Effect.yieldNow;
      plain.lose();
      plain.restore();
      expect(yield* Fiber.join(events)).toStrictEqual(["lost", "restored"]);
      yield* Canvas.context2d(plain.canvas);
    }),
  );
});
