/**
 * What `DomEvents` promises over a document's elements: under happy-dom,
 * and in each browser. Every case builds its own nodes.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { DomEvents } from "@thomasfosterau/effect-platform-browser";

/** A parent with one child, attached to the document until the case's scope closes. */
const tree = Effect.acquireRelease(
  Effect.sync(() => {
    const parent = document.createElement("div");
    const child = document.createElement("button");
    parent.append(child);
    document.body.append(parent);
    return { parent, child };
  }),
  ({ parent }) => Effect.sync(() => parent.remove()),
);

/** Registers the `DomEvents` contract cases. */
export const domEventsContract = (label: string): void => {
  describe(`DomEvents contract (${label})`, () => {
    it.live("events delivers every event, in order, lossless", () =>
      Effect.gen(function* () {
        const { child } = yield* tree;
        const sent = Array.makeBy(50, () => new Event("ping"));
        const fiber = yield* DomEvents.events(child, "ping").pipe(
          Stream.take(sent.length),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Effect.sleep("10 millis");
        Array.forEach(sent, (event) => child.dispatchEvent(event));
        const received = yield* Fiber.join(fiber);
        expect(received.every((event, index) => event === sent[index])).toBe(true);
        expect(received).toHaveLength(sent.length);
      }).pipe(Effect.scoped),
    );

    it.live("a bubbling event reaches the parent; capture sees it first", () =>
      Effect.gen(function* () {
        const { parent, child } = yield* tree;
        const order: Array<string> = [];
        const bubble = yield* DomEvents.next(parent, "click").pipe(
          Effect.tap(() => Effect.sync(() => order.push("bubble"))),
          Effect.forkChild,
        );
        const capture = yield* DomEvents.next(parent, "click", { capture: true }).pipe(
          Effect.tap(() => Effect.sync(() => order.push("capture"))),
          Effect.forkChild,
        );
        yield* Effect.sleep("10 millis");
        child.click();
        const event = yield* Fiber.join(bubble);
        yield* Fiber.join(capture);
        expect(event.target).toBe(child);
        expect(order).toStrictEqual(["capture", "bubble"]);
      }).pipe(Effect.scoped),
    );

    it.live("next waits for the event its filter takes", () =>
      Effect.gen(function* () {
        const { child } = yield* tree;
        const fiber = yield* DomEvents.next(child, "keydown", {
          filter: (event) => event.key === "Enter",
        }).pipe(Effect.forkChild);
        yield* Effect.sleep("10 millis");
        child.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
        child.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
        expect((yield* Fiber.join(fiber)).key).toBe("Enter");
      }).pipe(Effect.scoped),
    );

    it.live("preventDefault cancels a cancelable event", () =>
      Effect.gen(function* () {
        const { child } = yield* tree;
        const fiber = yield* DomEvents.next(child, "submit", { preventDefault: true }).pipe(
          Effect.forkChild,
        );
        yield* Effect.sleep("10 millis");
        const event = new Event("submit", { cancelable: true });
        child.dispatchEvent(event);
        yield* Fiber.join(fiber);
        expect(event.defaultPrevented).toBe(true);
      }).pipe(Effect.scoped),
    );
  });
};
