/**
 * A pointer a test moves and takes back, for code that uses `PointerLock`:
 * {@link layer} provides the real adapter over an in-memory document, plus
 * {@link Control}.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  type LockableElement,
  type LockOptions,
  make as makePointerLock,
  PointerLock,
} from "../PointerLock.ts";

/**
 * How the agent behaves. `supported: false` removes the API; `promises:
 * false` makes it answer a request with events alone, as older browsers do.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly promises?: boolean;
}

/**
 * Drives the pointer.
 *
 * - `element` — makes an element that can take it.
 * - `locked` — the element that has it.
 * - `move` — moves the mouse.
 * - `escape` — takes the pointer back, as the user's Esc does.
 * - `refuseNext` — refuses the next lock with a `DOMException` of this name.
 * - `requests` — the options of every request so far.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly element: () => LockableElement;
    readonly locked: Effect.Effect<Option.Option<LockableElement>>;
    readonly move: (dx: number, dy: number) => Effect.Effect<void>;
    readonly escape: Effect.Effect<void>;
    readonly refuseNext: (name: string) => Effect.Effect<void>;
    readonly requests: Effect.Effect<ReadonlyArray<LockOptions>>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/PointerLockControl") {}

/**
 * What {@link make} builds: the service over the in-memory double, and the
 * {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly pointerLock: PointerLock["Service"];
  readonly control: Control["Service"];
}

/** The document, as far as the pointer goes. */
class TestDocument extends EventTarget {
  pointerLockElement: LockableElement | null = null;
  give(element: LockableElement | null): void {
    this.pointerLockElement = element;
    this.dispatchEvent(new Event("pointerlockchange"));
  }
  exitPointerLock(): void {
    this.give(null);
  }
}

/**
 * Builds an in-memory document: the `PointerLock` service over it, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestPointerLock } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { pointerLock, control } = TestPointerLock.make()
 * const program = Effect.andThen(control.refuseNext("NotAllowedError"), pointerLock.lock(control.element()))
 * Effect.runPromise(Effect.flip(Effect.scoped(program))).then((error) =>
 *   console.log(error.reason), // "NotAllowed"
 * )
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const { supported = true, promises = true } = options ?? {};
  const document = new TestDocument();
  const refusals: Array<string> = [];
  const requests: Array<LockOptions> = [];

  const withPromise = (element: LockableElement): Promise<void> =>
    Option.match(Option.fromUndefinedOr(refusals.shift()), {
      onNone: () => {
        document.give(element);
        return Promise.resolve();
      },
      onSome: (name) => Promise.reject(new DOMException("Refused", name)),
    });
  const withEvents = (element: LockableElement): void =>
    Option.match(Option.fromUndefinedOr(refusals.shift()), {
      onNone: () => document.give(element),
      onSome: () => {
        document.dispatchEvent(new Event("pointerlockerror"));
      },
    });

  class TestElement extends EventTarget {
    requestPointerLock(init?: LockOptions): Promise<void> | undefined {
      requests.push(init ?? {});
      if (promises) return withPromise(this);
      queueMicrotask(() => withEvents(this));
      return undefined;
    }
  }

  return {
    pointerLock: makePointerLock(supported ? document : undefined),
    control: Control.of({
      element: () => new TestElement(),
      locked: Effect.sync(() => Option.fromNullOr(document.pointerLockElement)),
      move: (movementX, movementY) =>
        Effect.sync(() => {
          document.dispatchEvent(Object.assign(new Event("mousemove"), { movementX, movementY }));
        }),
      escape: Effect.sync(() => document.exitPointerLock()),
      refuseNext: (name) =>
        Effect.sync(() => {
          refusals.push(name);
        }),
      requests: Effect.sync(() => [...requests]),
    }),
  };
};

/**
 * Provides `PointerLock` over an in-memory document, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PointerLock } from "@thomasfosterau/effect-platform-browser"
 * import { TestPointerLock } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = PointerLock.PointerLock.useSync((pointer) => pointer.supported)
 * Effect.runPromise(Effect.provide(program, TestPointerLock.layer())).then(console.log) // true
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<PointerLock | Control> =>
  Layer.syncContext(() => {
    const { pointerLock, control } = make(options);
    return Context.make(PointerLock, pointerLock).pipe(Context.add(Control, control));
  });
