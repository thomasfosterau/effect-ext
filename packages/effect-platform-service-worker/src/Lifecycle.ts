/**
 * The two events a worker version gets once: `install`, whose failure
 * discards the version, and `activate`, whose failure changes nothing.
 * {@link migrate} is for activation work that has to finish.
 *
 * @since 0.15.0
 */
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { isInstanceOfGlobal } from "@thomasfosterau/effect-platform-worker-shared/WorkerScope";
import { MIGRATIONS_CACHE, openCache } from "@thomasfosterau/effect-platform-worker-shared/Caches";
import { extendableHandler, type Handler, migrated } from "./internal/events.ts";
import { MigrationFailed } from "./internal/migrations.ts";

/**
 * Handles `install`. A version becomes active only if `effect` succeeds: if
 * it fails, or the browser stops the worker first, that version is
 * discarded, the previous one stays in charge, and the browser installs
 * again at the next registration or update check.
 *
 * So `effect` has to be safe to repeat from the start, and harmless to the
 * previous version, which is still serving pages: write to caches named for
 * this version. A failure recovered from (`Effect.ignore`) is a success:
 * recover from a step's failure to make that step optional. Several
 * handlers run concurrently, and all of them must succeed.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { onInstall } from "@thomasfosterau/effect-platform-service-worker/Lifecycle"
 * import * as ServiceWorker from "@thomasfosterau/effect-platform-service-worker/ServiceWorker"
 *
 * // `effect` is usually `Fetch.precache("shell-v3", ["/", "/app.css"])`.
 * const worker = ServiceWorker.make(onInstall(Effect.fail("offline")))
 *
 * // In a worker: `ServiceWorker.run(worker)`.
 * const self = new EventTarget()
 * ServiceWorker.listen(self, worker)
 * const pending: Array<Promise<unknown>> = []
 * const waitUntil = (promise: Promise<unknown>) => { pending.push(promise) }
 * self.dispatchEvent(Object.assign(new Event("install"), { waitUntil }))
 * const [outcome] = await Promise.allSettled(pending)
 * outcome?.status // "rejected": the browser discards this version
 * ```
 *
 * @since 0.15.0
 * @category handlers
 */
export const onInstall = <E, R>(effect: Effect.Effect<unknown, E, R>): Handler<R> =>
  extendableHandler("install", () => effect);

/**
 * Handles `activate`, best effort: the worker becomes active whether or not
 * `effect` finishes, and the event is never sent again. It suits cleanup,
 * such as `Caches.deleteCachesExcept`. Because a failure changes nothing,
 * `effect` must have handled its own. For work that has to finish, use
 * {@link migrate}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { deleteCachesExcept } from "@thomasfosterau/effect-platform-worker-shared/Caches"
 * import { onActivate } from "@thomasfosterau/effect-platform-service-worker/Lifecycle"
 *
 * const handler = onActivate(Effect.ignore(deleteCachesExcept(["shell-v3"])))
 * console.log(handler.type) // "activate"
 * ```
 *
 * @since 0.15.0
 * @category handlers
 */
export const onActivate = <R>(effect: Effect.Effect<unknown, never, R>): Handler<R> =>
  extendableHandler("activate", () => effect);

/** Runs `effect` unless it is recorded as done under `id`, then records it. */
const once = <E, R>(
  id: string,
  effect: Effect.Effect<unknown, E, R>,
): Effect.Effect<void, MigrationFailed, R> =>
  Effect.gen(function* () {
    const cache = yield* openCache(MIGRATIONS_CACHE);
    // Only a key: the Cache API stores nothing but requests, and `.invalid` never resolves.
    const key = new Request(`https://migrations.invalid/${encodeURIComponent(id)}`);
    if (Option.isSome(yield* cache.match(key))) return;
    yield* effect;
    yield* cache.put(key, new Response());
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.fail(new MigrationFailed({ id, cause: Cause.squash(cause) })),
    ),
  );

export {
  /**
   * A {@link migrate}'s effect failed, or its record could not be read or
   * written; `cause` carries the failure.
   *
   * @since 0.15.0
   * @category errors
   */
  MigrationFailed,
} from "./internal/migrations.ts";

/**
 * Work that must finish before the new version serves anything, such as a
 * database upgrade. It runs at `activate`, and its success is recorded
 * under `id` in Cache Storage. Every later event except `message` waits for
 * that record, and runs `effect` again if the browser stopped the worker
 * first or `effect` failed. Several migrations run one after another, in
 * the order `ServiceWorker.make` was given them.
 *
 * `effect` can run more than once (the worker may stop between finishing
 * it and recording it), so it has to be safe to repeat. While it keeps
 * failing, `Fetch.onFetch` answers from the network, and other events fail.
 * A `message` never waits, since a page can send one to a worker that is
 * not active yet (to ask it to skip waiting, say).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import { Caches, memoryCacheStorage } from "@thomasfosterau/effect-platform-worker-shared/Caches"
 * import { onPush } from "@thomasfosterau/effect-platform-service-worker/Events"
 * import { migrate } from "@thomasfosterau/effect-platform-service-worker/Lifecycle"
 * import * as ServiceWorker from "@thomasfosterau/effect-platform-service-worker/ServiceWorker"
 * import * as Schema from "effect/Schema"
 *
 * const log: Array<string> = []
 * const worker = ServiceWorker.make(
 *   migrate("db-v3", Effect.sync(() => log.push("migrated"))),
 *   onPush(Schema.Unknown, () => Effect.sync(() => log.push("pushed"))),
 * )
 *
 * // The worker was stopped during `activate`, so a push arrives first.
 * const self = new EventTarget()
 * ServiceWorker.listen(self, worker, Layer.succeed(Caches, memoryCacheStorage()))
 * const pending: Array<Promise<unknown>> = []
 * const waitUntil = (promise: Promise<unknown>) => { pending.push(promise) }
 * self.dispatchEvent(Object.assign(new Event("push"), { data: null, waitUntil }))
 * await Promise.all(pending)
 * log // ["migrated", "pushed"]
 * ```
 *
 * @since 0.15.0
 * @category handlers
 */
export const migrate = <E, R>(id: string, effect: Effect.Effect<unknown, E, R>): Handler<R> => ({
  type: "activate",
  migration: Option.some(once(id, effect)),
  dispatch(event, run) {
    event.waitUntil(run(migrated));
  },
});

/**
 * The part of a `ServiceWorkerGlobalScope` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface LifecycleScopeLike {
  skipWaiting(): Promise<void>;
}

/**
 * The code is not running in a service worker.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { skipWaiting } from "@thomasfosterau/effect-platform-service-worker/Lifecycle"
 *
 * Effect.runPromise(Effect.flip(skipWaiting)).then((error) => console.log(error._tag))
 * // "NotAServiceWorker" under Node
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class NotAServiceWorker extends Schema.TaggedError<
  NotAServiceWorker,
  { readonly brand: unique symbol }
>()("NotAServiceWorker", {}) {
  override get message(): string {
    return "not running in a service worker";
  }
}

const isLifecycleScope = (value: unknown): value is LifecycleScopeLike =>
  isInstanceOfGlobal(value, "ServiceWorkerGlobalScope") &&
  Predicate.hasProperty(value, "skipWaiting") &&
  Predicate.isFunction(value.skipWaiting);

const ambient = (): Option.Option<LifecycleScopeLike> => {
  const self: unknown = globalThis;
  return isLifecycleScope(self) ? Option.some(self) : Option.none();
};

/**
 * The worker's global, for {@link skipWaiting}. Defaults to `globalThis` in
 * a service worker, else `Option.none()`, read on first use; provide
 * `Option.some(stub)` in a test.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { LifecycleScope, skipWaiting } from "@thomasfosterau/effect-platform-service-worker/Lifecycle"
 *
 * const stub = { skipWaiting: async () => console.log("skipped") }
 * await Effect.runPromise(
 *   skipWaiting.pipe(Effect.provideService(LifecycleScope, Option.some(stub))),
 * ) // logs "skipped"
 * ```
 *
 * @since 0.15.0
 * @category context
 */
export const LifecycleScope: Context.Reference<Option.Option<LifecycleScopeLike>> =
  /*#__PURE__*/ Context.Reference(
    "@thomasfosterau/effect-platform-service-worker/Lifecycle/LifecycleScope",
    { defaultValue: ambient },
  );

/**
 * Activates this version without waiting for the pages the previous one
 * controls to close: from an `Events.onMessage` handler when the user
 * accepts an update, or at the end of {@link onInstall}'s effect.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { onInstall, skipWaiting } from "@thomasfosterau/effect-platform-service-worker/Lifecycle"
 *
 * const handler = onInstall(Effect.andThen(Effect.log("precached"), skipWaiting))
 * console.log(handler.type) // "install"
 * ```
 *
 * @since 0.15.0
 * @category lifecycle
 */
export const skipWaiting: Effect.Effect<void, NotAServiceWorker> = /*#__PURE__*/ LifecycleScope.use(
  (scope) =>
    Option.match(scope, {
      onNone: () => Effect.fail(new NotAServiceWorker()),
      // The platform's promise never rejects, so a rejection is a defect.
      onSome: (self) =>
        Effect.orDie(
          Effect.tryPromise({
            try: () => self.skipWaiting(),
            catch: (cause) => new Cause.UnknownError(cause),
          }),
        ),
    }),
);
