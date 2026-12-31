/**
 * The Popover API as effects. `open` shows a popover for the life of a scope
 * and hides it afterwards only if this call showed it and it is still
 * showing; `toggles` is its `toggle` events in order; `whileOpen` runs an
 * effect while it shows. A browser without the API (Firefox before 125,
 * Safari before 17) fails `Unsupported`.
 *
 * @since 0.15.0
 */
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as DomEvents from "./DomEvents.ts";
import { reasonOf } from "./internal/dom.ts";

/**
 * Why a popover call failed.
 *
 * - `Unsupported` — the browser has no Popover API.
 * - `InvalidState` — the element has no `popover` attribute
 *   (`NotSupportedError`), or is not in a document (`InvalidStateError`).
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type PopoverErrorReason = "Unsupported" | "InvalidState" | "Failed";

/**
 * A popover call that failed: `operation` names it (`"showPopover"`,
 * `"hidePopover"`).
 *
 * @example
 * ```ts
 * import { Popover } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(Popover.popoverError("showPopover", "Unsupported", undefined).message)
 * // "showPopover: Unsupported"
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class PopoverError extends Schema.TaggedError<
  PopoverError,
  { readonly brand: unique symbol }
>()("PopoverError", {
  operation: Schema.String,
  reason: Schema.Literals(["Unsupported", "InvalidState", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

/**
 * The {@link PopoverError} for `operation` failing with `reason`.
 *
 * @example
 * ```ts
 * import { Popover } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(Popover.popoverError("hidePopover", "Failed", undefined).reason) // "Failed"
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const popoverError = (
  operation: string,
  reason: PopoverErrorReason,
  cause: unknown,
): PopoverError =>
  new PopoverError({ operation, reason, cause, message: `${operation}: ${reason}` });

const isSupported = (element: HTMLElement): boolean => "showPopover" in element;

const tryPopover = <A>(operation: string, run: () => A): Effect.Effect<A, PopoverError> =>
  Effect.try({
    try: run,
    catch: (cause) =>
      popoverError(
        operation,
        reasonOf(
          cause,
          { InvalidStateError: "InvalidState", NotSupportedError: "InvalidState" },
          "Failed",
        ),
        cause,
      ),
  });

const showing = (element: HTMLElement): boolean => element.matches(":popover-open");

/**
 * Whether `element` is showing as a popover now; `false` where the browser
 * has no Popover API.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Popover } from "@thomasfosterau/effect-platform-browser"
 *
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) {
 *   Effect.runPromise(Popover.isOpen(document.body)).then(console.log) // false
 * }
 * ```
 *
 * @since 0.15.0
 * @category getters
 */
export const isOpen = (element: HTMLElement): Effect.Effect<boolean> =>
  Effect.sync(() => isSupported(element) && showing(element));

/**
 * What {@link open} takes: `source`, the element that opened the popover
 * (its invoker, for focus return and anchor positioning), where the browser
 * accepts one.
 *
 * @since 0.15.0
 * @category models
 */
export interface OpenOptions {
  readonly source?: HTMLElement;
}

/**
 * Shows `element` as a popover for the life of the scope. When the scope
 * closes it is hidden only if this call showed it and it is still showing:
 * one the user light-dismissed, or one that was already open, is left alone.
 * Fails `InvalidState` for an element without a `popover` attribute or out
 * of the document, and `Unsupported` without the API.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Popover } from "@thomasfosterau/effect-platform-browser"
 *
 * const hint = (element: HTMLElement) =>
 *   Effect.scoped(Effect.andThen(Popover.open(element), Effect.sleep("2 seconds")))
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) {
 *   const element = document.createElement("div")
 *   element.popover = "manual"
 *   element.textContent = "Saved"
 *   document.body.append(element)
 *   Effect.runPromise(hint(element))
 * }
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const open = (
  element: HTMLElement,
  options?: OpenOptions,
): Effect.Effect<void, PopoverError, Scope.Scope> =>
  Effect.suspend(() => {
    if (!isSupported(element)) {
      return Effect.fail(popoverError("showPopover", "Unsupported", undefined));
    }
    if (showing(element)) return Effect.void;
    const source = options?.source;
    return Effect.acquireRelease(
      tryPopover("showPopover", () =>
        source === undefined ? element.showPopover() : element.showPopover({ source }),
      ),
      () =>
        Effect.sync(() => {
          if (showing(element)) element.hidePopover();
        }),
    );
  });

/**
 * A popover's state, `"open"` or `"closed"`.
 *
 * @since 0.15.0
 * @category models
 */
export type State = "open" | "closed";

/**
 * One `toggle` event: the state the popover left and the one it entered.
 *
 * @since 0.15.0
 * @category models
 */
export interface Toggle {
  readonly oldState: State;
  readonly newState: State;
}

const stateOf = (value: unknown): State => (value === "open" ? "open" : "closed");

/** The `ToggleEvent` fields, read structurally: a plain `Event` has neither. */
const toggleOf = (event: Event): Toggle => ({
  oldState: stateOf(Predicate.hasProperty(event, "oldState") ? event.oldState : undefined),
  newState: stateOf(Predicate.hasProperty(event, "newState") ? event.newState : undefined),
});

/**
 * Each `toggle` event `element` fires, from when the stream starts, in the
 * platform's order. The platform fires `toggle` after the change, and
 * coalesces a quick open-then-close into one event from the first old state
 * to the last new one. Empty where the browser has no Popover API.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Popover } from "@thomasfosterau/effect-platform-browser"
 *
 * const logToggles = (element: HTMLElement) =>
 *   Stream.runForEach(Popover.toggles(element), (toggle) => Effect.log(toggle.newState))
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runFork(logToggles(document.createElement("div")))
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const toggles = (element: HTMLElement): Stream.Stream<Toggle> =>
  isSupported(element) ? Stream.map(DomEvents.events(element, "toggle"), toggleOf) : Stream.empty;

/**
 * Runs `self` once `element` shows as a popover, and returns `None`,
 * interrupting `self`, if it is hidden first. Waits for it to open when it
 * is not open yet; returns `None` at once where the browser has no Popover
 * API.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Popover } from "@thomasfosterau/effect-platform-browser"
 *
 * // Search as the user types, only while the results popover is open.
 * const search = (results: HTMLElement) =>
 *   Effect.never.pipe(Popover.whileOpen(results))
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runFork(search(document.createElement("div")))
 * ```
 *
 * @since 0.15.0
 * @category combinators
 */
export const whileOpen: {
  (
    element: HTMLElement,
  ): <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<Option.Option<A>, E, R>;
  <A, E, R>(
    self: Effect.Effect<A, E, R>,
    element: HTMLElement,
  ): Effect.Effect<Option.Option<A>, E, R>;
} = dual(
  2,
  <A, E, R>(
    self: Effect.Effect<A, E, R>,
    element: HTMLElement,
  ): Effect.Effect<Option.Option<A>, E, R> => {
    if (!isSupported(element)) return Effect.succeedNone;
    const until = (state: State) =>
      DomEvents.next(element, "toggle", { filter: (event) => toggleOf(event).newState === state });
    return Effect.gen(function* () {
      if (!showing(element)) yield* until("open");
      return yield* Effect.raceFirst(
        Effect.asSome(self),
        Effect.as(until("closed"), Option.none<A>()),
      );
    });
  },
);
