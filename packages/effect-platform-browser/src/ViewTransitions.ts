/**
 * View transitions as effects. `transition` runs an effect as the update of
 * `document.startViewTransition`, so the browser animates from the page
 * before it to the page after it; where the browser has no view transitions
 * the effect just runs. `reveals` and `swaps` are the transitions between
 * two documents (`@view-transition { navigation: auto }`).
 *
 * @since 0.15.0
 */
import type * as PlatformAdapter from "@thomasfosterau/effect-platform-worker-shared/PlatformAdapter";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { identity } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { reasonOf, settled } from "./internal/dom.ts";
import { ambientViewTransitions } from "./internal/globals.ts";

/**
 * The slice of a `ViewTransition` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface ViewTransitionLike {
  readonly ready: Promise<void>;
  readonly finished: Promise<void>;
  readonly updateCallbackDone: Promise<void>;
  readonly types?: Iterable<string>;
  skipTransition(): void;
}

/**
 * The update `startViewTransition` calls.
 *
 * @since 0.15.0
 * @category models
 */
export type UpdateCallback = () => Promise<void>;

/**
 * What {@link make} reads: the document that starts transitions, and the
 * window that fires `pagereveal` and `pageswap`. A document without
 * `startViewTransition` runs each update unanimated.
 *
 * @since 0.15.0
 * @category models
 */
export interface ViewTransitionsEnvironment {
  readonly document: {
    startViewTransition?(
      update: UpdateCallback | { update: UpdateCallback; types: Array<string> },
    ): ViewTransitionLike;
  };
  readonly window: PlatformAdapter.EventTargetLike;
}

/**
 * Why a transition did not animate.
 *
 * - `Skipped` — a newer transition, or `skipTransition`, cut it short.
 * - `InvalidState` — the page is hidden, or two elements share a
 *   `view-transition-name`.
 * - `TimedOut` — the update took too long (about four seconds), so the browser
 *   gave up on the animation.
 * - `Failed` — anything else, such as an update that failed; `cause` carries
 *   it.
 *
 * @since 0.15.0
 * @category errors
 */
export type ViewTransitionErrorReason = "Skipped" | "InvalidState" | "TimedOut" | "Failed";

/**
 * A view transition that could not start, or did not animate.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ViewTransitions } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = ViewTransitions.ViewTransitions.use((transitions) => transitions.ready).pipe(
 *   Effect.catchTag("ViewTransitionError", (error) => Effect.log(`not animated: ${error.reason}`)),
 * )
 * Effect.runPromise(Effect.provide(program, ViewTransitions.layer))
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class ViewTransitionError extends Schema.TaggedError<
  ViewTransitionError,
  { readonly brand: unique symbol }
>()("ViewTransitionError", {
  reason: Schema.Literals(["Skipped", "InvalidState", "TimedOut", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

/**
 * How a transition runs: `types` name it, for CSS to match with
 * `:active-view-transition-type(…)`. A browser that has view transitions but
 * not types runs it without them.
 *
 * @since 0.15.0
 * @category models
 */
export interface TransitionOptions {
  readonly types?: ReadonlyArray<string>;
}

/**
 * A transition that revealed this page, coming from another document.
 *
 * @since 0.15.0
 * @category models
 */
export interface Reveal {
  readonly types: ReadonlyArray<string>;
}

/**
 * A transition that will swap this page for another document: `to` is where
 * it is going, `None` when that is another origin.
 *
 * @since 0.15.0
 * @category models
 */
export interface Swap {
  readonly types: ReadonlyArray<string>;
  readonly to: Option.Option<URL>;
}

/**
 * The view-transitions service. Provide {@link layer} in a page. It has no
 * `BrowserTesting` double: under Node or a DOM without the API, the live
 * layer runs each update unanimated.
 *
 * - `supported` — whether updates are animated.
 * - `transition` — runs `update` once, inside a transition, and gives its
 *   result as soon as the page has changed; the animation plays on. If
 *   `update` fails the transition is abandoned and this fails with its
 *   error. Interrupting it interrupts `update` and skips the animation. Keep
 *   `update` short: the page is frozen while it runs, so fetch first.
 * - `ready` — completes when the latest `transition` starts to animate, and
 *   fails when it does not. Without one, completes at once.
 * - `finished` — completes when the latest `transition` has ended, animated
 *   or not.
 * - `reveals` / `swaps` — cross-document transitions into and out of this
 *   page. `pagereveal` fires before the page's first frame, so only a stream
 *   started by then sees the first one.
 *
 * @since 0.15.0
 * @category services
 */
export class ViewTransitions extends Context.Service<
  ViewTransitions,
  {
    readonly supported: boolean;
    readonly transition: <A, E, R>(
      update: Effect.Effect<A, E, R>,
      options?: TransitionOptions,
    ) => Effect.Effect<A, E | ViewTransitionError, R>;
    readonly ready: Effect.Effect<void, ViewTransitionError>;
    readonly finished: Effect.Effect<void>;
    readonly reveals: Stream.Stream<Reveal>;
    readonly swaps: Stream.Stream<Swap>;
  }
>()("@thomasfosterau/effect-platform-browser/ViewTransitions") {}

const REJECTION_REASONS = {
  AbortError: "Skipped",
  InvalidStateError: "InvalidState",
  TimeoutError: "TimedOut",
} as const satisfies Record<string, ViewTransitionErrorReason>;

const transitionError = (cause: unknown): ViewTransitionError => {
  const reason = reasonOf(cause, REJECTION_REASONS, "Failed");
  return new ViewTransitionError({ reason, cause, message: `view transition: ${reason}` });
};

const typesOf = (transition: ViewTransitionLike): ReadonlyArray<string> =>
  Array.fromIterable(transition.types ?? []);

/** What `read` makes of each `type` event that has a transition, read inside the event. */
const crossDocument = <K extends "pagereveal" | "pageswap", A>(
  window: PlatformAdapter.EventTargetLike,
  type: K,
  read: (transition: ViewTransitionLike, event: WindowEventMap[K]) => A,
): Stream.Stream<A> =>
  Stream.callback<A>((queue) => {
    const onEvent = (event: WindowEventMap[K]): void => {
      if (event.viewTransition === null) return;
      Queue.offerUnsafe(queue, read(event.viewTransition, event));
    };
    return Effect.acquireRelease(
      Effect.sync(() => window.addEventListener(type, onEvent)),
      () => Effect.sync(() => window.removeEventListener(type, onEvent)),
    );
  });

type StartViewTransition = (
  update: UpdateCallback | { update: UpdateCallback; types: Array<string> },
) => ViewTransitionLike;

/** Starts a transition, without its types in a browser that takes only a callback (a `TypeError`). */
const startWith = (
  start: StartViewTransition,
  update: UpdateCallback,
  types: ReadonlyArray<string>,
): Result.Result<ViewTransitionLike, ViewTransitionError> => {
  const attempt = (argument: Parameters<StartViewTransition>[0]) =>
    Result.try({ try: () => start(argument), catch: identity });
  return (
    Array.isReadonlyArrayNonEmpty(types)
      ? Result.orElse(attempt({ update, types: Array.copy(types) }), (cause) =>
          cause instanceof TypeError ? attempt(update) : Result.fail(cause),
        )
      : attempt(update)
  ).pipe(Result.mapError(transitionError));
};

/** Marks a promise's rejection handled: `transition` and `ready` report it. */
const ignoreRejection = (promise: Promise<void>): void => {
  promise.catch(() => undefined);
};

const animated = (
  start: StartViewTransition,
): Pick<ViewTransitions["Service"], "transition" | "ready" | "finished"> => {
  const state = { latest: Option.none<ViewTransitionLike>() };
  const transition = <A, E, R>(update: Effect.Effect<A, E, R>, options: TransitionOptions = {}) =>
    Effect.contextWith((context: Context.Context<R>) =>
      Effect.callback<A, E | ViewTransitionError, R>((resume, signal) => {
        const running = { update: Promise.resolve() };
        const onUpdate = (): Promise<void> => {
          const exit = Effect.runPromiseExitWith(context)(update, { signal });
          running.update = exit.then(() => undefined);
          return exit.then((ended) => {
            resume(ended);
            return Exit.isSuccess(ended) ? undefined : Promise.reject(Cause.squash(ended.cause));
          });
        };
        return Result.match(startWith(start, onUpdate, options.types ?? []), {
          onFailure: (error) => {
            resume(Effect.fail(error));
            return Effect.void;
          },
          onSuccess: (started) => {
            state.latest = Option.some(started);
            Array.forEach(
              [started.updateCallbackDone, started.ready, started.finished],
              ignoreRejection,
            );
            // Interrupted: `signal` has interrupted the update, so wait for its finalizers.
            return Effect.suspend(() => {
              started.skipTransition();
              return settled(() => running.update);
            });
          },
        });
      }),
    );
  return {
    transition,
    ready: Effect.suspend(() =>
      Option.match(state.latest, {
        onNone: () => Effect.void,
        onSome: ({ ready }) => Effect.tryPromise({ try: () => ready, catch: transitionError }),
      }),
    ),
    finished: Effect.suspend(() =>
      Option.match(state.latest, {
        onNone: () => Effect.void,
        onSome: ({ finished }) => settled(() => finished),
      }),
    ),
  };
};

/** Whether `document` has view transitions. */
const startsTransitions = (
  document: ViewTransitionsEnvironment["document"],
): document is Required<ViewTransitionsEnvironment["document"]> =>
  "startViewTransition" in document;

/** Runs each update as it is, in a browser that cannot animate it. */
const unanimated: Pick<ViewTransitions["Service"], "transition" | "ready" | "finished"> = {
  transition: identity,
  ready: Effect.void,
  finished: Effect.void,
};

/**
 * Builds the {@link ViewTransitions} service over a document and its window;
 * without them, or without `startViewTransition`, the service that runs each
 * update unanimated. {@link layer} passes the ambient ones.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ViewTransitions } from "@thomasfosterau/effect-platform-browser"
 *
 * const transitions = ViewTransitions.make()
 * Effect.runPromise(transitions.transition(Effect.succeed("rendered"))).then(console.log) // "rendered"
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (environment?: ViewTransitionsEnvironment): ViewTransitions["Service"] => {
  if (environment === undefined) {
    return ViewTransitions.of({
      supported: false,
      ...unanimated,
      reveals: Stream.empty,
      swaps: Stream.empty,
    });
  }
  const { document, window } = environment;
  const start = Option.map(
    Option.liftPredicate(document, startsTransitions),
    (starter): StartViewTransition =>
      (update) =>
        starter.startViewTransition(update),
  );
  return ViewTransitions.of({
    supported: Option.isSome(start),
    ...Option.match(start, { onNone: () => unanimated, onSome: animated }),
    reveals: crossDocument(window, "pagereveal", (transition) => ({ types: typesOf(transition) })),
    swaps: crossDocument(window, "pageswap", (transition, event) => ({
      types: typesOf(transition),
      to: Option.flatMap(
        Option.fromNullishOr(event.activation?.entry.url),
        Option.liftThrowable((href) => new URL(href)),
      ),
    })),
  });
};

/**
 * The {@link ViewTransitions} service over the ambient `document` and window;
 * runs each update unanimated where there is no document or no API.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ViewTransitions } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = ViewTransitions.ViewTransitions.use((transitions) =>
 *   Effect.succeed(transitions.supported),
 * )
 * Effect.runPromise(Effect.provide(program, ViewTransitions.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<ViewTransitions> = Layer.sync(ViewTransitions, () =>
  make(Option.getOrUndefined(ambientViewTransitions())),
);

/**
 * Runs `self`, which changes the page, inside a view transition.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ViewTransitions } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.sync(() => "rendered").pipe(
 *   ViewTransitions.withViewTransition({ types: ["forward"] }),
 * )
 * Effect.runPromise(Effect.provide(program, ViewTransitions.layer)).then(console.log) // "rendered"
 * ```
 *
 * @since 0.15.0
 * @category combinators
 */
export const withViewTransition =
  (options?: TransitionOptions) =>
  <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | ViewTransitionError, R | ViewTransitions> =>
    ViewTransitions.use((transitions) => transitions.transition(self, options));
