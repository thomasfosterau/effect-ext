/**
 * What the user drags out of, pastes into and copies from the page, as
 * typed values. A `DragEvent` or `ClipboardEvent` gives access to its data
 * only while it is dispatched, so each function here reads or fills it
 * inside the listener, before a stream's consumer sees anything. `FileDrop`
 * is the other end of a drag; `@effect/platform-browser`'s `Clipboard` reads
 * and writes the clipboard outside an event.
 *
 * @since 0.15.0
 */
import type * as PlatformAdapter from "@thomasfosterau/effect-platform-worker-shared/PlatformAdapter";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import { ambientClipboardItem } from "./internal/globals.ts";

/**
 * What a drag or a copy carries.
 *
 * - `text` — `text/plain`.
 * - `html` — `text/html`.
 * - `formats` — any other format, by media type (`text/uri-list`,
 *   `application/json`).
 * - `files` — files to hand over; browsers pass these within the page, but
 *   few give them to another app.
 * - `image` — what follows the pointer during a drag in place of the
 *   element's own picture, with the pointer at (`x`, `y`) in it. A copy
 *   ignores it.
 *
 * @since 0.15.0
 * @category models
 */
export interface DragData {
  readonly text?: string;
  readonly html?: string;
  readonly formats?: Readonly<Record<string, string>>;
  readonly files?: ReadonlyArray<File>;
  readonly image?: { readonly element: Element; readonly x: number; readonly y: number };
}

/**
 * What one paste carried. `text` or `html` is `None` where the clipboard
 * held no such format, or an empty one.
 *
 * @since 0.15.0
 * @category models
 */
export interface Pasted {
  readonly text: Option.Option<string>;
  readonly html: Option.Option<string>;
  readonly files: ReadonlyArray<File>;
}

/**
 * How {@link dragSource} offers its data: `effectAllowed` is what a drop
 * target may do with it (`"copy"`, `"move"`, `"copyMove"`, …); the browser
 * allows all of them when it is left out.
 *
 * @since 0.15.0
 * @category models
 */
export interface DragSourceOptions {
  readonly effectAllowed?: DataTransfer["effectAllowed"];
}

/**
 * How {@link pastes} listens: `preventDefault` stops the browser inserting
 * the content into the field or editable element it was pasted into.
 *
 * @since 0.15.0
 * @category models
 */
export interface PastesOptions {
  readonly preventDefault?: boolean;
}

const fill = (transfer: DataTransfer, data: DragData): void => {
  Array.forEach(Record.toEntries(data.formats ?? {}), ([type, value]) =>
    transfer.setData(type, value),
  );
  if (data.text !== undefined) transfer.setData("text/plain", data.text);
  if (data.html !== undefined) transfer.setData("text/html", data.html);
  Array.forEach(data.files ?? [], (file) => transfer.items.add(file));
};

/** `onEvent` on each of `types` for as long as the scope is open. */
const listening = (
  target: PlatformAdapter.EventTargetLike,
  types: ReadonlyArray<string>,
  onEvent: Parameters<PlatformAdapter.EventTargetLike["addEventListener"]>[1],
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => Array.forEach(types, (type) => target.addEventListener(type, onEvent))),
    () =>
      Effect.sync(() => Array.forEach(types, (type) => target.removeEventListener(type, onEvent))),
  );

/**
 * Makes `element` draggable until the scope closes, then puts its
 * `draggable` attribute back as it was. Each drag runs `data` once, inside
 * `dragstart`, so it must be synchronous: a drag whose `data` suspends or
 * dies is cancelled, and the cause logged. A drag that starts on something
 * inside `element` with a drag of its own (a link, an image) is left alone.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { DataTransfer } from "@thomasfosterau/effect-platform-browser"
 *
 * const card = (element: HTMLElement, id: string) =>
 *   DataTransfer.dragSource(
 *     element,
 *     Effect.succeed({ text: `Card ${id}`, formats: { "application/x-card": id } }),
 *     { effectAllowed: "move" },
 *   )
 * console.log(typeof card) // "function"
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const dragSource = <R = never>(
  element: HTMLElement,
  data: Effect.Effect<DragData, never, R>,
  options: DragSourceOptions = {},
): Effect.Effect<void, never, R | Scope.Scope> =>
  Effect.gen(function* () {
    const context = yield* Effect.context<R>();
    const onDragStart = (event: DragEvent): void => {
      const transfer = event.dataTransfer;
      if (transfer === null || event.target !== element) return;
      Exit.match(Effect.runSyncExitWith(context)(data), {
        onFailure: (cause) => {
          event.preventDefault();
          Effect.runForkWith(context)(Effect.logError("drag cancelled", cause));
        },
        onSuccess: (dragged) => {
          fill(transfer, dragged);
          if (options.effectAllowed !== undefined) transfer.effectAllowed = options.effectAllowed;
          if (dragged.image !== undefined) {
            transfer.setDragImage(dragged.image.element, dragged.image.x, dragged.image.y);
          }
        },
      });
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const previous = Option.fromNullOr(element.getAttribute("draggable"));
        element.setAttribute("draggable", "true");
        return previous;
      }),
      (previous) =>
        Effect.sync(() =>
          Option.match(previous, {
            onNone: () => element.removeAttribute("draggable"),
            onSome: (value) => element.setAttribute("draggable", value),
          }),
        ),
    );
    yield* listening(element, ["dragstart"], onDragStart);
  });

const readPaste = (event: ClipboardEvent): Pasted => {
  const transfer = Option.fromNullOr(event.clipboardData);
  const read = (type: string) =>
    Option.filter(
      Option.map(transfer, (data) => data.getData(type)),
      String.isNonEmpty,
    );
  return {
    text: read("text/plain"),
    html: read("text/html"),
    files: Option.match(transfer, {
      onNone: () => [],
      onSome: (data) => Array.fromIterable(data.files),
    }),
  };
};

/**
 * Every paste into `target` (an editable element, or the `document` for any
 * of them), in order.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { DataTransfer } from "@thomasfosterau/effect-platform-browser"
 *
 * const target = new EventTarget()
 * const program = Effect.gen(function* () {
 *   const fiber = yield* Effect.forkChild(Stream.runHead(DataTransfer.pastes(target)))
 *   yield* Effect.yieldNow
 *   const clipboardData = { getData: (type: string) => (type === "text/plain" ? "hi" : ""), files: [] }
 *   target.dispatchEvent(Object.assign(new Event("paste"), { clipboardData }))
 *   return yield* Fiber.join(fiber)
 * })
 * Effect.runPromise(program).then(console.log) // Some({ text: Some("hi"), html: None, files: [] })
 * ```
 *
 * @since 0.15.0
 * @category streams
 */
export const pastes = (
  target: PlatformAdapter.EventTargetLike,
  options: PastesOptions = {},
): Stream.Stream<Pasted> =>
  Stream.callback<Pasted>((queue) =>
    listening(target, ["paste"], (event: ClipboardEvent) => {
      if (options.preventDefault === true) event.preventDefault();
      Queue.offerUnsafe(queue, readPaste(event));
    }),
  );

/**
 * Puts what `write` returns on the clipboard for each `copy` and `cut` in
 * `target`, in place of the selection, and emits the events it answered.
 * `None` leaves the event to the browser. An answered `cut` removes nothing
 * by itself: delete the selection when `event.type` is `"cut"`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Option from "effect/Option"
 * import * as Stream from "effect/Stream"
 * import { DataTransfer } from "@thomasfosterau/effect-platform-browser"
 *
 * const target = new EventTarget()
 * const program = Effect.gen(function* () {
 *   const copied = DataTransfer.copies(target, () => Option.some({ text: "a citation" }))
 *   const fiber = yield* Effect.forkChild(Stream.runDrain(Stream.take(copied, 1)))
 *   yield* Effect.yieldNow
 *   const clipboardData = { setData: (type: string, value: string) => console.log(type, value) }
 *   target.dispatchEvent(Object.assign(new Event("copy"), { clipboardData }))
 *   yield* Fiber.join(fiber)
 * })
 * Effect.runPromise(program) // text/plain a citation
 * ```
 *
 * @since 0.15.0
 * @category streams
 */
export const copies = (
  target: PlatformAdapter.EventTargetLike,
  write: (event: ClipboardEvent) => Option.Option<DragData>,
): Stream.Stream<ClipboardEvent> =>
  Stream.callback<ClipboardEvent>((queue) =>
    listening(target, ["copy", "cut"], (event: ClipboardEvent) => {
      const transfer = event.clipboardData;
      if (transfer === null) return;
      Option.map(write(event), (data) => {
        fill(transfer, data);
        event.preventDefault();
        Queue.offerUnsafe(queue, event);
      });
    }),
  );

/**
 * Whether the async clipboard (`@effect/platform-browser`'s `Clipboard`)
 * can write a `ClipboardItem` of media type `type`; `false` where the
 * browser cannot say.
 *
 * @example
 * ```ts
 * import { DataTransfer } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(DataTransfer.clipboardSupports("image/png")) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category guards
 */
export const clipboardSupports = (type: string): boolean =>
  Option.exists(ambientClipboardItem(), (item) => item.supports(type));
