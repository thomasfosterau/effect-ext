// @vitest-environment happy-dom
/**
 * Unit tests for `Dialog`, over happy-dom's `<dialog>`. The real-browser
 * behaviour (Esc, focus, the top layer) is in `tests/browser/Dialog.browser.ts`.
 */

import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Dialog } from "@thomasfosterau/effect-platform-browser";
import { throwing } from "./helpers.ts";

afterEach(() => {
  document.body.innerHTML = "";
});

const dialog = (): HTMLDialogElement => {
  const element = document.createElement("dialog");
  document.body.append(element);
  return element;
};

/** Lets a forked fiber reach its first wait. */
const settle = Effect.callback<void>((resume) => {
  setTimeout(() => resume(Effect.void), 0);
});

/** What the browser does on Esc: a cancelable `cancel`, then `close` unless prevented. */
const pressEscape = (element: HTMLDialogElement): void => {
  if (element.dispatchEvent(new Event("cancel", { cancelable: true }))) element.close();
};

describe("Dialog.modal", () => {
  it.live("answers with the return value it was closed with", () =>
    Effect.gen(function* () {
      const element = dialog();
      element.returnValue = "stale";
      const fiber = yield* Effect.forkChild(Dialog.modal(element), { startImmediately: true });
      yield* settle;
      expect(element.open).toBe(true);
      expect(element.returnValue).toBe("");
      element.close("delete");
      expect(yield* Fiber.join(fiber)).toStrictEqual(Option.some("delete"));
    }),
  );

  it.live("answers None when cancelled", () =>
    Effect.gen(function* () {
      const element = dialog();
      const fiber = yield* Effect.forkChild(Dialog.modal(element, { closedBy: "closerequest" }), {
        startImmediately: true,
      });
      yield* settle;
      expect(element.closedBy).toBe("closerequest");
      pressEscape(element);
      expect(yield* Fiber.join(fiber)).toStrictEqual(Option.none());
    }),
  );

  it.live("answers the value when a cancel was prevented and the dialog closed later", () =>
    Effect.gen(function* () {
      const element = dialog();
      element.addEventListener("cancel", (event) => event.preventDefault(), { once: true });
      const fiber = yield* Effect.forkChild(Dialog.modal(element), { startImmediately: true });
      yield* settle;
      pressEscape(element);
      expect(element.open).toBe(true);
      element.close("keep");
      expect(yield* Fiber.join(fiber)).toStrictEqual(Option.some("keep"));
    }),
  );

  it.live("closes the dialog when interrupted", () =>
    Effect.gen(function* () {
      const element = dialog();
      const fiber = yield* Effect.forkChild(Dialog.modal(element), { startImmediately: true });
      yield* settle;
      yield* Fiber.interrupt(fiber);
      expect(element.open).toBe(false);
    }),
  );

  it.effect("maps what showModal throws", () =>
    Effect.gen(function* () {
      const invalid = dialog();
      Object.defineProperty(invalid, "showModal", {
        value: throwing("InvalidStateError"),
      });
      const failed = dialog();
      Object.defineProperty(failed, "showModal", {
        value: throwing("UnknownError"),
      });
      const missing = dialog();
      Object.defineProperty(missing, "showModal", { value: undefined });
      expect((yield* Effect.flip(Dialog.modal(invalid))).reason).toBe("InvalidState");
      expect((yield* Effect.flip(Dialog.modal(failed))).reason).toBe("Failed");
      const unsupported = yield* Effect.flip(Dialog.modal(missing));
      expect([unsupported.operation, unsupported.message]).toStrictEqual([
        "showModal",
        "showModal: Unsupported",
      ]);
    }),
  );
});

describe("Dialog.show", () => {
  it.effect("holds a dialog open for the scope", () =>
    Effect.gen(function* () {
      const element = dialog();
      yield* Effect.scoped(
        Effect.andThen(
          Dialog.show(element),
          Effect.sync(() => expect(element.open).toBe(true)),
        ),
      );
      expect(element.open).toBe(false);
    }),
  );

  it.effect("leaves a dialog the user already closed alone", () =>
    Effect.gen(function* () {
      const element = dialog();
      yield* Effect.scoped(
        Effect.andThen(
          Dialog.show(element),
          Effect.sync(() => element.close("done")),
        ),
      );
      expect(element.returnValue).toBe("done");
    }),
  );
});

describe("Dialog.cancels", () => {
  it.live("streams each cancel, preventing it when asked", () =>
    Effect.gen(function* () {
      const element = dialog();
      element.showModal();
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(Dialog.cancels(element, { preventDefault: true }), 2)),
        { startImmediately: true },
      );
      yield* settle;
      pressEscape(element);
      pressEscape(element);
      const events = yield* Fiber.join(fiber);
      expect(events.map((event) => event.defaultPrevented)).toStrictEqual([true, true]);
      expect(element.open).toBe(true);
    }),
  );

  it.live("leaves each cancel to the platform by default", () =>
    Effect.gen(function* () {
      const element = dialog();
      element.showModal();
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(Dialog.cancels(element), 1)),
        { startImmediately: true },
      );
      yield* settle;
      pressEscape(element);
      yield* Fiber.join(fiber);
      expect(element.open).toBe(false);
    }),
  );
});

describe("Dialog.dialogError", () => {
  it("builds a tagged error", () => {
    expect(Dialog.dialogError("show", "Failed", undefined)).toMatchObject({
      _tag: "DialogError",
      message: "show: Failed",
    });
  });
});
