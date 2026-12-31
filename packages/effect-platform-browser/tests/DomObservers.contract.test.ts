import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { TestDomObservers } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { domObserversContract, type Size, Stage } from "./contract/DomObservers.contract.ts";

let counter = 0;

const stage = Layer.effect(
  Stage,
  Effect.gen(function* () {
    const control = yield* TestDomObservers.Control;

    return {
      element: Effect.fn("Stage.element")(function* (size: Size) {
        const element = control.element(`element-${String(++counter)}`);
        yield* control.setSize(element, size);
        yield* control.setIntersecting(element, true, 1);

        return element;
      }),
      resize: control.setSize,
      append: (target) =>
        control.mutate(target, [
          { type: "childList", addedNodes: [control.element(`child-${String(++counter)}`)] },
        ]),
    };
  }),
);

domObserversContract("double", stage.pipe(Layer.provideMerge(TestDomObservers.layer())));
