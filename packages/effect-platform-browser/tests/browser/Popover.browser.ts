/**
 * `Popover` against each browser's Popover API. happy-dom has none, so the
 * Node suite runs on a stand-in and these cases hold it to the platform.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Popover } from "@thomasfosterau/effect-platform-browser";

const popover = Effect.acquireRelease(
  Effect.sync(() => {
    const element = document.createElement("div");
    element.popover = "manual";
    element.textContent = "popover";
    document.body.append(element);
    return element;
  }),
  (element) => Effect.sync(() => element.remove()),
);

/** Lets the queued `toggle` events fire: the platform fires them in a task. */
const settle = Effect.sleep("20 millis");

describe("Popover in the browser", () => {
  it.live("open shows the popover for the scope and hides it after", () =>
    Effect.gen(function* () {
      const element = yield* popover;
      yield* Effect.scoped(
        Effect.andThen(
          Popover.open(element),
          Effect.map(Popover.isOpen(element), (open) => expect(open).toBe(true)),
        ),
      );
      expect(yield* Popover.isOpen(element)).toBe(false);
    }),
  );

  it.live("open leaves a popover that was already open, or was hidden, alone", () =>
    Effect.gen(function* () {
      const element = yield* popover;
      element.showPopover();
      yield* Effect.scoped(Popover.open(element));
      expect(yield* Popover.isOpen(element)).toBe(true);
      element.hidePopover();
      yield* Effect.scoped(
        Effect.andThen(
          Popover.open(element),
          Effect.sync(() => element.hidePopover()),
        ),
      );
      expect(yield* Popover.isOpen(element)).toBe(false);
    }),
  );

  it.live("open fails InvalidState for an element that is not a popover", () =>
    Effect.gen(function* () {
      const element = document.createElement("div");
      document.body.append(element);
      const error = yield* Effect.flip(Effect.scoped(Popover.open(element)));
      element.remove();
      expect(error.reason).toBe("InvalidState");
    }),
  );

  it.live("toggles streams the platform's toggle events in order", () =>
    Effect.gen(function* () {
      const element = yield* popover;
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(Popover.toggles(element), 2)),
        { startImmediately: true },
      );
      yield* Effect.sleep("10 millis");
      element.showPopover();
      yield* settle;
      element.hidePopover();
      expect(yield* Fiber.join(fiber)).toStrictEqual([
        { oldState: "closed", newState: "open" },
        { oldState: "open", newState: "closed" },
      ]);
    }),
  );

  it.live("whileOpen runs while the popover shows", () =>
    Effect.gen(function* () {
      const element = yield* popover;
      const fiber = yield* Effect.forkChild(Effect.never.pipe(Popover.whileOpen(element)), {
        startImmediately: true,
      });
      yield* Effect.sleep("10 millis");
      element.showPopover();
      yield* settle;
      element.hidePopover();
      expect(yield* Fiber.join(fiber)).toStrictEqual(Option.none());
    }),
  );
});
