/**
 * The listener plumbing behind `DomEvents` and every service's `events`:
 * one listener per subscription, applying the caller's filter and
 * cancellation inside the platform's dispatch, removed when the
 * subscription ends.
 */
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { EventOptions, EventTargetLike } from "../DomEvents.ts";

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

/** Every `type` event `target` fires while the stream runs, unbuffered-lossless. */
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

/** The next `type` event `target` fires that `options.filter` takes. */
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
