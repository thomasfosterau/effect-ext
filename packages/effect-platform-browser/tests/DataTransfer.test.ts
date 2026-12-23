// @vitest-environment happy-dom
/**
 * The parts of `DataTransfer` a synthetic drag in a browser cannot show: the
 * `effectAllowed` and drag image it sets, a drag it cancels, and
 * `ClipboardItem.supports` present and missing.
 */
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import { DataTransfer as Transfer } from "@thomasfosterau/effect-platform-browser";
import { dispatch, element } from "./contract/DataTransfer.contract.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("DataTransfer.dragSource", () => {
  it.effect("sets effectAllowed and the drag image", () =>
    Effect.gen(function* () {
      const source = yield* element("div");
      const image = yield* element("img");
      const transfer = new DataTransfer();
      const setDragImage = vi.spyOn(transfer, "setDragImage").mockReturnValue(undefined);
      yield* Transfer.dragSource(
        source,
        Effect.succeed({ image: { element: image, x: 4, y: 8 } }),
        {
          effectAllowed: "move",
        },
      );
      dispatch(source, "dragstart", "dataTransfer");
      dispatch(source, "dragstart", "dataTransfer", transfer);
      expect(transfer.effectAllowed).toBe("move");
      expect(setDragImage.mock.calls).toStrictEqual([[image, 4, 8]]);
    }),
  );

  it.effect("cancels and logs a drag whose data is not synchronous", () => {
    const logged: Array<unknown> = [];
    return Effect.gen(function* () {
      const source = yield* element("div");
      yield* Transfer.dragSource(source, Effect.as(Effect.sleep("1 millis"), { text: "late" }));
      const event = dispatch(source, "dragstart", "dataTransfer", new DataTransfer());
      yield* Effect.yieldNow;
      expect(event.defaultPrevented).toBe(true);
      expect(logged).toHaveLength(1);
    }).pipe(
      Effect.provide(Logger.layer([Logger.make(({ message }) => void logged.push(message))])),
    );
  });
});

describe("DataTransfer.clipboardSupports", () => {
  it("asks ClipboardItem, and is false without one or without its supports", () => {
    vi.stubGlobal("ClipboardItem", undefined);
    const missing = Transfer.clipboardSupports("image/png");
    vi.stubGlobal("ClipboardItem", {});
    const old = Transfer.clipboardSupports("image/png");
    vi.stubGlobal("ClipboardItem", { supports: (type: string) => type === "image/png" });
    expect([
      missing,
      old,
      Transfer.clipboardSupports("image/png"),
      Transfer.clipboardSupports("image/tiff"),
    ]).toStrictEqual([false, false, true, false]);
  });
});
