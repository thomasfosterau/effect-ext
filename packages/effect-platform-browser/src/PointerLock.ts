/**
 * The Pointer Lock API as an Effect service: hide the cursor and read raw
 * mouse movement for the lifetime of a `Scope`, as a game or a 3D view does.
 *
 * The user can always take the pointer back with Esc. That ends the lock and
 * {@link movements} without closing the scope, and {@link changes} reports
 * it.
 *
 * @since 0.15.0
 */
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { reasonOf, watch } from "./internal/dom.ts";
import { ambientDocument } from "./internal/globals.ts";

/**
 * The slice of an `Element` this module calls; every DOM `Element` satisfies
 * it. Older engines answer `undefined`, not a promise.
 *
 * @since 0.15.0
 * @category models
 */
export interface LockableElement extends Stream.EventListener<Event> {
  requestPointerLock?(options?: LockOptions): Promise<void> | undefined;
}

/**
 * The slice of `document` this module uses. `pointerLockElement` is `null`,
 * the platform's own spelling, while nothing holds the pointer.
 *
 * @since 0.15.0
 * @category models
 */
export interface PointerLockDocumentLike extends Stream.EventListener<any> {
  readonly pointerLockElement: LockableElement | null;
  exitPointerLock?(): void;
}

/**
 * How to lock: `unadjustedMovement` asks for movement without the system's
 * mouse acceleration, and fails `Unsupported` where the agent can't.
 *
 * @since 0.15.0
 * @category models
 */
export interface LockOptions {
  readonly unadjustedMovement?: boolean;
}

/**
 * How far the mouse moved since the last movement, in pixels.
 *
 * @since 0.15.0
 * @category models
 */
export interface Movement {
  readonly dx: number;
  readonly dy: number;
}

/**
 * Why the pointer was not locked.
 *
 * - `Unsupported` — the agent has no Pointer Lock (a phone), or can't do
 *   `unadjustedMovement`.
 * - `NotAllowed` — no user gesture, too soon after the user pressed Esc, or a
 *   sandboxed frame without `allow-pointer-lock`.
 * - `InvalidState` — the element is not in the document, another document has
 *   the pointer, or (in Firefox) the page does not have the focus.
 * - `Failed` — any other rejection; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type PointerLockErrorReason = "Unsupported" | "NotAllowed" | "InvalidState" | "Failed";

/**
 * A pointer lock that was not granted.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PointerLock } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.flip(Effect.scoped(PointerLock.make().lock(new EventTarget())))
 * Effect.runPromise(program).then((error) => console.log(error.reason)) // "Unsupported"
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class PointerLockError extends Schema.TaggedError<
  PointerLockError,
  { readonly brand: unique symbol }
>()("PointerLockError", {
  reason: Schema.Literals(["Unsupported", "NotAllowed", "InvalidState", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const failure = (reason: PointerLockErrorReason, cause: unknown): PointerLockError =>
  new PointerLockError({ reason, cause, message: `pointer lock: ${reason}` });

const REASONS = {
  NotAllowedError: "NotAllowed",
  SecurityError: "NotAllowed",
  NotSupportedError: "Unsupported",
  WrongDocumentError: "InvalidState",
  InUseAttributeError: "InvalidState",
} as const satisfies Record<string, PointerLockErrorReason>;

/**
 * The pointer lock service. Provide {@link layer} in a page, or
 * `TestPointerLock.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — whether the agent has the API.
 * - `changes` — the element holding the pointer now, then each change.
 * - `lock` — gives `element` the pointer until the scope closes.
 * - `movements` — each movement of a locked pointer, until it is unlocked.
 *
 * @since 0.15.0
 * @category services
 */
export class PointerLock extends Context.Service<
  PointerLock,
  {
    readonly supported: boolean;
    readonly changes: Stream.Stream<Option.Option<LockableElement>>;
    readonly lock: (
      element: LockableElement,
      options?: LockOptions,
    ) => Effect.Effect<void, PointerLockError, Scope.Scope>;
    readonly movements: Stream.Stream<Movement>;
  }
>()("@thomasfosterau/effect-platform-browser/PointerLock") {}

/** Asks for the pointer, and waits for the answer: the promise, or in older engines the events. */
const request = (
  document: PointerLockDocumentLike,
  ask: () => Promise<void> | undefined,
): Effect.Effect<void, PointerLockError> =>
  Effect.callback<void, PointerLockError>((resume) => {
    const answer = ask();
    if (answer !== undefined) {
      answer.then(
        () => resume(Effect.void),
        (cause: unknown) => resume(Effect.fail(failure(reasonOf(cause, REASONS, "Failed"), cause))),
      );
      return;
    }
    const settle = (outcome: Effect.Effect<void, PointerLockError>): void => {
      document.removeEventListener("pointerlockchange", onChange);
      document.removeEventListener("pointerlockerror", onError);
      resume(outcome);
    };
    const onChange = (): void => settle(Effect.void);
    const onError = (event: Event): void => settle(Effect.fail(failure("NotAllowed", event)));
    document.addEventListener("pointerlockchange", onChange);
    document.addEventListener("pointerlockerror", onError);
  });

const movementsOf = (document: PointerLockDocumentLike): Stream.Stream<Movement> =>
  Stream.callback<Movement>((queue: Queue.Queue<Movement, Cause.Done>) => {
    const onMove = ({ movementX, movementY }: MouseEvent): void => {
      Queue.offerUnsafe(queue, { dx: movementX, dy: movementY });
    };
    const onChange = (): void => {
      if (document.pointerLockElement === null) Queue.endUnsafe(queue);
    };
    return Effect.acquireRelease(
      Effect.sync(() => {
        document.addEventListener("mousemove", onMove);
        document.addEventListener("pointerlockchange", onChange);
        onChange();
      }),
      () =>
        Effect.sync(() => {
          document.removeEventListener("mousemove", onMove);
          document.removeEventListener("pointerlockchange", onChange);
        }),
    );
  });

/**
 * Builds the {@link PointerLock} service over a document; without one, or
 * with one that can't lock, `lock` fails `Unsupported`. {@link layer} passes
 * the ambient `document`.
 *
 * @example
 * ```ts
 * import { PointerLock } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(PointerLock.make().supported) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (document?: PointerLockDocumentLike): PointerLock["Service"] => {
  const exit = document?.exitPointerLock?.bind(document);
  if (document === undefined || exit === undefined) {
    return PointerLock.of({
      supported: false,
      changes: Stream.make(Option.none()),
      lock: () => Effect.fail(failure("Unsupported", undefined)),
      movements: Stream.empty,
    });
  }
  return PointerLock.of({
    supported: true,
    changes: watch(
      document,
      ["pointerlockchange"],
      () => Option.fromNullOr(document.pointerLockElement),
      Option.makeEquivalence(Object.is),
    ),
    lock: (element, options) =>
      Effect.fromNullishOr(element.requestPointerLock?.bind(element)).pipe(
        Effect.mapError((cause) => failure("Unsupported", cause)),
        Effect.flatMap((ask) =>
          Effect.acquireRelease(
            request(document, () => ask(options)),
            // The user may have taken it back, or a later request moved it.
            () =>
              Effect.sync(() => {
                if (document.pointerLockElement === element) exit();
              }),
          ),
        ),
      ),
    movements: movementsOf(document),
  });
};

/**
 * The {@link PointerLock} service over the ambient `document`; reports
 * `supported: false` where there is none, or it can't lock the pointer.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PointerLock } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = PointerLock.PointerLock.useSync((pointer) => pointer.supported)
 * Effect.runPromise(Effect.provide(program, PointerLock.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<PointerLock> = Layer.sync(PointerLock, () =>
  make(Option.getOrUndefined(ambientDocument())),
);

/**
 * The element holding the pointer now, then each change, including the user
 * pressing Esc.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { PointerLock } from "@thomasfosterau/effect-platform-browser"
 * import { TestPointerLock } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Stream.runCollect(Stream.take(PointerLock.changes, 1))
 * Effect.runPromise(Effect.provide(program, TestPointerLock.layer())).then(console.log) // [None]
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const changes: Stream.Stream<
  Option.Option<LockableElement>,
  never,
  PointerLock
> = Stream.unwrap(PointerLock.useSync((pointer) => pointer.changes));

/**
 * Gives `element` the pointer until the scope closes: the cursor is hidden,
 * and every mouse event goes to it. Call it from a click handler. Closing the
 * scope gives the pointer back only if `element` still has it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { PointerLock } from "@thomasfosterau/effect-platform-browser"
 * import { TestPointerLock } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestPointerLock.Control
 *   yield* PointerLock.lock(control.element())
 *   return Option.isSome(yield* control.locked)
 * })
 * Effect.runPromise(Effect.provide(Effect.scoped(program), TestPointerLock.layer())).then(console.log)
 * // true
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const lock = (
  element: LockableElement,
  options?: LockOptions,
): Effect.Effect<void, PointerLockError, PointerLock | Scope.Scope> =>
  PointerLock.use((pointer) => pointer.lock(element, options));

/**
 * Each movement of the locked pointer, however far it goes. Ends when the
 * pointer is unlocked, as Esc does; at once if it is not locked.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { PointerLock } from "@thomasfosterau/effect-platform-browser"
 * import { TestPointerLock } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestPointerLock.Control
 *   yield* PointerLock.lock(control.element())
 *   const moves = yield* Effect.forkChild(Stream.runCollect(PointerLock.movements), {
 *     startImmediately: true,
 *   })
 *   yield* control.move(3, -1)
 *   yield* control.escape
 *   return yield* Fiber.join(moves)
 * })
 * Effect.runPromise(Effect.provide(Effect.scoped(program), TestPointerLock.layer())).then(console.log)
 * // [{ dx: 3, dy: -1 }]
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const movements: Stream.Stream<Movement, never, PointerLock> = Stream.unwrap(
  PointerLock.useSync((pointer) => pointer.movements),
);
