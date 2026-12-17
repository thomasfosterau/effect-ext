// @vitest-environment happy-dom
/**
 * Unit tests for `Popover`. happy-dom has no Popover API, so `popover()`
 * gives an element one that follows the platform: `:popover-open` while
 * shown, a `toggle` event after each change, `InvalidStateError` from a
 * second `showPopover`. The real API is in `tests/browser/Popover.browser.ts`.
 */

import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Popover } from "@thomasfosterau/effect-platform-browser";
import { domError, throwing } from "./helpers.ts";

afterEach(() => {
  document.body.innerHTML = "";
});

interface Stand {
  readonly element: HTMLElement;
  readonly calls: Array<string>;
}

const toggleEvent = (oldState: string, newState: string): Event =>
  Object.assign(new Event("toggle"), { oldState, newState });

const popover = (): Stand => {
  const element = document.createElement("div");
  document.body.append(element);
  const calls: Array<string> = [];
  const state = { open: false };
  const set = (open: boolean) => {
    const before = state.open ? "open" : "closed";
    state.open = open;
    element.dispatchEvent(toggleEvent(before, open ? "open" : "closed"));
  };
  const matches = element.matches.bind(element);
  Object.defineProperties(element, {
    matches: {
      value: (selector: string) => (selector === ":popover-open" ? state.open : matches(selector)),
    },
    showPopover: {
      configurable: true,
      value: (options?: { readonly source?: HTMLElement }) => {
        if (state.open) throw domError("InvalidStateError");
        calls.push(options?.source === undefined ? "show" : `show from ${options.source.id}`);
        set(true);
      },
    },
    hidePopover: {
      value: () => {
        calls.push("hide");
        set(false);
      },
    },
  });
  return { element, calls };
};

const settle = Effect.callback<void>((resume) => {
  setTimeout(() => resume(Effect.void), 0);
});

describe("Popover.open", () => {
  it.effect("shows the popover for the scope, from its source", () =>
    Effect.gen(function* () {
      const { element, calls } = popover();
      const source = document.createElement("button");
      source.id = "menu-button";
      yield* Effect.scoped(
        Effect.andThen(
          Popover.open(element, { source }),
          Effect.map(Popover.isOpen(element), (open) => expect(open).toBe(true)),
        ),
      );
      expect(calls).toStrictEqual(["show from menu-button", "hide"]);
      expect(yield* Popover.isOpen(element)).toBe(false);
    }),
  );

  it.effect("leaves a popover the user dismissed alone", () =>
    Effect.gen(function* () {
      const { element, calls } = popover();
      yield* Effect.scoped(
        Effect.andThen(
          Popover.open(element),
          Effect.sync(() => element.hidePopover()),
        ),
      );
      expect(calls).toStrictEqual(["show", "hide"]);
    }),
  );

  it.effect("leaves a popover that was already open open", () =>
    Effect.gen(function* () {
      const { element, calls } = popover();
      element.showPopover();
      yield* Effect.scoped(Popover.open(element));
      expect(calls).toStrictEqual(["show"]);
      expect(yield* Popover.isOpen(element)).toBe(true);
    }),
  );

  it.effect("maps what showPopover throws", () =>
    Effect.gen(function* () {
      const { element } = popover();
      Object.defineProperty(element, "showPopover", {
        value: throwing("InvalidStateError"),
      });
      const error = yield* Effect.flip(Effect.scoped(Popover.open(element)));
      expect([error.operation, error.reason]).toStrictEqual(["showPopover", "InvalidState"]);
    }),
  );

  it.effect("fails Unsupported without the Popover API", () =>
    Effect.gen(function* () {
      const element = document.createElement("div");
      expect((yield* Effect.flip(Effect.scoped(Popover.open(element)))).reason).toBe("Unsupported");
      expect(yield* Popover.isOpen(element)).toBe(false);
    }),
  );
});

describe("Popover.toggles", () => {
  it.live("streams each toggle in order", () =>
    Effect.gen(function* () {
      const { element } = popover();
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(Popover.toggles(element), 3)),
        { startImmediately: true },
      );
      yield* settle;
      element.showPopover();
      element.hidePopover();
      element.dispatchEvent(new Event("toggle"));
      expect(yield* Fiber.join(fiber)).toStrictEqual([
        { oldState: "closed", newState: "open" },
        { oldState: "open", newState: "closed" },
        { oldState: "closed", newState: "closed" },
      ]);
    }),
  );

  it.effect("is empty without the Popover API", () =>
    Effect.map(Stream.runCollect(Popover.toggles(document.createElement("div"))), (toggles) =>
      expect(toggles).toStrictEqual([]),
    ),
  );
});

describe("Popover.whileOpen", () => {
  it.live("waits for the popover to open, then runs until it closes", () =>
    Effect.gen(function* () {
      const { element } = popover();
      const fiber = yield* Effect.forkChild(Effect.never.pipe(Popover.whileOpen(element)), {
        startImmediately: true,
      });
      yield* settle;
      element.showPopover();
      yield* settle;
      element.hidePopover();
      expect(yield* Fiber.join(fiber)).toStrictEqual(Option.none());
    }),
  );

  it.live("answers the effect's value when it finishes first", () =>
    Effect.gen(function* () {
      const { element } = popover();
      element.showPopover();
      expect(yield* Popover.whileOpen(Effect.succeed(1), element)).toStrictEqual(Option.some(1));
    }),
  );

  it.effect("answers None at once without the Popover API", () =>
    Effect.map(Popover.whileOpen(Effect.succeed(1), document.createElement("div")), (result) =>
      expect(result).toStrictEqual(Option.none()),
    ),
  );
});

describe("Popover.popoverError", () => {
  it("builds a tagged error", () => {
    expect(Popover.popoverError("hidePopover", "Failed", undefined)).toMatchObject({
      _tag: "PopoverError",
      message: "hidePopover: Failed",
    });
  });
});
