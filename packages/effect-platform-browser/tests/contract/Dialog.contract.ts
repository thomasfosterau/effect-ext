/**
 * What `Dialog` promises over a `<dialog>`: under happy-dom, and in each
 * browser. Every case builds its own dialog.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { Dialog } from "@thomasfosterau/effect-platform-browser";

/** A dialog in the document until the case's scope closes. */
export const dialog = Effect.acquireRelease(
  Effect.sync(() => {
    const element = document.createElement("dialog");
    document.body.append(element);
    return element;
  }),
  (element) => Effect.sync(() => element.remove()),
);

/** A close request, as Esc makes one: `requestClose` where there is one. */
const requestClose = (element: HTMLDialogElement): void => {
  if ("requestClose" in HTMLDialogElement.prototype) return element.requestClose();
  if (element.dispatchEvent(new Event("cancel", { cancelable: true }))) element.close();
};

/** Registers the `Dialog` contract cases. */
export const dialogContract = (label: string): void => {
  describe(`Dialog contract (${label})`, () => {
    it.live("modal answers the return value it was closed with", () =>
      Effect.gen(function* () {
        const element = yield* dialog;
        const fiber = yield* Effect.forkChild(Dialog.modal(element), { startImmediately: true });
        yield* Effect.sleep("10 millis");
        expect(element.open).toBe(true);
        element.close("delete");
        expect(yield* Fiber.join(fiber)).toStrictEqual(Option.some("delete"));
      }),
    );

    it.live("modal answers None for a close request", () =>
      Effect.gen(function* () {
        const element = yield* dialog;
        const fiber = yield* Effect.forkChild(Dialog.modal(element), { startImmediately: true });
        yield* Effect.sleep("10 millis");
        requestClose(element);
        expect(yield* Fiber.join(fiber)).toStrictEqual(Option.none());
        expect(element.open).toBe(false);
      }),
    );

    it.live("interrupting modal closes the dialog", () =>
      Effect.gen(function* () {
        const element = yield* dialog;
        const fiber = yield* Effect.forkChild(Dialog.modal(element), { startImmediately: true });
        yield* Effect.sleep("10 millis");
        yield* Fiber.interrupt(fiber);
        expect(element.open).toBe(false);
      }),
    );

    it.live("show holds a dialog open for the scope", () =>
      Effect.gen(function* () {
        const element = yield* dialog;
        yield* Effect.scoped(
          Effect.andThen(
            Dialog.show(element),
            Effect.sync(() => expect(element.open).toBe(true)),
          ),
        );
        expect(element.open).toBe(false);
      }),
    );
  });
};
