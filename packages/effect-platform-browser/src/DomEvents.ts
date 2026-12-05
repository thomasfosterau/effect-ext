/**
 * DOM events as Effect values: every event a target fires as a `Stream`,
 * or the next one as an `Effect`. The listener is attached when the stream
 * starts (or the effect runs) and removed when it ends or is interrupted.
 *
 * The event's type follows the target: `events(window, "resize")` is a
 * stream of `UIEvent`, `events(button, "click")` of `PointerEvent`. A target
 * or type the DOM lib has no map for gives `Event`.
 *
 * @since 0.2.0
 */
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";
import { listen, once } from "./internal/events.ts";

/**
 * Anything with `addEventListener` and `removeEventListener`: every DOM
 * `EventTarget`, and a double's.
 *
 * @since 0.2.0
 * @category models
 */
export type EventTargetLike = Stream.EventListener<any>;

/**
 * The DOM lib's event map for a target: `WindowEventMap` for a `Window`,
 * `DocumentEventMap` for a `Document`, `HTMLElementEventMap` for an
 * `HTMLElement`, and so on; an empty map for a target it has none for.
 *
 * @since 0.2.0
 * @category models
 */
export type EventMapOf<T> = T extends Window
  ? WindowEventMap
  : T extends Document
    ? DocumentEventMap
    : T extends HTMLMediaElement
      ? HTMLMediaElementEventMap
      : T extends HTMLElement
        ? HTMLElementEventMap
        : T extends SVGElement
          ? SVGElementEventMap
          : T extends Element
            ? ElementEventMap
            : T extends MediaQueryList
              ? MediaQueryListEventMap
              : T extends AbortSignal
                ? AbortSignalEventMap
                : NoEventMap;

/**
 * The event map of a target the DOM lib has none for: no entries, so every
 * type gives `Event`.
 *
 * @since 0.2.0
 * @category models
 */
export interface NoEventMap {}

/**
 * The event `target` fires for `type`: its event map's entry, or `Event`
 * where the map has none.
 *
 * @since 0.2.0
 * @category models
 */
export type EventOf<T, K extends string> = K extends keyof EventMapOf<T> ? EventMapOf<T>[K] : Event;

/**
 * The event types `target` has a map entry for, for completion; any other
 * string is accepted too (a custom event).
 *
 * @since 0.2.0
 * @category models
 */
export type EventTypeOf<T> = (keyof EventMapOf<T> & string) | (string & Record<never, never>);

/**
 * How to listen.
 *
 * - `capture` — listen in the capture phase.
 * - `passive` — promise the browser never to cancel the event, so it can
 *   scroll without waiting; `preventDefault` has no effect then.
 * - `filter` — which events to take; the others are left alone (neither
 *   emitted nor cancelled). Runs inside the listener, synchronously.
 * - `preventDefault` / `stopPropagation` — call it on each event taken,
 *   inside the listener. A stream's consumer runs later, after the browser
 *   has acted on the event, so cancelling it there is too late: say so here.
 *
 * @since 0.2.0
 * @category models
 */
export interface EventOptions<E> {
  readonly capture?: boolean;
  readonly passive?: boolean;
  readonly filter?: (event: E) => boolean;
  readonly preventDefault?: boolean;
  readonly stopPropagation?: boolean;
}

/**
 * Every `type` event `target` fires, from the moment the stream starts, in
 * order. Nothing is dropped: an event stream is not a reading, and a slow
 * consumer sees each one. Never ends on its own; take what you need, or
 * interrupt it, and the listener is removed.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { DomEvents } from "@thomasfosterau/effect-platform-browser"
 *
 * const target = new EventTarget()
 * const program = Effect.gen(function* () {
 *   const fiber = yield* Effect.forkChild(Stream.runCollect(Stream.take(DomEvents.events(target, "ping"), 2)))
 *   yield* Effect.yieldNow
 *   target.dispatchEvent(new Event("ping"))
 *   target.dispatchEvent(new Event("ping"))
 *   return (yield* Fiber.join(fiber)).map((event) => event.type)
 * })
 * Effect.runPromise(program).then(console.log) // ["ping", "ping"]
 * ```
 *
 * @since 0.2.0
 * @category constructors
 */
export const events = <T extends EventTargetLike, K extends EventTypeOf<T>>(
  target: T,
  type: K,
  options?: EventOptions<EventOf<T, K>>,
): Stream.Stream<EventOf<T, K>> => listen<EventOf<T, K> & Event>(target, type, options);

/**
 * Waits for the next `type` event `target` fires (that `options.filter`
 * takes), then removes the listener. Interrupting the wait removes it too.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { DomEvents } from "@thomasfosterau/effect-platform-browser"
 *
 * const target = new EventTarget()
 * setTimeout(() => target.dispatchEvent(new Event("ready")), 0)
 * Effect.runPromise(DomEvents.next(target, "ready")).then((event) => console.log(event.type)) // "ready"
 * ```
 *
 * @since 0.2.0
 * @category constructors
 */
export const next = <T extends EventTargetLike, K extends EventTypeOf<T>>(
  target: T,
  type: K,
  options?: EventOptions<EventOf<T, K>>,
): Effect.Effect<EventOf<T, K>> => once<EventOf<T, K> & Event>(target, type, options);
