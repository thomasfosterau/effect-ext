/**
 * A service worker as a list of handlers, registered together: {@link make}
 * collects them and {@link run} adds every listener before it returns. The
 * browser only dispatches to listeners added while the script first
 * evaluates, and activates a version whose `install` listener came late as
 * though it had installed.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { identity } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Scope from "effect/Scope";
import { isInstanceOfGlobal } from "@thomasfosterau/effect-platform-worker-shared/WorkerScope";
import * as internal from "./internal/events.ts";
import type { MigrationFailed } from "./internal/migrations.ts";
import { NotAServiceWorker } from "./Lifecycle.ts";

/**
 * Runs a handler's effect with the worker's services.
 *
 * @since 0.15.0
 * @category models
 */
export type Run<in R> = internal.Run<R>;

/**
 * One event's handler, a value that registers nothing by itself. Build one
 * with `Lifecycle.onInstall`, `Fetch.onFetch`, `Events.onMessage` and the
 * like; `R` is the services it needs.
 *
 * @since 0.15.0
 * @category models
 */
export type Handler<R = never> = internal.Handler<R>;

/**
 * A service worker: its handlers, in the order they are registered.
 *
 * @since 0.15.0
 * @category models
 */
export interface ServiceWorker<out R = never> {
  readonly handlers: ReadonlyArray<Handler<R>>;
}

/**
 * The part of a `ServiceWorkerGlobalScope` {@link listen} uses: any
 * `EventTarget`.
 *
 * @since 0.15.0
 * @category models
 */
export interface ListenTarget {
  addEventListener(type: string, listener: (event: unknown) => void): void;
}

/** The services a worker needs, the union across its handlers. */
type ServicesOf<Each> = Each extends Handler<infer R> ? R : never;

/**
 * Collects handlers into a worker. The services it needs are the union of
 * its handlers'. An event type may have several handlers; for `fetch`, the
 * first with a matching route answers.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fetch from "@thomasfosterau/effect-platform-service-worker/Fetch"
 * import * as Lifecycle from "@thomasfosterau/effect-platform-service-worker/Lifecycle"
 * import { make } from "@thomasfosterau/effect-platform-service-worker/ServiceWorker"
 *
 * const worker = make(
 *   Lifecycle.onInstall(Fetch.precache("shell-v3", ["/", "/app.css"])),
 *   Fetch.onFetch([
 *     Fetch.route(Fetch.isNavigationRequest, Fetch.networkFirst({ cacheName: "pages" })),
 *   ]),
 * )
 * console.log(worker.handlers.map((handler) => handler.type)) // ["install", "fetch"]
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = <const Handlers extends ReadonlyArray<Handler<any>>>(
  ...handlers: Handlers
): ServiceWorker<ServicesOf<Handlers[number]>> => ({ handlers });

/**
 * Shares one run of `effect` between every caller: those that arrive while
 * it runs join it, a success is kept, and a failure is retried by the next
 * caller. It runs on a detached fiber, so it outlives the event that
 * started it.
 */
const shared = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => {
  let current: Option.Option<Fiber.Fiber<A, E>> = Option.none();
  const failed = (fiber: Fiber.Fiber<A, E>): boolean => {
    const exit = fiber.pollUnsafe();
    return exit !== undefined && Exit.isFailure(exit);
  };
  return Effect.suspend(() =>
    Option.match(
      Option.filter(current, (fiber) => !failed(fiber)),
      {
        onNone: () =>
          Effect.flatMap(Effect.forkDetach(effect), (fiber) => {
            current = Option.some(fiber);
            return Fiber.join(fiber);
          }),
        onSome: Fiber.join,
      },
    ),
  );
};

const isExtendable = (event: unknown): event is internal.ExtendableEventLike =>
  Predicate.hasProperty(event, "waitUntil") && Predicate.isFunction(event.waitUntil);

/** Builds `layer` in a scope of its own, closed if the build fails. */
const build = <R, E>(layer: Layer.Layer<R, E>): Effect.Effect<Context.Context<R>, E> =>
  Effect.suspend(() => {
    const scope = Scope.makeUnsafe();
    return Layer.buildWithScope(layer, scope).pipe(
      Effect.tapCause((cause) => Effect.logError("service-worker: layer failed", cause)),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );
  });

/** A worker that needs no services, or one with the layer that provides them. */
type WorkerArguments<R, E> =
  | readonly [worker: ServiceWorker]
  | readonly [worker: ServiceWorker<R>, layer: Layer.Layer<R, E>];

const register = <R, E>(
  target: ListenTarget,
  worker: ServiceWorker<R>,
  layer: Layer.Layer<R, E>,
): void => {
  const services = shared(build(layer));
  const migrations = Effect.forEach(
    Array.getSomes(Array.map(worker.handlers, (one) => one.migration)),
    identity,
    { concurrency: 1, discard: true },
  ).pipe(Effect.tapCause((cause) => Effect.logError("service-worker: migration failed", cause)));
  // The first event to need them starts them; one start of the worker runs them once.
  let migrated: Option.Option<Effect.Effect<void, MigrationFailed>> = Option.none();
  const migratedWith = (context: Context.Context<R>) => {
    const current = Option.getOrElse(migrated, () =>
      shared(Effect.provideContext(migrations, context)),
    );
    migrated = Option.some(current);
    return current;
  };
  const run: Run<R> = (effect) =>
    Effect.runPromise(
      Effect.flatMap(services, (context) =>
        effect.pipe(
          Effect.provideService(internal.Migrations, migratedWith(context)),
          Effect.provideContext(context),
        ),
      ),
    );
  Array.forEach(worker.handlers, (handler) => {
    target.addEventListener(handler.type, (event) => {
      if (isExtendable(event)) handler.dispatch(event, run);
    });
  });
};

/**
 * Adds a listener on `target` for every handler, synchronously: {@link run}
 * for a target of your own, such as an `EventTarget` in a test.
 *
 * `layer` is built when the first event arrives, inside that event's
 * lifetime, and kept until the worker stops, so it may be asynchronous. The
 * browser starts the worker many times, and each start builds it again. If
 * it fails, that event fails (an `install` discards the version) and the
 * next event tries again.
 *
 * @example
 * ```ts
 * import * as Context from "effect/Context"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import { onInstall } from "@thomasfosterau/effect-platform-service-worker/Lifecycle"
 * import { listen, make } from "@thomasfosterau/effect-platform-service-worker/ServiceWorker"
 *
 * class Version extends Context.Service<Version, { readonly name: string }>()("Version") {}
 *
 * const self = new EventTarget()
 * listen(
 *   self,
 *   make(onInstall(Version.use(({ name }) => Effect.sync(() => console.log(name))))),
 *   Layer.effect(Version)(Effect.delay(Effect.succeed({ name: "v3" }), "10 millis")),
 * )
 *
 * const pending: Array<Promise<unknown>> = []
 * const waitUntil = (promise: Promise<unknown>) => { pending.push(promise) }
 * self.dispatchEvent(Object.assign(new Event("install"), { waitUntil }))
 * await Promise.all(pending) // logs "v3"
 * ```
 *
 * @since 0.15.0
 * @category running
 */
export function listen(target: ListenTarget, worker: ServiceWorker): void;
export function listen<R, E>(
  target: ListenTarget,
  worker: ServiceWorker<R>,
  layer: Layer.Layer<R, E>,
): void;
export function listen<R, E>(target: ListenTarget, ...args: WorkerArguments<R, E>): void {
  if (args.length === 1) register(target, args[0], Layer.empty);
  else register(target, args[0], args[1]);
}

const isWorkerScope = (value: unknown): value is ListenTarget =>
  isInstanceOfGlobal(value, "ServiceWorkerGlobalScope") &&
  Predicate.hasProperty(value, "addEventListener") &&
  Predicate.isFunction(value.addEventListener);

/**
 * Registers a worker on the service worker's own global, with every
 * listener added before it returns; see {@link listen} for how `layer` is
 * built. Call it at the top level of the worker script, never after an
 * `await` or inside a callback. Outside a service worker it throws
 * `Lifecycle.NotAServiceWorker`, which fails the script.
 *
 * @example
 * ```ts
 * import * as Fetch from "@thomasfosterau/effect-platform-service-worker/Fetch"
 * import * as Lifecycle from "@thomasfosterau/effect-platform-service-worker/Lifecycle"
 * import * as ServiceWorker from "@thomasfosterau/effect-platform-service-worker/ServiceWorker"
 *
 * const worker = ServiceWorker.make(
 *   Lifecycle.onInstall(Fetch.precache("shell-v3", ["/", "/app.css"])),
 * )
 * // The guard is for this example, which also runs under Node.
 * if ("ServiceWorkerGlobalScope" in globalThis) ServiceWorker.run(worker)
 * ```
 *
 * @since 0.15.0
 * @category running
 */
export function run(worker: ServiceWorker): void;
export function run<R, E>(worker: ServiceWorker<R>, layer: Layer.Layer<R, E>): void;
export function run<R, E>(...args: WorkerArguments<R, E>): void {
  const self: unknown = globalThis;
  if (!isWorkerScope(self)) throw new NotAServiceWorker();
  if (args.length === 1) register(self, args[0], Layer.empty);
  else register(self, args[0], args[1]);
}
