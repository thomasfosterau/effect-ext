// @vitest-environment happy-dom
/**
 * `DomEvents.delegate` over happy-dom's tree, which `closest` needs.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { DomEvents } from "@thomasfosterau/effect-platform-browser";

const click = (target: EventTarget, detail = 0): MouseEvent => {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, detail });
  target.dispatchEvent(event);
  return event;
};

describe("DomEvents.delegate", () => {
  it.effect("takes events inside a matching element within the root, nearest first", () =>
    Effect.gen(function* () {
      const outside = document.createElement("li");
      outside.dataset["id"] = "outside";
      outside.append(document.createElement("span"));
      const root = document.createElement("ul");
      root.innerHTML = `<li data-id="a"><button>a</button></li><li data-id="b">b</li><p>none</p>`;
      outside.append(root);
      document.body.append(outside);
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(
          DomEvents.delegate(root, "li", "click", {
            filter: (event) => event.detail !== 9,
            preventDefault: true,
            stopPropagation: true,
          }).pipe(
            Stream.map(({ element }) => element.getAttribute("data-id")),
            Stream.take(2),
          ),
        ),
      );
      yield* Effect.yieldNow;
      expect(click(root.querySelector("p") ?? root).defaultPrevented).toBe(false);
      click(root);
      click(root.querySelector("button") ?? root, 9);
      expect(click(root.querySelector("button") ?? root).defaultPrevented).toBe(true);
      click(root.querySelector('[data-id="b"]') ?? root);
      expect(yield* Fiber.join(fiber)).toEqual(["a", "b"]);
      outside.remove();
    }),
  );

  it.effect("ignores a target without closest", () =>
    Effect.gen(function* () {
      const root = document.createElement("div");
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(DomEvents.delegate(root, "li", "click"), 1)),
      );
      yield* Effect.yieldNow;
      root.dispatchEvent(new MouseEvent("click"));
      const text = document.createTextNode("t");
      root.append(text);
      text.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      yield* Effect.yieldNow;
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* Fiber.interrupt(fiber);
    }),
  );

  it.effect("without options, passes every matching event through untouched", () =>
    Effect.gen(function* () {
      const root = document.createElement("ul");
      root.innerHTML = `<li>a</li>`;
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(DomEvents.delegate(root, "li", "click"), 1)),
      );
      yield* Effect.yieldNow;
      const event = click(root.querySelector("li") ?? root);
      expect(event.defaultPrevented).toBe(false);
      expect((yield* Fiber.join(fiber))[0]?.event).toBe(event);
    }),
  );
});
