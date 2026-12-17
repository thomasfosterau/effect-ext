import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DomObservers } from "@thomasfosterau/effect-platform-browser";
import { domObserversContract, Stage } from "../contract/DomObservers.contract.ts";

/** Sizes `element` exactly: a block with no padding or border. */
const place = (element: HTMLElement, width: number, height: number): void => {
  element.style.cssText = `display:block;box-sizing:content-box;margin:0;padding:0;border:0;width:${String(width)}px;height:${String(height)}px`;
};

const stage = Layer.succeed(Stage, {
  element: ({ width, height }) =>
    Effect.sync(() => {
      const element = document.createElement("div");
      place(element, width, height);
      document.body.prepend(element);
      return element;
    }),
  resize: (target, { width, height }) =>
    Effect.sync(() => {
      if (target instanceof HTMLElement) place(target, width, height);
    }),
  append: (target) =>
    Effect.sync(() => {
      if (target instanceof HTMLElement) target.append(document.createElement("span"));
    }),
});

domObserversContract("browser", Layer.merge(DomObservers.layer, stage));
