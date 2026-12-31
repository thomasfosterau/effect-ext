/**
 * Unit tests for `DomEvents`, over Node's own `EventTarget`.
 */

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { DomEvents } from "@thomasfosterau/effect-platform-browser";

/** An event target that counts its listeners, to check they are removed. */
class CountingTarget {
  readonly #inner = new EventTarget();
  listeners = 0;
  readonly added: Array<unknown> = [];
  addEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: AddEventListenerOptions | boolean,
  ): void {
    this.listeners += 1;
    this.added.push(options);
    this.#inner.addEventListener(type, listener, options);
  }
  removeEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: EventListenerOptions | boolean,
  ): void {
    this.listeners -= 1;
    this.#inner.removeEventListener(type, listener, options);
  }
  dispatchEvent(event: Event): boolean {
    return this.#inner.dispatchEvent(event);
  }
}

const cancelable = (type: string, detail: number) =>
  new CustomEvent(type, { detail, cancelable: true });

describe("DomEvents.events", () => {
  it.effect("emits every event in order, and removes its listener when it ends", () =>
    Effect.gen(function* () {
      const target = new CountingTarget();
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(DomEvents.events(target, "tick"), 3)),
      );
      yield* Effect.yieldNow;
      Array.forEach([1, 1, 2], (detail) =>
        target.dispatchEvent(new CustomEvent("tick", { detail })),
      );
      const seen = yield* Fiber.join(fiber);
      expect(
        seen.map((event) => (event instanceof CustomEvent ? event.detail : undefined)),
      ).toStrictEqual([1, 1, 2]);
      expect(target.listeners).toBe(0);
      expect(target.added).toStrictEqual([{ capture: false, passive: false }]);
    }),
  );

  it.effect("filters and cancels inside the listener, leaving the rest alone", () =>
    Effect.gen(function* () {
      const target = new EventTarget();
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(
          Stream.take(
            DomEvents.events(target, "key", {
              filter: (event) => event instanceof CustomEvent && event.detail === 13,
              preventDefault: true,
              stopPropagation: true,
              capture: true,
            }),
            1,
          ),
        ),
      );
      yield* Effect.yieldNow;
      const other = cancelable("key", 9);
      const enter = cancelable("key", 13);
      target.dispatchEvent(other);
      target.dispatchEvent(enter);
      const seen = yield* Fiber.join(fiber);
      expect(seen).toStrictEqual([enter]);
      expect({ other: other.defaultPrevented, enter: enter.defaultPrevented }).toStrictEqual({
        other: false,
        enter: true,
      });
    }),
  );

  it.effect("removes its listener when interrupted", () =>
    Effect.gen(function* () {
      const target = new CountingTarget();
      const fiber = yield* Effect.forkChild(
        Stream.runDrain(DomEvents.events(target, "tick", { passive: true })),
      );
      yield* Effect.yieldNow;
      expect(target.listeners).toBe(1);
      expect(target.added).toStrictEqual([{ capture: false, passive: true }]);
      yield* Fiber.interrupt(fiber);
      expect(target.listeners).toBe(0);
    }),
  );
});

describe("DomEvents.next", () => {
  it.effect("waits for the next event the filter takes, then stops listening", () =>
    Effect.gen(function* () {
      const target = new CountingTarget();
      const fiber = yield* Effect.forkChild(
        DomEvents.next(target, "ready", {
          filter: (event) => event instanceof CustomEvent && event.detail === 2,
        }),
      );
      yield* Effect.yieldNow;
      target.dispatchEvent(new CustomEvent("ready", { detail: 1 }));
      const second = new CustomEvent("ready", { detail: 2 });
      target.dispatchEvent(second);
      expect(yield* Fiber.join(fiber)).toBe(second);
      expect(target.listeners).toBe(0);
    }),
  );

  it.effect("stops listening when interrupted", () =>
    Effect.gen(function* () {
      const target = new CountingTarget();
      const fiber = yield* Effect.forkChild(DomEvents.next(target, "ready"));
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(fiber);
      expect(target.listeners).toBe(0);
    }),
  );
});
