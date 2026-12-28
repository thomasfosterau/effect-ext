/**
 * A service worker's extendable events as handlers for
 * `ServiceWorker.make`: a schema-checked `message` or `push`, a `sync` or
 * `periodicsync` routed by tag, and {@link EventLifetime}, where work that
 * outlives a response goes.
 *
 * Event types are structural, so this entry compiles under the `dom` lib;
 * the `webworker` lib's events satisfy them.
 *
 * @since 0.1.0
 */
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as internal from "./internal/events.ts";
import type { Handler } from "./internal/events.ts";
import { CONNECT } from "./ServiceWorkerRunner.ts";

/**
 * The part of an `ExtendableEvent` (`install`, `activate`, and the base of
 * `fetch` / `message` / `notificationclick`) this package uses: the
 * lifetime extension.
 *
 * @since 0.1.0
 * @category models
 */
export type ExtendableEventLike = internal.ExtendableEventLike;

/**
 * The part of an `ExtendableMessageEvent` (a `message` event in a service
 * worker) this entry uses.
 *
 * @since 0.1.0
 * @category models
 */
export interface ExtendableMessageEventLike extends ExtendableEventLike {
  readonly data: unknown;
}

/**
 * How background work outlives the effect that started it: inside a
 * handler, each call registers the work with the event's
 * `waitUntil`, so the browser keeps the worker alive until it settles.
 * `extend` starts the effect on a detached fiber and returns at once; a
 * failure is logged at `Warning` and never reaches the caller.
 *
 * @since 0.1.0
 * @category models
 */
export type EventLifetimeService = internal.EventLifetimeService;

/**
 * The current event's lifetime. The handlers in this package get one
 * bound to the event they handle; outside a handler (a test) the default
 * forks the work detached with nothing to keep it alive.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { EventLifetime } from "@thomasfosterau/effect-platform-service-worker/Events"
 *
 * const program = Effect.gen(function* () {
 *   const lifetime = yield* EventLifetime
 *   yield* lifetime.extend(Effect.log("after the response"))
 *   return "response"
 * })
 *
 * await Effect.runPromise(program) // "response"
 * ```
 *
 * @since 0.1.0
 * @category context
 */
export const EventLifetime: Context.Reference<EventLifetimeService> = internal.EventLifetime;

/**
 * Handles any other extendable event by its type, for one this package has
 * no handler for (`paymentrequest`, say): the effect runs inside
 * `waitUntil`, and a failure is logged and rejects it. Use
 * `Lifecycle.onInstall` and `Lifecycle.onActivate` for those two events.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { type ExtendableEventLike, onEvent } from "@thomasfosterau/effect-platform-service-worker/Events"
 *
 * interface PaymentRequestEvent extends ExtendableEventLike {
 *   readonly paymentRequestId: string
 * }
 * const handler = onEvent("paymentrequest", (event: PaymentRequestEvent) =>
 *   Effect.log(`pay ${event.paymentRequestId}`),
 * )
 * console.log(handler.type) // "paymentrequest"
 * ```
 *
 * @since 0.15.0
 * @category handlers
 */
export const onEvent: <Event extends ExtendableEventLike, E, R>(
  type: string,
  handle: (event: Event) => Effect.Effect<unknown, E, R>,
) => Handler<R> = internal.extendableHandler;

/**
 * Handles a `message`, decoding `event.data` with `schema` first: a
 * client's `postMessage` arrives as `unknown`, and this is its boundary. A
 * message that fails to decode is logged at `Warning` and dropped; a
 * decoded one runs `handle` inside `waitUntil`. The connect message of
 * `ServiceWorkerRunner` (`CONNECT`) is ignored, not dropped:
 * `ServiceWorkerRunner.onConnect` serves it.
 *
 * A page can message a worker that is still waiting to activate, so a
 * message is never held for a `Lifecycle.migrate`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { onMessage } from "@thomasfosterau/effect-platform-service-worker/Events"
 * import * as ServiceWorker from "@thomasfosterau/effect-platform-service-worker/ServiceWorker"
 *
 * const SkipWaiting = Schema.Struct({ type: Schema.Literal("SKIP_WAITING") })
 * const seen: Array<string> = []
 *
 * // In a worker: `ServiceWorker.run(worker)`.
 * const worker = ServiceWorker.make(
 *   onMessage(SkipWaiting, (message) => Effect.sync(() => seen.push(message.type))),
 * )
 * const self = new EventTarget()
 * ServiceWorker.listen(self, worker)
 *
 * const pending: Array<Promise<unknown>> = []
 * const waitUntil = (promise: Promise<unknown>) => { pending.push(promise) }
 * self.dispatchEvent(Object.assign(new Event("message"), { data: { type: "SKIP_WAITING" }, waitUntil }))
 * self.dispatchEvent(Object.assign(new Event("message"), { data: "not a message", waitUntil }))
 * await Promise.all(pending)
 * seen // ["SKIP_WAITING"]
 * ```
 *
 * @since 0.1.0
 * @category handlers
 */
export const onMessage = <
  S extends Schema.Constraint,
  Event extends ExtendableMessageEventLike,
  E,
  R,
>(
  schema: S,
  handle: (message: S["Type"], event: Event) => Effect.Effect<unknown, E, R>,
): Handler<R | S["DecodingServices"]> =>
  internal.decodedHandler(
    "message",
    schema,
    (event: Event) => Effect.succeed(event.data),
    "service-worker: message dropped",
    handle,
    (event: Event) => event.data === CONNECT,
  );

/**
 * The part of a `PushMessageData` this entry reads.
 *
 * @since 0.1.0
 * @category models
 */
export interface PushMessageDataLike {
  json(): Schema.Json;
}

/**
 * The part of a `PushEvent` this entry uses: its payload, `null` when the
 * push carried none.
 *
 * @since 0.1.0
 * @category models
 */
export interface PushEventLike extends ExtendableEventLike {
  readonly data: PushMessageDataLike | null;
}

/**
 * Handles a `push`, parsing the payload as JSON and decoding it with `schema` first. A push with no payload decodes
 * `undefined`; one whose payload is not JSON, or does not decode, is logged
 * at `Warning` and dropped. A decoded one runs `handle` inside `waitUntil`:
 * the place to show a notification, which browsers expect of every push.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { onPush } from "@thomasfosterau/effect-platform-service-worker/Events"
 * import * as ServiceWorker from "@thomasfosterau/effect-platform-service-worker/ServiceWorker"
 *
 * const NewMessage = Schema.Struct({ from: Schema.String })
 * const seen: Array<string> = []
 *
 * // In a worker: `ServiceWorker.run(worker)`.
 * const worker = ServiceWorker.make(
 *   onPush(NewMessage, (message) => Effect.sync(() => seen.push(message.from))),
 * )
 * const self = new EventTarget()
 * ServiceWorker.listen(self, worker)
 *
 * const pending: Array<Promise<unknown>> = []
 * const waitUntil = (promise: Promise<unknown>) => { pending.push(promise) }
 * self.dispatchEvent(Object.assign(new Event("push"), { data: { json: () => ({ from: "ada" }) }, waitUntil }))
 * self.dispatchEvent(Object.assign(new Event("push"), { data: null, waitUntil }))
 * await Promise.all(pending)
 * seen // ["ada"]
 * ```
 *
 * @since 0.1.0
 * @category handlers
 */
export const onPush = <S extends Schema.Constraint, Event extends PushEventLike, E, R>(
  schema: S,
  handle: (payload: S["Type"], event: Event) => Effect.Effect<unknown, E, R>,
): Handler<R | S["DecodingServices"]> =>
  internal.decodedHandler(
    "push",
    schema,
    (event: Event) => {
      const data = event.data;
      return data === null
        ? Effect.undefined
        : Effect.try({
            try: () => data.json(),
            catch: (cause) => new internal.UnreadablePayload({ cause }),
          });
    },
    "service-worker: push dropped",
    handle,
  );

/**
 * The part of a `SyncEvent` (Background Sync) this entry uses: the tag the
 * page or worker registered it under, and whether the browser will give
 * up on it after this attempt.
 *
 * @since 0.1.0
 * @category models
 */
export interface SyncEventLike extends ExtendableEventLike {
  readonly tag: string;
  readonly lastChance: boolean;
}

/**
 * The part of a `PeriodicSyncEvent` (Periodic Background Sync) this entry
 * uses: the tag it was registered under.
 *
 * @since 0.1.0
 * @category models
 */
export interface PeriodicSyncEventLike extends ExtendableEventLike {
  readonly tag: string;
}

/**
 * The services a table of tag handlers needs: the union across them.
 *
 * @since 0.1.0
 * @category models
 */
export type HandlerServices<Handlers> = internal.HandlerServices<Handlers>;

/**
 * Handles `sync` with a table of handlers, one per sync tag. The matched handler runs inside `waitUntil`, so a failure rejects it and the
 * browser retries the sync later (until `lastChance`); a tag with no
 * handler is logged at `Warning` and settles at once, so it is not
 * retried.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { onSync } from "@thomasfosterau/effect-platform-service-worker/Events"
 * import * as ServiceWorker from "@thomasfosterau/effect-platform-service-worker/ServiceWorker"
 *
 * const sent: Array<string> = []
 *
 * // In a worker: `ServiceWorker.run(worker)`.
 * const worker = ServiceWorker.make(
 *   onSync({
 *     outbox: (event) => Effect.sync(() => sent.push(`outbox, last chance: ${event.lastChance}`)),
 *   }),
 * )
 * const self = new EventTarget()
 * ServiceWorker.listen(self, worker)
 *
 * const pending: Array<Promise<unknown>> = []
 * const waitUntil = (promise: Promise<unknown>) => { pending.push(promise) }
 * self.dispatchEvent(Object.assign(new Event("sync"), { tag: "outbox", lastChance: false, waitUntil }))
 * await Promise.all(pending)
 * sent // ["outbox, last chance: false"]
 * ```
 *
 * @since 0.1.0
 * @category handlers
 */
export const onSync = <
  Event extends SyncEventLike,
  const Handlers extends Readonly<Record<string, internal.TagHandler<Event>>>,
>(
  handlers: Handlers,
): Handler<HandlerServices<Handlers>> => internal.taggedHandler<Event, Handlers>("sync", handlers);

/**
 * Handles `periodicsync` with a table of handlers, one per periodic sync
 * tag, as {@link onSync} does for `sync`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { onPeriodicSync } from "@thomasfosterau/effect-platform-service-worker/Events"
 * import * as ServiceWorker from "@thomasfosterau/effect-platform-service-worker/ServiceWorker"
 *
 * const refreshed: Array<string> = []
 *
 * // In a worker: `ServiceWorker.run(worker)`.
 * const worker = ServiceWorker.make(
 *   onPeriodicSync({ "refresh-feed": () => Effect.sync(() => refreshed.push("feed")) }),
 * )
 * const self = new EventTarget()
 * ServiceWorker.listen(self, worker)
 *
 * const pending: Array<Promise<unknown>> = []
 * const waitUntil = (promise: Promise<unknown>) => { pending.push(promise) }
 * self.dispatchEvent(Object.assign(new Event("periodicsync"), { tag: "refresh-feed", waitUntil }))
 * await Promise.all(pending)
 * refreshed // ["feed"]
 * ```
 *
 * @since 0.1.0
 * @category handlers
 */
export const onPeriodicSync = <
  Event extends PeriodicSyncEventLike,
  const Handlers extends Readonly<Record<string, internal.TagHandler<Event>>>,
>(
  handlers: Handlers,
): Handler<HandlerServices<Handlers>> =>
  internal.taggedHandler<Event, Handlers>("periodicsync", handlers);
