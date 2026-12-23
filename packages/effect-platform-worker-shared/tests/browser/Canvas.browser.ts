/** The canvas contract over a real `OffscreenCanvas`, and what only pixels can show. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Canvas from "@thomasfosterau/effect-platform-worker-shared/Canvas";
import { canvasContract } from "../contract/Canvas.contract.ts";

const lossOf = (canvas: OffscreenCanvas): Option.Option<WEBGL_lose_context> =>
  Option.fromNullishOr(canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context"));

const canLose = Option.isSome(lossOf(new OffscreenCanvas(1, 1)));

canvasContract(
  "OffscreenCanvas",
  (width, height) => {
    const canvas = new OffscreenCanvas(width, height);
    // A lost context gives no extensions, so the one it gave before is kept.
    const state = { loss: Option.none<WEBGL_lose_context>() };
    return {
      canvas,
      lose: () => {
        state.loss = lossOf(canvas);
        Option.map(state.loss, (loss) => loss.loseContext());
      },
      restore: () => {
        Option.map(state.loss, (loss) => loss.restoreContext());
      },
    };
  },
  canLose ? {} : { noWebGL: "no WebGL 2 with WEBGL_lose_context" },
);

describe("Canvas in the browser", () => {
  it.live("draws, encodes and decodes the same pixels, on an element too", () =>
    Effect.gen(function* () {
      const element = document.createElement("canvas");
      element.width = 4;
      element.height = 2;
      const context = yield* Canvas.context2d(element);
      context.fillStyle = "#ff0000";
      context.fillRect(0, 0, 2, 2);
      const blob = yield* Canvas.toBlob(element, { type: "image/png" });
      const image = yield* Canvas.bitmap(blob, { crop: { x: 1, y: 0, width: 2, height: 1 } });
      const copy = new OffscreenCanvas(2, 1);
      (yield* Canvas.context2d(copy)).drawImage(image, 0, 0);
      const { data } = yield* Canvas.imageData(copy);
      expect([...data]).toStrictEqual([255, 0, 0, 255, 0, 0, 0, 0]);
      element.width = 0;
      expect((yield* Effect.flip(Canvas.toBlob(element))).reason).toBe("Encoding");
    }),
  );

  it.live("fails InvalidState for bytes that are not an image", () =>
    Effect.gen(function* () {
      const failed = Effect.flip(Canvas.bitmap(new Blob(["not an image"])));
      expect((yield* failed).reason).toBe("InvalidState");
    }),
  );
});
