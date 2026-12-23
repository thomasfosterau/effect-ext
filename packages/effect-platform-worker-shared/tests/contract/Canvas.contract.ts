/**
 * What `Canvas` promises of any canvas: run against the double under Node
 * and against a real `OffscreenCanvas` in each browser.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Canvas from "@thomasfosterau/effect-platform-worker-shared/Canvas";

export interface Subject {
  readonly canvas: Canvas.CanvasLike & Canvas.TransferableCanvasLike;
  /** Loses the canvas's WebGL context, and restores it. */
  readonly lose: () => void;
  readonly restore: () => void;
}

export interface Options {
  /** Why there is no WebGL 2 here; its cases are skipped then. */
  readonly noWebGL?: string;
}

const isClosed = ({ width, height }: ImageBitmap): boolean => width === 0 && height === 0;

const draw = (context: Canvas.Context2D) => Effect.sync(() => context.fillRect(0, 0, 2, 2));

const attached = Effect.sleep("20 millis");

export const canvasContract = (
  label: string,
  make: (width: number, height: number) => Subject,
  options: Options = {},
): void => {
  describe(`Canvas contract (${label})`, () => {
    it.live("gives the same 2D context each time, and no WebGL on that canvas", ({ skip }) =>
      Effect.gen(function* () {
        const { canvas } = make(4, 2);
        const context = yield* Canvas.context2d(canvas, { alpha: false });
        expect(yield* Canvas.context2d(canvas)).toBe(context);
        if (options.noWebGL !== undefined) skip(options.noWebGL);
        const taken = yield* Effect.flip(Canvas.webgl2(canvas));
        expect(taken.message).toBe("webgl2: ContextTaken");
        const other = make(4, 2);
        yield* Canvas.webgl2(other.canvas);
        expect((yield* Effect.flip(Canvas.imageData(other.canvas))).message).toBe(
          "2d: ContextTaken",
        );
      }),
    );

    it.live("reads all its pixels, or a part", () =>
      Effect.gen(function* () {
        const { canvas } = make(4, 2);
        const all = yield* Canvas.imageData(canvas);
        const part = yield* Canvas.imageData(canvas, { x: 1, y: 1, width: 2, height: 1 });
        expect([all.width, all.height, part.width, part.height]).toStrictEqual([4, 2, 2, 1]);
      }),
    );

    it.live("encodes a PNG, and fails Encoding with no pixels", () =>
      Effect.gen(function* () {
        const { canvas } = make(4, 2);
        yield* Effect.flatMap(Canvas.context2d(canvas), draw);
        expect((yield* Canvas.toBlob(canvas)).type).toBe("image/png");
        const empty = make(0, 0).canvas;
        yield* Canvas.context2d(empty);
        expect((yield* Effect.flip(Canvas.toBlob(empty))).reason).toBe("Encoding");
      }),
    );

    it.live("needs a context to transfer a bitmap from", () =>
      Effect.gen(function* () {
        const { canvas } = make(4, 2);
        const early = Effect.scoped(Canvas.transferToBitmap(canvas));
        expect((yield* Effect.flip(early)).reason).toBe("InvalidState");
        yield* Effect.flatMap(Canvas.context2d(canvas), draw);
        const image = yield* Effect.scoped(
          Effect.tap(Canvas.transferToBitmap(canvas), ({ width, height }) =>
            Effect.sync(() => expect([width, height]).toStrictEqual([4, 2])),
          ),
        );
        expect(image).toSatisfy(isClosed);
      }),
    );

    it.live("reports loss and restore, and refuses the context between them", ({ skip }) =>
      Effect.gen(function* () {
        if (options.noWebGL !== undefined) skip(options.noWebGL);
        const { canvas, lose, restore } = make(4, 2);
        yield* Canvas.webgl2(canvas);
        const events = yield* Effect.forkScoped(
          Stream.runCollect(Stream.take(Canvas.contextLoss(canvas), 2)),
        );
        yield* attached;
        lose();
        yield* attached;
        expect((yield* Effect.flip(Canvas.webgl2(canvas))).reason).toBe("ContextLost");
        restore();
        expect(yield* Fiber.join(events)).toStrictEqual(["lost", "restored"]);
        yield* Canvas.webgl2(canvas);
      }),
    );

    it.live("untilLost ends the effect at a loss, and not otherwise", ({ skip }) =>
      Effect.gen(function* () {
        if (options.noWebGL !== undefined) skip(options.noWebGL);
        const { canvas, lose } = make(4, 2);
        yield* Canvas.webgl2(canvas);
        expect(yield* Effect.succeed("drawn").pipe(Canvas.untilLost(canvas))).toBe("drawn");
        const drawing = yield* Effect.forkScoped(
          Effect.flip(Effect.never.pipe(Canvas.untilLost(canvas))),
        );
        yield* attached;
        lose();
        expect((yield* Fiber.join(drawing)).reason).toBe("ContextLost");
      }),
    );

    it.live("retryOnLost waits for the restore, then runs again from the start", ({ skip }) =>
      Effect.gen(function* () {
        if (options.noWebGL !== undefined) skip(options.noWebGL);
        const { canvas, lose, restore } = make(4, 2);
        const runs = yield* Queue.unbounded<string>();
        const drawing = Canvas.webgl2(canvas).pipe(
          Effect.andThen(Queue.offer(runs, "drawing")),
          Effect.andThen(Effect.never),
        );
        yield* Effect.forkScoped(drawing.pipe(Canvas.retryOnLost(canvas)));
        expect(yield* Queue.take(runs)).toBe("drawing");
        lose();
        yield* attached;
        expect(yield* Queue.size(runs)).toBe(0);
        restore();
        expect(yield* Queue.take(runs)).toBe("drawing");
      }),
    );
  });
};
