/**
 * The end of a background fetch (Chromium only): a large download the page
 * started with `effect-platform-browser`'s `BackgroundFetch`, whose responses
 * arrive here, perhaps long after the page has closed.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { extendableHandler, type ExtendableEventLike, type Handler } from "./internal/events.ts";

/**
 * The part of a `BackgroundFetchRecord` this module reads.
 *
 * @since 0.15.0
 * @category models
 */
export interface BackgroundFetchRecordLike {
  readonly request: Request;
  readonly responseReady: Promise<Response>;
}

/**
 * What the browser shows the user about a finished download.
 *
 * @since 0.15.0
 * @category models
 */
export interface UIOptions {
  readonly title?: string;
  readonly icons?: ReadonlyArray<{
    readonly src: string;
    readonly sizes?: string;
    readonly type?: string;
    readonly label?: string;
  }>;
}

/**
 * The part of a `BackgroundFetchEvent` this module uses.
 *
 * @since 0.15.0
 * @category models
 */
export interface BackgroundFetchEventLike extends ExtendableEventLike {
  readonly registration: {
    readonly id: string;
    readonly failureReason: string;
    matchAll(): Promise<ReadonlyArray<BackgroundFetchRecordLike>>;
  };
}

/**
 * The part of a `BackgroundFetchUpdateUIEvent` (a success or a failure) this
 * module uses.
 *
 * @since 0.15.0
 * @category models
 */
export interface BackgroundFetchUpdateUIEventLike extends BackgroundFetchEventLike {
  updateUI(options: UIOptions): Promise<void>;
}

/**
 * The browser would not give the responses, or change what it shows.
 *
 * @example
 * ```ts
 * import { BackgroundFetchError } from "@thomasfosterau/effect-platform-service-worker/BackgroundFetch"
 *
 * const error = new BackgroundFetchError({ operation: "updateUI", cause: "too late" })
 * console.log(error.message) // "backgroundFetch.updateUI failed"
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class BackgroundFetchError extends Schema.TaggedError<
  BackgroundFetchError,
  { readonly brand: unique symbol }
>()("BackgroundFetchError", {
  operation: Schema.Literals(["records", "updateUI"]),
  cause: Schema.Unknown,
}) {
  override get message(): string {
    return `backgroundFetch.${this.operation} failed`;
  }
}

/**
 * One request of the download; `response` is `None` if it did not finish.
 *
 * @since 0.15.0
 * @category models
 */
export interface FetchedRecord {
  readonly request: Request;
  readonly response: Effect.Effect<Option.Option<Response>>;
}

/**
 * A download that is over, or that the user clicked. `failureReason` is
 * `"aborted"`, `"bad-status"`, `"fetch-error"`, `"quota-exceeded"` or
 * `"download-total-exceeded"`, and `None` unless it failed.
 *
 * The browser deletes the responses after the event, so keep them (in a
 * cache, say) before the handler's effect ends.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fetched {
  readonly id: string;
  readonly failureReason: Option.Option<string>;
  readonly records: Effect.Effect<ReadonlyArray<FetchedRecord>, BackgroundFetchError>;
}

/**
 * A {@link Fetched} whose entry in the browser's own interface the handler
 * may still change, once.
 *
 * @since 0.15.0
 * @category models
 */
export interface FetchedWithUI extends Fetched {
  readonly updateUI: (options: UIOptions) => Effect.Effect<void, BackgroundFetchError>;
}

const attempt = <A>(operation: BackgroundFetchError["operation"], run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new BackgroundFetchError({ operation, cause }),
  });

const fetched = ({ registration }: BackgroundFetchEventLike): Fetched => ({
  id: registration.id,
  failureReason:
    registration.failureReason === "" ? Option.none() : Option.some(registration.failureReason),
  records: Effect.map(
    attempt("records", () => registration.matchAll()),
    Array.map(({ request, responseReady }) => ({
      request,
      response: Effect.option(attempt("records", () => responseReady)),
    })),
  ),
});

const fetchedWithUI = (event: BackgroundFetchUpdateUIEventLike): FetchedWithUI => ({
  ...fetched(event),
  updateUI: (options) => attempt("updateUI", () => event.updateUI(options)),
});

/**
 * Handles `backgroundfetchsuccess`: every response of a download arrived, and
 * each has a good status. Keep them, then say so with `updateUI`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { onBackgroundFetchSuccess } from "@thomasfosterau/effect-platform-service-worker/BackgroundFetch"
 * import { openCache } from "@thomasfosterau/effect-platform-service-worker/Caches"
 *
 * const handler = onBackgroundFetchSuccess(({ records, updateUI }) =>
 *   Effect.gen(function* () {
 *     const films = yield* openCache("films")
 *     yield* Effect.forEach(
 *       yield* records,
 *       ({ request, response }) =>
 *         Effect.flatMap(
 *           response,
 *           Option.match({
 *             onNone: () => Effect.void,
 *             onSome: (found) => films.put(request, found),
 *           }),
 *         ),
 *       { concurrency: 1, discard: true },
 *     )
 *     yield* updateUI({ title: "Ready to watch" })
 *   }),
 * )
 * console.log(handler.type) // "backgroundfetchsuccess"
 * ```
 *
 * @since 0.15.0
 * @category handlers
 */
export const onBackgroundFetchSuccess = <E, R>(
  handle: (download: FetchedWithUI) => Effect.Effect<unknown, E, R>,
): Handler<R> =>
  extendableHandler("backgroundfetchsuccess", (event: BackgroundFetchUpdateUIEventLike) =>
    handle(fetchedWithUI(event)),
  );

/**
 * Handles `backgroundfetchfail`: a request of the download failed, and
 * `failureReason` says why. Those that finished still have their responses.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { onBackgroundFetchFail } from "@thomasfosterau/effect-platform-service-worker/BackgroundFetch"
 *
 * const handler = onBackgroundFetchFail(({ updateUI }) => updateUI({ title: "Download failed" }))
 * console.log(handler.type) // "backgroundfetchfail"
 * ```
 *
 * @since 0.15.0
 * @category handlers
 */
export const onBackgroundFetchFail = <E, R>(
  handle: (download: FetchedWithUI) => Effect.Effect<unknown, E, R>,
): Handler<R> =>
  extendableHandler("backgroundfetchfail", (event: BackgroundFetchUpdateUIEventLike) =>
    handle(fetchedWithUI(event)),
  );

/**
 * Handles `backgroundfetchabort`: the user or the page stopped the download.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { onBackgroundFetchAbort } from "@thomasfosterau/effect-platform-service-worker/BackgroundFetch"
 *
 * const handler = onBackgroundFetchAbort(({ id }) => Effect.log(`${id} was stopped`))
 * console.log(handler.type) // "backgroundfetchabort"
 * ```
 *
 * @since 0.15.0
 * @category handlers
 */
export const onBackgroundFetchAbort = <E, R>(
  handle: (download: Fetched) => Effect.Effect<unknown, E, R>,
): Handler<R> =>
  extendableHandler("backgroundfetchabort", (event: BackgroundFetchEventLike) =>
    handle(fetched(event)),
  );

/**
 * Handles `backgroundfetchclick`: the user clicked the download in the
 * browser's own interface. It is the place to open a page about it.
 *
 * @example
 * ```ts
 * import { onBackgroundFetchClick } from "@thomasfosterau/effect-platform-service-worker/BackgroundFetch"
 * import { openWindow } from "@thomasfosterau/effect-platform-service-worker/Clients"
 *
 * const handler = onBackgroundFetchClick(({ id }) => openWindow(`/downloads/${id}`))
 * console.log(handler.type) // "backgroundfetchclick"
 * ```
 *
 * @since 0.15.0
 * @category handlers
 */
export const onBackgroundFetchClick = <E, R>(
  handle: (download: Fetched) => Effect.Effect<unknown, E, R>,
): Handler<R> =>
  extendableHandler("backgroundfetchclick", (event: BackgroundFetchEventLike) =>
    handle(fetched(event)),
  );
