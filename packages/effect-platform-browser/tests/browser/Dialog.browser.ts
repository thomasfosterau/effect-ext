import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { userEvent } from "vite-plus/test/browser/context";
import { Dialog } from "@thomasfosterau/effect-platform-browser";
import { dialog, dialogContract } from "../contract/Dialog.contract.ts";

dialogContract("browser");

const pressEscape = Effect.tryPromise({
  try: () => userEvent.keyboard("{Escape}"),
  catch: (cause) => Dialog.dialogError("keyboard", "Failed", cause),
});

describe("Dialog in the browser", () => {
  it.live("Esc cancels a modal dialog", () =>
    Effect.gen(function* () {
      const element = yield* dialog;
      const fiber = yield* Effect.forkChild(Dialog.modal(element), { startImmediately: true });
      yield* Effect.sleep("10 millis");
      yield* pressEscape;
      expect(yield* Fiber.join(fiber)).toStrictEqual(Option.none());
    }),
  );

  it.live("a form's dialog button answers with its value", () =>
    Effect.gen(function* () {
      const element = yield* dialog;
      element.innerHTML = `<form method="dialog"><button value="keep">Keep</button></form>`;
      const fiber = yield* Effect.forkChild(Dialog.modal(element), { startImmediately: true });
      yield* Effect.sleep("10 millis");
      element.querySelector("button")?.click();
      expect(yield* Fiber.join(fiber)).toStrictEqual(Option.some("keep"));
    }),
  );

  it.live("requestClose with a value answers it", () =>
    Effect.gen(function* () {
      const element = yield* dialog;
      const fiber = yield* Effect.forkChild(Dialog.modal(element), { startImmediately: true });
      yield* Effect.sleep("10 millis");
      element.requestClose("asked");
      expect(yield* Fiber.join(fiber)).toStrictEqual(Option.some("asked"));
    }),
  );

  it.live("cancels with preventDefault keeps the dialog open on Esc", () =>
    Effect.gen(function* () {
      const element = yield* dialog;
      const fiber = yield* Effect.forkChild(Dialog.modal(element), { startImmediately: true });
      yield* Effect.forkChild(Stream.runDrain(Dialog.cancels(element, { preventDefault: true })), {
        startImmediately: true,
      });
      yield* Effect.sleep("10 millis");
      yield* pressEscape;
      yield* Effect.sleep("10 millis");
      expect(element.open).toBe(true);
      element.close("saved");
      expect(yield* Fiber.join(fiber)).toStrictEqual(Option.some("saved"));
    }),
  );

  it.live("modal fails InvalidState for a dialog out of the document", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Dialog.modal(document.createElement("dialog")));
      expect(error.reason).toBe("InvalidState");
    }),
  );
});
