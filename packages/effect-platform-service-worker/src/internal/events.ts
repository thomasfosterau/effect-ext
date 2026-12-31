/**
 * What every module with a handler shares: the `Handler` type, the
 * `EventLifetime` reference and binding it to an event, and running a
 * handler's effect inside `waitUntil`.
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type { MigrationFailed } from "./migrations.ts";

/** See `Events.ExtendableEventLike`. */
export interface ExtendableEventLike {
  readonly waitUntil: (promise: Promise<unknown>) => void;
}

/** See `Events.EventLifetimeService`. */
export interface EventLifetimeService {
  /**
   * Starts `effect` on a detached fiber and returns at once. A failure is
   * logged at `Warning` and never reaches the caller: the response the
   * caller is serving has already been decided.
   */
  readonly extend: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<void, never, R>;
}

const logBackgroundFailure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.catchCause(effect, (cause) =>
    Effect.logWarning("service-worker: background work failed", cause),
  );

const detached: EventLifetimeService = {
  extend: (effect) => Effect.asVoid(Effect.forkDetach(logBackgroundFailure(effect))),
};

/**
 * Binds background work to `event`: the detached fiber's completion is
 * handed to `event.waitUntil`. It must be called while the event is still
 * extendable (before the `respondWith` / `waitUntil` promise the handler
 * registered settles), which holds for every call made from inside the
 * handler's effect.
 */
export const eventLifetime = (event: ExtendableEventLike): EventLifetimeService => ({
  extend: (effect) =>
    Effect.flatMap(Effect.forkDetach(logBackgroundFailure(effect)), (fiber) =>
      Effect.sync(() =>
        event.waitUntil(
          new Promise<void>((resolve) => {
            fiber.addObserver(() => resolve());
          }),
        ),
      ),
    ),
});

/** See `Events.EventLifetime`. */
export const EventLifetime: Context.Reference<EventLifetimeService> =
  /*#__PURE__*/ Context.Reference(
    "@thomasfosterau/effect-platform-service-worker/Events/EventLifetime",
    { defaultValue: () => detached },
  );

/** See `ServiceWorker.Run`. */
export type Run<in R> = <A, E>(effect: Effect.Effect<A, E, R>) => Promise<A>;

/** See `ServiceWorker.Handler`. */
export interface Handler<out R = never> {
  readonly type: string;
  readonly migration: Option.Option<Effect.Effect<void, MigrationFailed, R>>;
  /** A method, so that a handler may name the event type it is dispatched. */
  dispatch(event: ExtendableEventLike, run: Run<R>): void;
}

/**
 * The migrations of the worker an event was dispatched to, shared by every
 * event: it succeeds at once when they are done. `ServiceWorker.listen`
 * provides it.
 */
export const Migrations: Context.Reference<Effect.Effect<void, MigrationFailed>> =
  /*#__PURE__*/ Context.Reference(
    "@thomasfosterau/effect-platform-service-worker/internal/Migrations",
    { defaultValue: (): Effect.Effect<void, MigrationFailed> => Effect.void },
  );

/** Succeeds once the worker's migrations have. */
export const migrated: Effect.Effect<void, MigrationFailed> =
  /*#__PURE__*/ Effect.flatten(Migrations);

/**
 * The events a worker receives before it is active, which must not run (or
 * wait for) a migration. A page can message a waiting worker.
 */
const BEFORE_ACTIVE: ReadonlyArray<string> = ["install", "activate", "message"];

/**
 * A handler whose effect runs inside `waitUntil`. `handle` is called inside
 * the effect: were it to throw before `waitUntil`, the browser would count
 * the event (an `install`, say) as a success.
 */
export const extendableHandler = <Event extends ExtendableEventLike, E, R>(
  type: string,
  handle: (event: Event) => Effect.Effect<unknown, E, R>,
): Handler<R> => {
  const ready = Array.contains(BEFORE_ACTIVE, type) ? Effect.void : migrated;
  return {
    type,
    migration: Option.none(),
    dispatch(event: Event, run) {
      event.waitUntil(
        run(
          Effect.andThen(
            ready,
            Effect.suspend(() => handle(event)),
          ).pipe(
            Effect.tapCause((cause) => Effect.logError(`service-worker: ${type} failed`, cause)),
            Effect.provideService(EventLifetime, eventLifetime(event)),
          ),
        ),
      );
    },
  };
};

/** A payload a handler could not read (a push whose data is not JSON). */
export class UnreadablePayload extends Schema.TaggedError<
  UnreadablePayload,
  { readonly brand: unique symbol }
>()("UnreadablePayload", { cause: Schema.Unknown }) {}

/**
 * An {@link extendableHandler} that reads a payload with `read` and
 * decodes it with `schema` first: a payload that cannot be read or does
 * not decode is logged at `Warning` as `dropped` and the handler is
 * skipped. An event `ignore` accepts is left alone, with no log.
 */
export const decodedHandler = <
  S extends Schema.Constraint,
  Event extends ExtendableEventLike,
  E,
  R,
>(
  type: string,
  schema: S,
  read: (event: Event) => Effect.Effect<unknown, UnreadablePayload>,
  dropped: string,
  handle: (decoded: S["Type"], event: Event) => Effect.Effect<unknown, E, R>,
  ignore?: (event: Event) => boolean,
): Handler<R | S["DecodingServices"]> => {
  const decode = Schema.decodeUnknownEffect(schema);
  return extendableHandler(type, (event: Event) =>
    ignore !== undefined && ignore(event)
      ? Effect.void
      : Effect.flatMap(read(event), decode).pipe(
          Effect.matchEffect({
            onFailure: (error) => Effect.logWarning(dropped, error),
            onSuccess: (decoded) => handle(decoded, event),
          }),
        ),
  );
};

/** The `tag` an event carries (`sync`, `periodicsync`). */
export interface TaggedEventLike extends ExtendableEventLike {
  readonly tag: string;
}

/** A tag's handler. Its services are read back by {@link HandlerServices}. */
export type TagHandler<Event> = (event: Event) => Effect.Effect<unknown, unknown, any>;

/** The services a handler table needs: the union across its handlers. */
export type HandlerServices<Handlers> = {
  readonly [K in keyof Handlers]: Handlers[K] extends (
    event: never,
  ) => Effect.Effect<unknown, unknown, infer R>
    ? R
    : never;
}[keyof Handlers];

/**
 * An {@link extendableHandler} that runs the handler `handlers` names for
 * the event's `tag`; an event whose tag has none is logged at `Warning`
 * and left to settle at once.
 */
export const taggedHandler = <
  Event extends TaggedEventLike,
  const Handlers extends Readonly<Record<string, TagHandler<Event>>>,
>(
  type: string,
  handlers: Handlers,
): Handler<HandlerServices<Handlers>> =>
  extendableHandler<Event, unknown, HandlerServices<Handlers>>(type, (event) =>
    Option.match(Record.get(handlers, event.tag), {
      onNone: () => Effect.logWarning(`service-worker: ${type} with no handler`, event.tag),
      onSome: (handle) => handle(event),
    }),
  );
