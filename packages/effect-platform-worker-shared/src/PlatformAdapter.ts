/**
 * The plumbing every platform adapter in the `effect-platform-*` packages is
 * built on, for wrapping an API they do not cover in the same house style:
 * mapping a `DOMException` onto a reason, a promise-returning call that
 * aborts on interruption, a reading as a deduplicated change stream, event
 * listeners and observers as streams, and an ambient global as an `Option`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { PlatformAdapter } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * // The slice of `navigator` the adapter calls.
 * interface VibrateLike {
 *   vibrate(pattern: number | ReadonlyArray<number>): boolean
 * }
 *
 * // `make` takes the slice; a missing API degrades to an `Unsupported` failure.
 * const make = (navigator: Option.Option<VibrateLike>) => ({
 *   supported: Option.isSome(navigator),
 *   vibrate: (pattern: number | ReadonlyArray<number>) =>
 *     Option.match(navigator, {
 *       onNone: () => Effect.fail("Unsupported" as const),
 *       onSome: (self) =>
 *         Effect.suspend(() => (self.vibrate(pattern) ? Effect.void : Effect.fail("Refused" as const))),
 *     }),
 * })
 *
 * // A live layer reads the global when it is built, never at import.
 * const live = make(
 *   PlatformAdapter.ambient((global): VibrateLike | undefined =>
 *     "navigator" in global && "vibrate" in global.navigator ? (global.navigator as VibrateLike) : undefined,
 *   ),
 * )
 * Effect.runPromise(Effect.flip(live.vibrate(200))).then(console.log) // "Unsupported" under Node
 * ```
 *
 * Unstable: its shape may change in a minor release while more adapters
 * move onto it.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

/**
 * Anything with `addEventListener` and `removeEventListener`: every DOM
 * `EventTarget`, a worker's global, and a double's stand-in.
 *
 * @since 0.1.0
 * @category models
 */
export type EventTargetLike = Stream.EventListener<any>;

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
 * @since 0.1.0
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
 * Maps a rejection's `DOMException` name onto a reason through `table`;
 * `fallback` for every other name, or a rejection with none. The name is
 * read structurally: a `DOMException` from another realm fails
 * `instanceof`, and a `TypeError` or `RangeError` maps by its name too.
 *
 * @example
 * ```ts
 * import { PlatformAdapter } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const reason = PlatformAdapter.reasonOf(
 *   new DOMException("denied", "NotAllowedError"),
 *   { NotAllowedError: "NotAllowed" },
 *   "Failed",
 * )
 * console.log(reason) // "NotAllowed"
 * ```
 *
 * @since 0.1.0
 * @category errors
 */
export const reasonOf = <Reason extends string>(
  cause: unknown,
  table: Readonly<Partial<Record<string, Reason>>>,
  fallback: Reason,
): Reason =>
  Predicate.hasProperty(cause, "name") && Predicate.isString(cause.name)
    ? (table[cause.name] ?? fallback)
    : fallback;

/**
 * Runs a promise-returning platform call, handing it an `AbortSignal` that
 * aborts when the effect is interrupted, and maps a rejection (or a throw)
 * onto `error(reason, cause)` through {@link reasonOf}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PlatformAdapter } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const program = PlatformAdapter.tryPlatform(
 *   () => Promise.reject(new DOMException("gone", "NotFoundError")),
 *   { NotFoundError: "NotFound" },
 *   "Failed",
 *   (reason) => reason,
 * )
 * Effect.runPromise(Effect.flip(program)).then(console.log) // "NotFound"
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const tryPlatform = <A, Reason extends string, E>(
  run: (signal: AbortSignal) => PromiseLike<A>,
  table: Readonly<Partial<Record<string, Reason>>>,
  fallback: Reason,
  error: (reason: Reason, cause: unknown) => E,
): Effect.Effect<A, E> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => error(reasonOf(cause, table, fallback), cause),
  });

/**
 * A stream of `read()`: its current value first, then a fresh read each time
 * `target` fires one of `types`, with consecutive equal reads dropped.
 *
 * The listeners are attached before the first read, so a change that lands
 * between subscribing and reading is never lost (the read already sees it).
 * The buffer slides: a slow consumer sees the latest state, never a backlog
 * of stale ones.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { PlatformAdapter } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const target = new EventTarget()
 * const program = Stream.runCollect(Stream.take(PlatformAdapter.watch(target, ["change"], () => 1), 1))
 * Effect.runPromise(program).then(console.log) // [1]
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const watch = <A>(
  target: EventTargetLike,
  types: ReadonlyArray<string>,
  read: () => A,
  isEquivalent: (self: A, that: A) => boolean = Object.is,
): Stream.Stream<A> =>
  Stream.callback<A>(
    (queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const onEvent = (): void => {
            Queue.offerUnsafe(queue, read());
          };
          Array.forEach(types, (type) => target.addEventListener(type, onEvent));
          Queue.offerUnsafe(queue, read());
          return onEvent;
        }),
        (onEvent) =>
          Effect.sync(() =>
            Array.forEach(types, (type) => target.removeEventListener(type, onEvent)),
          ),
      ),
    { bufferSize: 16, strategy: "sliding" },
  ).pipe(Stream.changesWith(isEquivalent));

const listener =
  <E extends Event>(options: EventOptions<E>, emit: (event: E) => void) =>
  (event: E): void => {
    if (options.filter !== undefined && !options.filter(event)) return;
    if (options.preventDefault === true) event.preventDefault();
    if (options.stopPropagation === true) event.stopPropagation();
    emit(event);
  };

const addOptions = (options: EventOptions<never>) => ({
  capture: options.capture ?? false,
  passive: options.passive ?? false,
});

const removeOptions = (options: EventOptions<never>) => ({
  capture: options.capture ?? false,
});

/**
 * Every `type` event `target` fires while the stream runs, in order and
 * lossless. The listener is attached when the stream starts and removed when
 * it ends or is interrupted.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { PlatformAdapter } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const target = new EventTarget()
 * const program = Effect.gen(function* () {
 *   const fiber = yield* Effect.forkChild(Stream.runCollect(Stream.take(PlatformAdapter.listen(target, "ping"), 1)))
 *   yield* Effect.yieldNow
 *   target.dispatchEvent(new Event("ping"))
 *   return (yield* Fiber.join(fiber)).map((event) => event.type)
 * })
 * Effect.runPromise(program).then(console.log) // ["ping"]
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const listen = <E extends Event>(
  target: EventTargetLike,
  type: string,
  options: EventOptions<E> = {},
): Stream.Stream<E> =>
  Stream.callback<E>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const onEvent = listener(options, (event: E) => {
          Queue.offerUnsafe(queue, event);
        });
        target.addEventListener(type, onEvent, addOptions(options));
        return onEvent;
      }),
      (onEvent) =>
        Effect.sync(() => target.removeEventListener(type, onEvent, removeOptions(options))),
    ),
  );

/**
 * The next `type` event `target` fires that `options.filter` takes; the
 * listener is removed then, or when the wait is interrupted.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PlatformAdapter } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const target = new EventTarget()
 * setTimeout(() => target.dispatchEvent(new Event("ready")), 0)
 * Effect.runPromise(PlatformAdapter.once(target, "ready")).then((event) => console.log(event.type)) // "ready"
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const once = <E extends Event>(
  target: EventTargetLike,
  type: string,
  options: EventOptions<E> = {},
): Effect.Effect<E> =>
  Effect.callback<E>((resume) => {
    const remove = (): void => target.removeEventListener(type, onEvent, removeOptions(options));
    const onEvent = listener(options, (event: E) => {
      remove();
      resume(Effect.succeed(event));
    });
    target.addEventListener(type, onEvent, addOptions(options));
    return Effect.sync(remove);
  });

/**
 * What {@link observer} needs back from `start`: the observer it built, so
 * it can disconnect it.
 *
 * @since 0.1.0
 * @category models
 */
export interface Disconnectable {
  disconnect(): void;
}

/**
 * The "construct with a callback, observe, disconnect" shape of the
 * platform's observers (`IntersectionObserver`, `ResizeObserver`,
 * `MutationObserver`, `PerformanceObserver`, `ReportingObserver`,
 * `PressureObserver`) as a stream of each delivered batch.
 *
 * Each subscription calls `start` once, with the callback to hand the
 * observer's constructor, and disconnects what it returns when the stream
 * ends. A throw from `start` (an observer refusing its options) fails the
 * stream with `onError(cause)`. Batches are lossless and in order.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { PlatformAdapter } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const batches = PlatformAdapter.observer<number, never>(
 *   (deliver) => {
 *     queueMicrotask(() => deliver([1, 2]))
 *     return { disconnect: () => console.log("disconnected") }
 *   },
 *   (cause) => { throw cause },
 * )
 * Effect.runPromise(Stream.runCollect(Stream.take(batches, 1))).then(console.log) // [[1, 2]]
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const observer = <Entry, E>(
  start: (deliver: (entries: ReadonlyArray<Entry>) => void) => Disconnectable,
  onError: (cause: unknown) => E,
): Stream.Stream<ReadonlyArray<Entry>, E> =>
  Stream.callback<ReadonlyArray<Entry>, E>((queue) =>
    Effect.acquireRelease(
      Effect.try({
        try: () =>
          start((entries) => {
            Queue.offerUnsafe(queue, entries);
          }),
        catch: onError,
      }),
      (self) => Effect.sync(() => self.disconnect()),
    ).pipe(Effect.catch((error) => Queue.fail(queue, error))),
  );

/**
 * Reads an ambient platform object off `globalThis`: `Option.none()` when
 * `read` gives `undefined`, or throws (a getter that refuses in an
 * opaque origin). Call it inside a live layer's build, never at import.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import { PlatformAdapter } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const performance = PlatformAdapter.ambient((global) => global.performance)
 * console.log(Option.isSome(performance)) // true
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const ambient = <A>(read: (global: typeof globalThis) => A | undefined): Option.Option<A> =>
  Option.flatMap(Option.liftThrowable(read)(globalThis), Option.fromUndefinedOr);

/**
 * An `AbortSignal` that aborts when the current scope closes: for a platform
 * call that takes a `signal` and should stop when its owner goes away.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PlatformAdapter } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const program = Effect.gen(function* () {
 *   const signal = yield* Effect.scoped(PlatformAdapter.signalOf)
 *   return signal.aborted
 * })
 * Effect.runPromise(program).then(console.log) // true
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const signalOf: Effect.Effect<AbortSignal, never, Scope.Scope> = Effect.map(
  Effect.acquireRelease(
    Effect.sync(() => new AbortController()),
    (controller) => Effect.sync(() => controller.abort()),
  ),
  (controller) => controller.signal,
);
