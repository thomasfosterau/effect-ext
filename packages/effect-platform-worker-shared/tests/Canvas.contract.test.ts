/** The canvas contract, held by the double. */
import * as CanvasTesting from "@thomasfosterau/effect-platform-worker-shared/CanvasTesting";
import { canvasContract } from "./contract/Canvas.contract.ts";

canvasContract("CanvasTesting", (width, height) => {
  const { canvas, lose, restore } = CanvasTesting.make({ width, height });
  return {
    canvas: Object.assign(canvas, {
      transferToImageBitmap: canvas.transferToImageBitmap.bind(canvas),
    }),
    lose,
    restore,
  };
});
