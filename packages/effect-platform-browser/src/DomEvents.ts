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
import * as Array from "effect/Array";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as PlatformAdapter from "@thomasfosterau/effect-platform-worker-shared/PlatformAdapter";
import * as Frames from "./Frames.ts";
import { listen, once } from "./internal/events.ts";
import { ambientCustomEvent } from "./internal/globals.ts";

/**
 * Anything with `addEventListener` and `removeEventListener`: every DOM
 * `EventTarget`, and a double's.
 *
 * @since 0.2.0
 * @category models
 */
export type EventTargetLike = PlatformAdapter.EventTargetLike;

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
export type EventOptions<E> = PlatformAdapter.EventOptions<E>;

/**
 * How {@link events} buffers between the listener and a slow consumer.
 *
 * - `"unbounded"` (the default) — every event, in order: right for clicks
 *   and key presses.
 * - `{ sliding: n }` — the latest `n`; older ones are dropped. For
 *   `pointermove`, `scroll` or `resize` at 120 Hz when the consumer only
 *   cares about where things are now. For at most one per frame, pipe the
 *   stream through {@link perFrame}.
 *
 * @since 0.3.0
 * @category models
 */
export type EventBuffer = "unbounded" | { readonly sliding: number };

/**
 * {@link EventOptions}, plus how {@link events} buffers.
 *
 * @since 0.3.0
 * @category models
 */
export interface StreamEventOptions<E> extends EventOptions<E> {
  readonly buffer?: EventBuffer;
}

/**
 * Every `type` event `target` fires, from the moment the stream starts, in
 * order. Nothing is dropped unless `options.buffer` says so: an event stream
 * is not a reading, and a slow consumer sees each one. Never ends on its own; take what you need, or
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
  options?: StreamEventOptions<EventOf<T, K>>,
): Stream.Stream<EventOf<T, K>> => {
  const stream = listen<EventOf<T, K> & Event>(target, type, options);
  const buffer = options?.buffer ?? "unbounded";
  return buffer === "unbounded"
    ? stream
    : Stream.buffer(stream, { capacity: Math.max(1, buffer.sliding), strategy: "sliding" });
};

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

/**
 * At most one element per animation frame: the latest `self` produced since
 * the last frame, delivered on the next one. Coalesces a high-rate stream
 * (`pointermove`, `scroll`) for a consumer that renders once a frame. Ends
 * after delivering the last element once `self` ends; fails with `self`'s
 * error, or `FramesError` where the context has no animation frames.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { DomEvents } from "@thomasfosterau/effect-platform-browser"
 * import { TestFrames } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestFrames.Control
 *   const fiber = yield* Effect.forkChild(Stream.runCollect(DomEvents.perFrame(Stream.make(1, 2, 3))))
 *   yield* Effect.yieldNow
 *   yield* control.frame()
 *   return yield* Fiber.join(fiber)
 * })
 * Effect.runPromise(Effect.provide(program, TestFrames.layer())).then((latest) =>
 *   assert.deepStrictEqual(latest, [3]),
 * )
 * ```
 *
 * @since 0.3.0
 * @category combinators
 */
export const perFrame = <A, E, R>(
  self: Stream.Stream<A, E, R>,
): Stream.Stream<A, E | Frames.FramesError, R | Frames.Frames> =>
  Stream.callback<A, E | Frames.FramesError, R | Frames.Frames>((out) =>
    Effect.gen(function* () {
      const frames = yield* Frames.Frames;
      const latest = yield* Queue.sliding<A, E | Cause.Done>(1);
      yield* Effect.forkScoped(Stream.runIntoQueue(self, latest));
      yield* Effect.catchCause(
        Effect.forever(
          Effect.gen(function* () {
            const first = yield* Queue.take(latest);
            yield* frames.next;
            const value = Option.getOrElse(yield* Queue.poll(latest), () => first);
            yield* Queue.offer(out, value);
          }),
        ),
        (cause) => Queue.failCause(out, cause),
      );
    }),
  );

/** The slice of an `Element` delegation calls on an event's target. */
interface ClosestLike {
  closest(selector: string): Element | null;
}

const hasClosest = (target: unknown): target is ClosestLike =>
  Predicate.hasProperty(target, "closest") && Predicate.isFunction(target.closest);

const closestIn = (root: Node, target: unknown, selector: string): Option.Option<Element> =>
  hasClosest(target)
    ? Option.filter(Option.fromNullOr(target.closest(selector)), (element) =>
        root.contains(element),
      )
    : Option.none();

/**
 * An event {@link delegate} took, and the element matching the selector
 * that it happened inside.
 *
 * @since 0.3.0
 * @category models
 */
export interface Delegated<E> {
  readonly event: E;
  readonly element: Element;
}

/**
 * Event delegation: one listener on `root` for every `type` event whose
 * target is inside an element matching `selector` (nearest ancestor first,
 * `closest`), within `root`. Elements added under `root` later are covered
 * too. `options.filter` sees only matching events, and `preventDefault` /
 * `stopPropagation` apply only to them.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { DomEvents } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.gen(function* () {
 *   const list = document.createElement("ul")
 *   list.innerHTML = `<li data-id="a"><button>a</button></li>`
 *   return DomEvents.delegate(list, "li", "click").pipe(Stream.map(({ element }) => element.getAttribute("data-id")))
 * })
 * if ("document" in globalThis) Effect.runPromise(program)
 * ```
 *
 * @since 0.3.0
 * @category constructors
 */
export const delegate = <K extends keyof HTMLElementEventMap>(
  root: Node,
  selector: string,
  type: K,
  options?: EventOptions<HTMLElementEventMap[K]>,
): Stream.Stream<Delegated<HTMLElementEventMap[K]>> => delegated(root, selector, type, options);

const delegated = <E extends Event>(
  root: Node,
  selector: string,
  type: string,
  options: EventOptions<E> = {},
): Stream.Stream<Delegated<E>> => {
  const target: EventTargetLike = root;
  return Stream.callback<Delegated<E>>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        // The element is found while the event is dispatched: by the time a
        // consumer reads it, the tree may have changed.
        const onEvent = (event: E): void =>
          Option.match(closestIn(root, event.target, selector), {
            onNone: () => undefined,
            onSome: (element) => {
              if (options.filter !== undefined && !options.filter(event)) return;
              if (options.preventDefault === true) event.preventDefault();
              if (options.stopPropagation === true) event.stopPropagation();
              Queue.offerUnsafe(queue, { event, element });
            },
          });
        target.addEventListener(type, onEvent, {
          capture: options.capture ?? false,
          passive: options.passive ?? false,
        });
        return onEvent;
      }),
      (onEvent) =>
        Effect.sync(() =>
          target.removeEventListener(type, onEvent, { capture: options.capture ?? false }),
        ),
    ),
  );
};

/**
 * A custom event type whose `detail` is described by a schema: what
 * {@link dispatch} encodes and {@link custom} decodes.
 *
 * @since 0.3.0
 * @category models
 */
export interface CustomEventType<A, I> {
  readonly type: string;
  readonly detail: Schema.Codec<A, I>;
}

/**
 * Declares a {@link CustomEventType}.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { DomEvents } from "@thomasfosterau/effect-platform-browser"
 *
 * const selected = DomEvents.customEvent("item-selected", Schema.Struct({ id: Schema.String }))
 * console.log(selected.type) // "item-selected"
 * ```
 *
 * @since 0.3.0
 * @category constructors
 */
export const customEvent = <A, I>(
  type: string,
  detail: Schema.Codec<A, I>,
): CustomEventType<A, I> => ({ type, detail });

/**
 * Encodes `detail` with the event's schema and dispatches a `CustomEvent`
 * carrying it at `target`. Succeeds with `dispatchEvent`'s result: `false`
 * when a cancelable event was cancelled. The `CustomEvent` constructor is
 * read when the effect runs.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { DomEvents } from "@thomasfosterau/effect-platform-browser"
 *
 * const ping = DomEvents.customEvent("ping", Schema.NumberFromString)
 * const target = new EventTarget()
 * target.addEventListener("ping", (event) => console.log((event as CustomEvent).detail)) // "42"
 * Effect.runPromise(DomEvents.dispatch(target, ping, 42))
 * ```
 *
 * @since 0.3.0
 * @category constructors
 */
export const dispatch = <A, I>(
  target: EventTarget,
  event: CustomEventType<A, I>,
  detail: A,
  init?: {
    readonly bubbles?: boolean;
    readonly composed?: boolean;
    readonly cancelable?: boolean;
  },
): Effect.Effect<boolean, Schema.SchemaError> =>
  Effect.flatMap(Schema.encodeEffect(event.detail)(detail), (encoded) =>
    Option.match(ambientCustomEvent(), {
      onNone: () => Effect.die(new globalThis.Error("DomEvents.dispatch: no CustomEvent here")),
      onSome: (CustomEvent) =>
        Effect.sync(() =>
          target.dispatchEvent(new CustomEvent(event.type, { ...init, detail: encoded })),
        ),
    }),
  );

/**
 * Every `event` `target` fires, its `detail` decoded with the event's
 * schema. A detail that does not decode (another sender's shape) is dropped
 * with a warning log, never failing the stream.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Schema from "effect/Schema"
 * import * as Stream from "effect/Stream"
 * import { DomEvents } from "@thomasfosterau/effect-platform-browser"
 *
 * const ping = DomEvents.customEvent("ping", Schema.NumberFromString)
 * const target = new EventTarget()
 * const program = Effect.gen(function* () {
 *   const fiber = yield* Effect.forkChild(Stream.runCollect(Stream.take(DomEvents.custom(target, ping), 1)))
 *   yield* Effect.yieldNow
 *   yield* DomEvents.dispatch(target, ping, 42)
 *   return yield* Fiber.join(fiber)
 * })
 * Effect.runPromise(program).then(console.log) // [42]
 * ```
 *
 * @since 0.3.0
 * @category constructors
 */
export const custom = <A, I>(
  target: EventTargetLike,
  event: CustomEventType<A, I>,
): Stream.Stream<A> => {
  const decode = Schema.decodeUnknownEffect(event.detail);
  return listen<Event>(target, event.type).pipe(
    Stream.mapEffect((raw) =>
      Effect.result(decode(Predicate.hasProperty(raw, "detail") ? raw.detail : undefined)),
    ),
    Stream.tap((result) =>
      Result.isFailure(result)
        ? Effect.logWarning(
            `custom event '${event.type}': dropped a detail`,
            result.failure.message,
          )
        : Effect.void,
    ),
    Stream.filterMap(identity),
  );
};

/**
 * A point in a {@link drags} gesture: where the pointer is, in client
 * coordinates, how far it has moved since the press, and the event.
 *
 * @since 0.3.0
 * @category models
 */
export interface DragPoint {
  readonly x: number;
  readonly y: number;
  readonly dx: number;
  readonly dy: number;
  readonly event: PointerEvent;
}

/**
 * The slice of an `Element` {@link drags} calls.
 *
 * @since 0.3.0
 * @category models
 */
export interface DragTargetLike extends EventTargetLike {
  setPointerCapture(pointerId: number): void;
  releasePointerCapture(pointerId: number): void;
  hasPointerCapture(pointerId: number): boolean;
}

/**
 * Pointer drags on `element`: one inner stream per press of `button`
 * (default `0`, the primary button), starting with the press itself and
 * following the pointer under pointer capture (so it keeps arriving outside
 * the element), ending on that pointer's `pointerup` or `pointercancel`.
 * The listeners are attached when the outer stream starts, so a consumer
 * that subscribes to a gesture late sees all of it. Ending or interrupting
 * an inner stream before the pointer is released releases the capture.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { DomEvents } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.gen(function* () {
 *   const handle = document.createElement("div")
 *   return DomEvents.drags(handle).pipe(
 *     Stream.switchMap((gesture) => gesture),
 *     Stream.map(({ dx, dy }) => `translate(${dx}px, ${dy}px)`),
 *   )
 * })
 * if ("document" in globalThis) Effect.runPromise(program)
 * ```
 *
 * @since 0.3.0
 * @category constructors
 */
export const drags = (
  element: DragTargetLike,
  options?: { readonly button?: number },
): Stream.Stream<Stream.Stream<DragPoint>> =>
  Stream.callback<Stream.Stream<DragPoint>>((outer) =>
    Effect.gen(function* () {
      const button = options?.button ?? 0;
      // Pressed pointers, kept by the listener itself until `pointerup` or
      // `pointercancel`: capture is taken while the browser dispatches the
      // `pointerdown`, as the platform expects.
      const pressed = MutableHashSet.empty<number>();
      const active = MutableHashMap.empty<number, Gesture>();
      const finish = (pointerId: number, gesture: Gesture) =>
        Effect.sync(() =>
          Option.match(MutableHashMap.get(active, pointerId), {
            onNone: () => undefined,
            onSome: (current) => {
              if (current !== gesture) return;
              MutableHashMap.remove(active, pointerId);
              releaseCapture(element, pointerId);
            },
          }),
        );
      const start = (event: PointerEvent): Effect.Effect<void> =>
        Effect.gen(function* () {
          const gesture: Gesture = {
            queue: yield* Queue.unbounded<DragPoint, Cause.Done>(),
            start: { x: event.clientX, y: event.clientY },
          };
          MutableHashMap.set(active, event.pointerId, gesture);
          yield* Queue.offer(gesture.queue, pointOf(event, gesture.start));
          yield* Queue.offer(
            outer,
            Stream.fromQueue(gesture.queue).pipe(Stream.ensuring(finish(event.pointerId, gesture))),
          );
        });
      const route = (event: PointerEvent): Effect.Effect<void> =>
        event.type === "pointerdown"
          ? start(event)
          : Option.match(MutableHashMap.get(active, event.pointerId), {
              onNone: () => Effect.void,
              onSome: (gesture) =>
                event.type === "pointermove"
                  ? Queue.offer(gesture.queue, pointOf(event, gesture.start))
                  : Effect.andThen(
                      Effect.sync(() => MutableHashMap.remove(active, event.pointerId)),
                      Queue.end(gesture.queue),
                    ),
            });
      const pending = yield* Queue.unbounded<PointerEvent>();
      const onEvent = (event: PointerEvent): void => {
        const id = event.pointerId;
        if (event.type === "pointerdown") {
          if (event.button !== button || MutableHashSet.has(pressed, id)) return;
          MutableHashSet.add(pressed, id);
          element.setPointerCapture(id);
        } else if (!MutableHashSet.has(pressed, id)) return;
        else if (event.type !== "pointermove") MutableHashSet.remove(pressed, id);
        Queue.offerUnsafe(pending, event);
      };
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          Array.forEach(POINTER_TYPES, (type) => element.addEventListener(type, onEvent)),
        ),
        () =>
          Effect.sync(() => {
            Array.forEach(POINTER_TYPES, (type) => element.removeEventListener(type, onEvent));
            Array.forEach(Array.fromIterable(pressed), (id) => releaseCapture(element, id));
          }),
      );
      yield* Effect.forkScoped(Effect.forever(Effect.flatMap(Queue.take(pending), route)));
    }),
  );

interface Gesture {
  readonly queue: Queue.Queue<DragPoint, Cause.Done>;
  readonly start: { readonly x: number; readonly y: number };
}

/** Releases `pointerId`'s capture if `element` still holds it (the browser may have taken it back). */
const releaseCapture = (element: DragTargetLike, pointerId: number): void => {
  if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
};

const POINTER_TYPES = ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const;

const pointOf = (event: PointerEvent, start: Gesture["start"]): DragPoint => ({
  x: event.clientX,
  y: event.clientY,
  dx: event.clientX - start.x,
  dy: event.clientY - start.y,
  event,
});
