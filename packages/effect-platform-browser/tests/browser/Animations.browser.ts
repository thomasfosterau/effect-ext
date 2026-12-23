import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Animations } from "@thomasfosterau/effect-platform-browser";

/** A box in the document until the case's scope closes. */
const box = Effect.acquireRelease(
  Effect.sync(() => {
    const element = document.createElement("div");
    element.textContent = "box";
    document.body.append(element);
    return element;
  }),
  (element) => Effect.sync(() => element.remove()),
);

const opacityOf = (element: Element): string => getComputedStyle(element).opacity;

describe("Animations in the browser", () => {
  it.live("animate completes, and commit leaves the final style inline", () =>
    Effect.gen(function* () {
      const element = yield* box;
      yield* Animations.animate(element, { opacity: [1, 0.25] }, 20);
      expect(opacityOf(element)).toBe("1");
      yield* Animations.animate(element, { opacity: [1, 0.25] }, { duration: 20, commit: true });
      expect(element.style.opacity).toBe("0.25");
      expect(element.getAnimations()).toHaveLength(0);
    }),
  );

  it.live("interrupting animate cancels it, with no unhandled rejection", () =>
    Effect.gen(function* () {
      const element = yield* box;
      const fiber = yield* Effect.forkChild(
        Animations.animate(element, { opacity: [0.5, 0.5] }, 10_000),
        { startImmediately: true },
      );
      expect(opacityOf(element)).toBe("0.5");
      yield* Fiber.interrupt(fiber);
      expect([opacityOf(element), element.getAnimations().length]).toStrictEqual(["1", 0]);
      yield* Effect.sleep("20 millis");
    }),
  );

  it.live("reports a cancel from elsewhere, bad timing and an unrendered commit", () =>
    Effect.gen(function* () {
      const element = yield* box;
      const fiber = yield* Effect.forkChild(
        Effect.flip(Animations.animate(element, { opacity: 0 }, 10_000)),
        { startImmediately: true },
      );
      element.getAnimations()[0]?.cancel();
      expect((yield* Fiber.join(fiber)).reason).toBe("Cancelled");
      const invalid = Animations.animate(element, { opacity: 0 }, { duration: -1 });
      expect((yield* Effect.flip(invalid)).reason).toBe("Invalid");
      element.style.display = "none";
      const unrendered = Animations.animate(element, { opacity: 0 }, { duration: 1, commit: true });
      expect((yield* Effect.flip(unrendered)).reason).toBe("InvalidState");
    }),
  );

  it.live("settled waits for a CSS transition in the subtree and not for a spinner", () =>
    Effect.gen(function* () {
      const element = yield* box;
      const child = document.createElement("span");
      element.append(child);
      yield* Animations.play(
        element,
        { opacity: [1, 0.5] },
        { duration: 50, iterations: Infinity },
      );
      child.style.cssText = "display: block; opacity: 1; transition: opacity 50ms";
      expect(opacityOf(child)).toBe("1");
      child.style.opacity = "0";
      yield* Animations.settled(element, { subtree: true });
      expect(opacityOf(child)).toBe("0");
    }),
  );
});
