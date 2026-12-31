/**
 * Unit tests for `Animations` over a fake `Animation`: which calls it makes,
 * and how each rejection is reported. What the browser draws is in
 * `tests/browser/Animations.browser.ts`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Animations } from "@thomasfosterau/effect-platform-browser";
import { TestMediaQuery } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const pending = new Promise<never>(() => undefined);

/** An element whose one animation settles as `finished` does, with its calls recorded. */
const fake = (finished: Promise<unknown>, options: { readonly commitFails?: boolean } = {}) => {
  const calls: Array<string> = [];
  const timings: Array<unknown> = [];
  const animation: Animation = Object.assign(Object.create({}), {
    finished,
    effect: { getComputedTiming: () => ({ endTime: 200 }) },
    cancel: () => void calls.push("cancel"),
    commitStyles: () => {
      if (options.commitFails === true) throw new DOMException("not rendered", "InvalidStateError");
      calls.push("commitStyles");
    },
  });
  const element: Animations.AnimatableLike = {
    animate: (_, timing) => {
      timings.push(timing);
      return animation;
    },
    getAnimations: () => [animation],
  };
  return { element, animation, calls, timings };
};

/** An element whose `animate` refuses its arguments. */
const refusing: Animations.AnimatableLike = {
  animate: () => {
    throw new TypeError("bad easing");
  },
  getAnimations: () => [],
};

const FADE = { opacity: [0, 1] };

describe("Animations.animate", () => {
  it.effect("leaves a finished animation, unless it commits", () =>
    Effect.gen(function* () {
      const plain = fake(Promise.resolve());
      yield* Animations.animate(plain.element, FADE, 200);
      yield* Animations.animate(plain.element, FADE);
      expect(plain.calls).toStrictEqual([]);
      expect(plain.timings).toStrictEqual([{ duration: 200 }, {}]);
      const committed = fake(Promise.resolve());
      yield* Animations.animate(committed.element, FADE, { duration: 200, commit: true });
      yield* Animations.animate(committed.element, FADE, { fill: "backwards", commit: true });
      expect(committed.calls).toStrictEqual(["commitStyles", "cancel", "commitStyles", "cancel"]);
      expect(committed.timings).toStrictEqual([
        { duration: 200, fill: "forwards" },
        { fill: "both" },
      ]);
    }),
  );

  it.effect("cancels when interrupted", () =>
    Effect.gen(function* () {
      const { element, calls } = fake(pending);
      const fiber = yield* Effect.forkChild(Animations.animate(element, FADE, 200), {
        startImmediately: true,
      });
      yield* Fiber.interrupt(fiber);
      expect(calls).toStrictEqual(["cancel"]);
    }),
  );

  it.effect("reports why it failed", () =>
    Effect.gen(function* () {
      const cancelled = fake(Promise.reject(new DOMException("cancelled", "AbortError")));
      const unrendered = fake(Promise.resolve(), { commitFails: true });
      const bare: Animations.AnimatableLike = Object.create({});
      const errors = yield* Effect.forEach(
        [
          Animations.animate(cancelled.element, FADE),
          Animations.animate(unrendered.element, FADE, { commit: true }),
          Animations.animate(refusing, FADE),
          Animations.animate(bare, FADE),
        ],
        (effect) => Effect.flip(effect),
        { concurrency: 1 },
      );
      expect(Array.map(errors, (error) => error.message)).toStrictEqual([
        "finished: Cancelled",
        "commitStyles: InvalidState",
        "animate: Invalid",
        "animate: Unsupported",
      ]);
      expect(unrendered.calls).toStrictEqual(["cancel"]);
    }),
  );
});

describe("Animations.play", () => {
  it.effect("cancels when its scope closes", () =>
    Effect.gen(function* () {
      const { element, animation, calls } = fake(pending);
      yield* Effect.scoped(
        Effect.gen(function* () {
          expect(yield* Animations.play(element, FADE)).toBe(animation);
          expect(calls).toStrictEqual([]);
        }),
      );
      expect(calls).toStrictEqual(["cancel"]);
    }),
  );
});

describe("Animations.settled", () => {
  it.effect("waits for finished and cancelled animations, and not for an endless one", () =>
    Effect.gen(function* () {
      const asked: Array<unknown> = [];
      const endless: Animation = Object.assign(Object.create({}), {
        finished: pending,
        effect: { getComputedTiming: () => ({ endTime: Infinity }) },
      });
      const animations = [
        fake(Promise.resolve()).animation,
        fake(Promise.reject(new DOMException("cancelled", "AbortError"))).animation,
        endless,
      ];
      const element: Animations.AnimatableLike = {
        animate: () => endless,
        getAnimations: (options) => {
          asked.push(options);
          return animations;
        },
      };
      yield* Animations.settled(element);
      yield* Animations.settled(element, { subtree: true });
      expect(asked).toStrictEqual([{ subtree: false }, { subtree: true }]);
    }),
  );
});

describe("Animations.prefersReducedMotion", () => {
  it.effect("reads the media query", () =>
    Effect.gen(function* () {
      const control = yield* TestMediaQuery.Control;
      expect(yield* Animations.prefersReducedMotion).toBe(false);
      yield* control.set("(prefers-reduced-motion: reduce)", true);
      expect(yield* Animations.prefersReducedMotion).toBe(true);
    }).pipe(Effect.provide(TestMediaQuery.layer())),
  );
});
