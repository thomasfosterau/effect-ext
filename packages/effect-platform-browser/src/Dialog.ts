/**
 * `<dialog>` as effects. `modal` shows a dialog modally until the user closes
 * it and answers with its `returnValue`, or `None` when they cancel; `show`
 * holds a non-modal dialog open for a scope. Interrupting either closes the
 * dialog, so no caller is left waiting on a `close` that never comes.
 *
 * @since 0.15.0
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import * as DomEvents from "./DomEvents.ts";
import { reasonOf } from "./internal/dom.ts";

/**
 * Why a dialog call failed.
 *
 * - `Unsupported` — the element has no `showModal` / `show` (a browser
 *   before `<dialog>`, or a stand-in element).
 * - `InvalidState` — the dialog cannot be shown that way: it is not in a
 *   document, or is already open the other way (`InvalidStateError`).
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type DialogErrorReason = "Unsupported" | "InvalidState" | "Failed";

/**
 * A dialog call that failed: `operation` names it (`"showModal"`, `"show"`).
 *
 * @example
 * ```ts
 * import { Dialog } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(Dialog.dialogError("showModal", "InvalidState", undefined).message)
 * // "showModal: InvalidState"
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class DialogError extends Schema.TaggedError<
  DialogError,
  { readonly brand: unique symbol }
>()("DialogError", {
  operation: Schema.String,
  reason: Schema.Literals(["Unsupported", "InvalidState", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

/**
 * The {@link DialogError} for `operation` failing with `reason`.
 *
 * @example
 * ```ts
 * import { Dialog } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(Dialog.dialogError("show", "Failed", undefined).reason) // "Failed"
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const dialogError = (
  operation: string,
  reason: DialogErrorReason,
  cause: unknown,
): DialogError => new DialogError({ operation, reason, cause, message: `${operation}: ${reason}` });

const tryDialog = (
  operation: "showModal" | "show",
  dialog: HTMLDialogElement,
): Effect.Effect<void, DialogError> =>
  Predicate.isFunction(dialog[operation])
    ? Effect.try({
        try: () => (operation === "showModal" ? dialog.showModal() : dialog.show()),
        catch: (cause) =>
          dialogError(
            operation,
            reasonOf(cause, { InvalidStateError: "InvalidState" }, "Failed"),
            cause,
          ),
      })
    : Effect.fail(dialogError(operation, "Unsupported", undefined));

/**
 * Whether an event is the dialog's own: a file input inside it fires a
 * `cancel` that bubbles.
 */
const isOwn =
  (dialog: HTMLDialogElement) =>
  (event: Event): boolean =>
    event.target === dialog;

/** Closes `dialog` if it is still open. */
const closeIfOpen = (dialog: HTMLDialogElement): Effect.Effect<void> =>
  Effect.sync(() => {
    if (dialog.open) dialog.close();
  });

/**
 * What {@link modal} takes. `closedBy` sets which user actions close the
 * dialog: `"any"` (Esc and a click outside), `"closerequest"` (Esc), or
 * `"none"`; the browser's default where omitted, or where the browser has no
 * `closedBy`.
 *
 * @since 0.15.0
 * @category models
 */
export interface ModalOptions {
  readonly closedBy?: "any" | "closerequest" | "none";
}

/**
 * Shows `dialog` modally and waits for it to close: `Some(returnValue)` when
 * it was closed (a `<form method="dialog">` button, `close(value)`,
 * `requestClose(value)`), `None` when it was cancelled (Esc, `requestClose()`
 * without a value, a click outside under `closedBy: "any"`). The return value is cleared first, so an
 * earlier answer never leaks into this one. Interrupting the wait closes the
 * dialog. Fails `InvalidState` for a dialog that is not in a document or is
 * open non-modally.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { Dialog } from "@thomasfosterau/effect-platform-browser"
 *
 * const confirmDelete = (dialog: HTMLDialogElement) =>
 *   Effect.map(Dialog.modal(dialog), (answer) => Option.contains(answer, "delete"))
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) {
 *   const dialog = document.createElement("dialog")
 *   dialog.innerHTML = `<form method="dialog"><button value="delete">Delete</button></form>`
 *   document.body.append(dialog)
 *   Effect.runPromise(confirmDelete(dialog)).then(console.log)
 * }
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const modal = (
  dialog: HTMLDialogElement,
  options?: ModalOptions,
): Effect.Effect<Option.Option<string>, DialogError> =>
  Effect.scoped(
    Effect.gen(function* () {
      // The latest `cancel`, read when `close` comes: by then every listener,
      // including ones added after this, has decided whether to prevent it.
      const lastCancel: Array<Event> = [];
      const onCancel = (event: Event): void => {
        if (isOwn(dialog)(event)) lastCancel.splice(0, 1, event);
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => dialog.addEventListener("cancel", onCancel)),
        () => Effect.sync(() => dialog.removeEventListener("cancel", onCancel)),
      );
      if (options?.closedBy !== undefined) dialog.closedBy = options.closedBy;
      dialog.returnValue = "";
      yield* Effect.acquireRelease(tryDialog("showModal", dialog), () => closeIfOpen(dialog));
      // `close` is queued, so one from just before this call can arrive while
      // the dialog is open again.
      yield* DomEvents.next(dialog, "close", { filter: () => !dialog.open });

      const cancelled =
        dialog.returnValue === "" && lastCancel.some((event) => !event.defaultPrevented);
      return cancelled ? Option.none<string>() : Option.some(dialog.returnValue);
    }),
  );

/**
 * Shows `dialog` non-modally for the life of the scope, closing it when the
 * scope closes if it is still open. Fails `InvalidState` for a dialog open
 * modally.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Dialog } from "@thomasfosterau/effect-platform-browser"
 *
 * const toast = (dialog: HTMLDialogElement) =>
 *   Effect.scoped(Effect.andThen(Dialog.show(dialog), Effect.sleep("3 seconds")))
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) {
 *   const dialog = document.createElement("dialog")
 *   dialog.textContent = "Saved"
 *   document.body.append(dialog)
 *   Effect.runPromise(toast(dialog))
 * }
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const show = (dialog: HTMLDialogElement): Effect.Effect<void, DialogError, Scope.Scope> =>
  Effect.acquireRelease(tryDialog("show", dialog), () => closeIfOpen(dialog));

/**
 * What {@link cancels} takes: `preventDefault` keeps the dialog open on each
 * cancel (as `closedBy: "none"` does for every request).
 *
 * @since 0.15.0
 * @category models
 */
export interface CancelOptions {
  readonly preventDefault?: boolean;
}

/**
 * Each `cancel` event `dialog` fires (Esc, `requestClose()`), from when the
 * stream starts. With `preventDefault`, each one is cancelled inside the
 * listener, so the dialog stays open and the caller decides (an "unsaved
 * changes" prompt).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Dialog } from "@thomasfosterau/effect-platform-browser"
 *
 * const guard = (dialog: HTMLDialogElement) =>
 *   Stream.runForEach(Dialog.cancels(dialog, { preventDefault: true }), () =>
 *     Effect.log("Save your changes first"),
 *   )
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runFork(guard(document.createElement("dialog")))
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const cancels = (dialog: HTMLDialogElement, options?: CancelOptions): Stream.Stream<Event> =>
  DomEvents.events(dialog, "cancel", {
    filter: isOwn(dialog),
    preventDefault: options?.preventDefault ?? false,
  });
