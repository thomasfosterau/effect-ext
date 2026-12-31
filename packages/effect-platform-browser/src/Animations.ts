/**
 * The Web Animations API as effects: `animate` runs an animation to its end
 * and cancels it when interrupted, `play` keeps one for a scope, and
 * `settled` waits for whatever is already animating, CSS transitions and
 * animations included.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { reasonOf, settled as promiseSettled } from "./internal/dom.ts";
import * as MediaQuery from "./MediaQuery.ts";

/**
 * Why an animation failed.
 *
 * - `Unsupported` — the element has no `animate`.
 * - `Invalid` — keyframes or timing the browser refuses.
 * - `Cancelled` — something else cancelled it, such as another caller, or
 *   the element going out of the document.
 * - `InvalidState` — `commit` on an element that is not rendered, or on a
 *   pseudo-element.
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type AnimationErrorReason =
  | "Unsupported"
  | "Invalid"
  | "Cancelled"
  | "InvalidState"
  | "Failed";

/**
 * An animation that failed: `operation` is `"animate"`, `"finished"` or
 * `"commitStyles"`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Animations } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = (element: Element) =>
 *   Animations.animate(element, { opacity: [0, 1] }, 200).pipe(
 *     Effect.catchTag("AnimationError", (error) => Effect.log(error.reason)),
 *   )
 * if ("document" in globalThis) Effect.runPromise(program(document.body))
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class AnimationError extends Schema.TaggedError<
  AnimationError,
  { readonly brand: unique symbol }
>()("AnimationError", {
  operation: Schema.Literals(["animate", "finished", "commitStyles"]),
  reason: Schema.Literals(["Unsupported", "Invalid", "Cancelled", "InvalidState", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

/**
 * The slice of an `Element` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export type AnimatableLike = Pick<Element, "animate" | "getAnimations">;

/**
 * Keyframes, in either of the platform's shapes: a list of frames, or one
 * object of properties (`{ opacity: [0, 1] }`).
 *
 * @since 0.15.0
 * @category models
 */
export type Keyframes = Array<Keyframe> | PropertyIndexedKeyframes;

/**
 * What {@link animate} takes: the platform's timing options, and `commit`,
 * which writes the final style into the element's `style` attribute and
 * ends the animation. That keeps the end state without the cost of a
 * `fill` that holds the animation open for good.
 *
 * @since 0.15.0
 * @category models
 */
export interface AnimateOptions extends KeyframeAnimationOptions {
  readonly commit?: boolean;
}

/**
 * How {@link settled} looks for animations: with `subtree`, on the element's
 * descendants and pseudo-elements too.
 *
 * @since 0.15.0
 * @category models
 */
export interface SettledOptions {
  readonly subtree?: boolean;
}

const REJECTION_REASONS = {
  AbortError: "Cancelled",
  InvalidStateError: "InvalidState",
  NoModificationAllowedError: "InvalidState",
  TypeError: "Invalid",
} as const satisfies Record<string, AnimationErrorReason>;

const failure =
  (operation: AnimationError["operation"]) =>
  (cause: unknown): AnimationError => {
    const reason = reasonOf(cause, REJECTION_REASONS, "Failed");
    return new AnimationError({ operation, reason, cause, message: `${operation}: ${reason}` });
  };

const start = (
  element: AnimatableLike,
  keyframes: Keyframes,
  options?: number | KeyframeAnimationOptions,
): Effect.Effect<Animation, AnimationError> =>
  "animate" in element
    ? Effect.try({ try: () => element.animate(keyframes, options), catch: failure("animate") })
    : Effect.fail(
        new AnimationError({
          operation: "animate",
          reason: "Unsupported",
          message: "animate: Unsupported",
          cause: undefined,
        }),
      );

/**
 * Starts an animation and keeps it for the scope: closing the scope cancels
 * it, whether it is running, or finished and holding its `fill`. The
 * `Animation` is the platform's, for `pause`, `reverse` or `playbackRate`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Animations } from "@thomasfosterau/effect-platform-browser"
 *
 * const pulseWhile = <A, E, R>(element: Element, self: Effect.Effect<A, E, R>) =>
 *   Effect.scoped(
 *     Effect.andThen(
 *       Animations.play(element, { opacity: [1, 0.5, 1] }, { duration: 800, iterations: Infinity }),
 *       self,
 *     ),
 *   )
 * if ("document" in globalThis) Effect.runPromise(pulseWhile(document.body, Effect.sleep("1 second")))
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const play = (
  element: AnimatableLike,
  keyframes: Keyframes,
  options?: number | KeyframeAnimationOptions,
): Effect.Effect<Animation, AnimationError, Scope.Scope> =>
  Effect.acquireRelease(start(element, keyframes, options), (animation) =>
    Effect.sync(() => animation.cancel()),
  );

/** `fill` with the end state held, so that `commitStyles` has it to write. */
const holdingEnd = (fill?: FillMode): FillMode =>
  fill === "backwards" || fill === "both" ? "both" : "forwards";

/**
 * Animates an element and completes when the animation finishes.
 * Interrupting it cancels the animation, which puts the element back as it
 * was. With `commit`, the final style stays, inline.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Animations } from "@thomasfosterau/effect-platform-browser"
 *
 * const fadeOut = (element: Element) =>
 *   Effect.andThen(
 *     Animations.animate(element, { opacity: 0 }, { duration: 200, commit: true }),
 *     Effect.sync(() => element.remove()),
 *   )
 * if ("document" in globalThis) Effect.runPromise(fadeOut(document.body))
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const animate = (
  element: AnimatableLike,
  keyframes: Keyframes,
  options?: number | AnimateOptions,
): Effect.Effect<void, AnimationError> => {
  const { commit = false, ...timing } = Predicate.isNumber(options)
    ? { duration: options }
    : (options ?? {});
  return Effect.acquireUseRelease(
    start(element, keyframes, commit ? { ...timing, fill: holdingEnd(timing.fill) } : timing),
    (animation) =>
      Effect.andThen(
        Effect.tryPromise({ try: () => animation.finished, catch: failure("finished") }),
        commit
          ? Effect.try({ try: () => animation.commitStyles(), catch: failure("commitStyles") })
          : Effect.void,
      ),
    (animation, exit) =>
      Exit.isSuccess(exit) && !commit ? Effect.void : Effect.sync(() => animation.cancel()),
  );
};

/** Whether an animation ends by itself; one that repeats for ever does not. */
const ends = (animation: Animation): boolean =>
  animation.effect?.getComputedTiming().endTime !== Infinity;

/**
 * Waits until every animation now on `element` has finished or been
 * cancelled: CSS transitions, CSS animations and scripted ones. One that
 * repeats for ever is not waited for, nor is one that starts later.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Animations } from "@thomasfosterau/effect-platform-browser"
 *
 * // Let a closing panel's CSS transition play before removing it.
 * const close = (panel: Element) =>
 *   Effect.sync(() => panel.classList.add("closing")).pipe(
 *     Effect.andThen(Animations.settled(panel, { subtree: true })),
 *     Effect.andThen(Effect.sync(() => panel.remove())),
 *   )
 * console.log(typeof close) // "function"
 * ```
 *
 * @since 0.15.0
 * @category combinators
 */
export const settled = (
  element: AnimatableLike,
  options: SettledOptions = {},
): Effect.Effect<void> =>
  Effect.suspend(() =>
    Effect.forEach(
      Array.filter(element.getAnimations({ subtree: options.subtree ?? false }), ends),
      (animation) => promiseSettled(() => animation.finished),
      { concurrency: "unbounded", discard: true },
    ),
  );

/**
 * Whether the user asked for less motion, read now: to skip an animation,
 * or swap it for a fade. `MediaQuery.reducedMotion` follows it as it
 * changes.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Animations } from "@thomasfosterau/effect-platform-browser"
 * import { TestMediaQuery } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * Effect.runPromise(
 *   Effect.provide(Animations.prefersReducedMotion, TestMediaQuery.layer()),
 * ).then(console.log) // false
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const prefersReducedMotion: Effect.Effect<boolean, never, MediaQuery.MediaQuery> =
  MediaQuery.matches("(prefers-reduced-motion: reduce)");
