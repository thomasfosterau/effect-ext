/**
 * Background Fetch (Chromium only): large downloads the browser carries on
 * with after the page closes, showing the user their progress.
 *
 * The download belongs to the page's service worker, which gets the result:
 * handle it there with `effect-platform-service-worker`'s `BackgroundFetch`.
 * Every call waits for `ServiceWorkerContainer.ready`.
 *
 * @since 0.15.0
 */
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { watch } from "@thomasfosterau/effect-platform-worker-shared/PlatformAdapter";
import { reasonOf } from "./internal/dom.ts";
import { ready, type RegistrationLike } from "./ServiceWorkerContainer.ts";

/**
 * An icon for the browser to show beside the download.
 *
 * @since 0.15.0
 * @category models
 */
export interface Icon {
  readonly src: string;
  readonly sizes?: string;
  readonly type?: string;
  readonly label?: string;
}

/**
 * What the browser shows the user: a `title`, `icons`, and `downloadTotal`,
 * the bytes to expect in all. The browser fails a download that goes over it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly title?: string;
  readonly icons?: ReadonlyArray<Icon>;
  readonly downloadTotal?: number;
}

/**
 * The slice of a `BackgroundFetchRegistration` this module uses.
 *
 * @since 0.15.0
 * @category models
 */
export interface BackgroundFetchRegistrationLike extends Stream.EventListener {
  readonly id: string;
  readonly uploadTotal: number;
  readonly uploaded: number;
  readonly downloadTotal: number;
  readonly downloaded: number;
  readonly result: "" | "success" | "failure";
  readonly failureReason: string;
  abort(): Promise<boolean>;
}

/**
 * The slice of a `BackgroundFetchManager` (`registration.backgroundFetch`)
 * this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface BackgroundFetchManagerLike {
  fetch(
    id: string,
    requests: ReadonlyArray<string | Request>,
    options?: Options,
  ): Promise<BackgroundFetchRegistrationLike>;
  get(id: string): Promise<BackgroundFetchRegistrationLike | undefined>;
}

/**
 * How far a download is, in bytes. `downloadTotal` is what {@link fetch} was
 * told to expect, or `0`. `result` is `None` until it ends, and
 * `failureReason` then says why it failed: `"aborted"`, `"bad-status"`,
 * `"fetch-error"`, `"quota-exceeded"` or `"download-total-exceeded"`.
 *
 * @since 0.15.0
 * @category models
 */
export interface Progress {
  readonly downloaded: number;
  readonly downloadTotal: number;
  readonly uploaded: number;
  readonly uploadTotal: number;
  readonly result: Option.Option<"success" | "failure">;
  readonly failureReason: Option.Option<string>;
}

/**
 * A download in progress, or one that has just ended.
 *
 * @since 0.15.0
 * @category models
 */
export interface Registration {
  readonly id: string;
  /** How far it is now, then each change; ends with the one that has a `result`. */
  readonly progress: Stream.Stream<Progress>;
  /** Stops it: `false` when it had already ended. */
  readonly abort: Effect.Effect<boolean, BackgroundFetchError>;
}

/**
 * Why a call failed.
 *
 * - `Unsupported` — the browser has no Background Fetch, or no service workers.
 * - `NotAllowed` — the user, or the browser's settings, forbid it.
 * - `InvalidRequest` — the id is in use, or a request can't be fetched in the
 *   background.
 * - `QuotaExceeded` — there is no room for `downloadTotal`.
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type BackgroundFetchErrorReason =
  | "Unsupported"
  | "NotAllowed"
  | "InvalidRequest"
  | "QuotaExceeded"
  | "Failed";

/**
 * A background fetch was refused.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { BackgroundFetch } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.flip(BackgroundFetch.get("film"))).then((error) =>
 *   console.log(error.reason), // "Unsupported" under Node
 * )
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class BackgroundFetchError extends Schema.TaggedError<
  BackgroundFetchError,
  { readonly brand: unique symbol }
>()("BackgroundFetchError", {
  reason: Schema.Literals([
    "Unsupported",
    "NotAllowed",
    "InvalidRequest",
    "QuotaExceeded",
    "Failed",
  ]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const failure = (reason: BackgroundFetchErrorReason, cause: unknown): BackgroundFetchError =>
  new BackgroundFetchError({ reason, cause, message: `background fetch: ${reason}` });

const REASONS = {
  NotAllowedError: "NotAllowed",
  TypeError: "InvalidRequest",
  QuotaExceededError: "QuotaExceeded",
} as const satisfies Record<string, BackgroundFetchErrorReason>;

const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, BackgroundFetchError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => failure(reasonOf(cause, REASONS, "Failed"), cause),
  });

const manager: Effect.Effect<BackgroundFetchManagerLike, BackgroundFetchError> = ready.pipe(
  Effect.mapError((error) =>
    failure(error.reason === "Unsupported" ? "Unsupported" : "Failed", error),
  ),
  Effect.flatMap((registration) => {
    // The DOM lib has no `backgroundFetch`; `scope` stops this reading as a weak type.
    const withFetch: { readonly backgroundFetch?: BackgroundFetchManagerLike } & Pick<
      RegistrationLike,
      "scope"
    > = registration;
    return Effect.fromOption(Option.fromUndefinedOr(withFetch.backgroundFetch), () =>
      failure("Unsupported", undefined),
    );
  }),
);

const progressOf = (self: BackgroundFetchRegistrationLike): Progress => ({
  downloaded: self.downloaded,
  downloadTotal: self.downloadTotal,
  uploaded: self.uploaded,
  uploadTotal: self.uploadTotal,
  result: self.result === "" ? Option.none() : Option.some(self.result),
  failureReason: self.failureReason === "" ? Option.none() : Option.some(self.failureReason),
});

const toRegistration = (self: BackgroundFetchRegistrationLike): Registration => ({
  id: self.id,
  progress: watch(self, ["progress"], () => progressOf(self), Equal.equals).pipe(
    Stream.takeUntil(({ result }) => Option.isSome(result)),
  ),
  abort: attempt(() => self.abort()),
});

/**
 * Starts downloading `requests` as one download called `id`, which carries on
 * after the page, and this effect, are gone. The responses go to the service
 * worker.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { BackgroundFetch } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.gen(function* () {
 *   const film = yield* BackgroundFetch.fetch("film-7", ["/films/7.mp4"], {
 *     title: "Metropolis",
 *     downloadTotal: 700_000_000,
 *   })
 *   yield* Stream.runForEach(film.progress, ({ downloaded, downloadTotal }) =>
 *     Effect.log(`${Math.round((100 * downloaded) / downloadTotal)}%`),
 *   )
 * })
 * Effect.runPromise(Effect.flip(program)).then((error) => console.log(error.reason))
 * // "Unsupported" under Node
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const fetch = (
  id: string,
  requests: ReadonlyArray<string | Request>,
  options?: Options,
): Effect.Effect<Registration, BackgroundFetchError> =>
  Effect.flatMap(manager, (self) =>
    Effect.map(
      attempt(() => self.fetch(id, requests, options)),
      toRegistration,
    ),
  );

/**
 * The download called `id`, started by this page or an earlier one; `None`
 * once it is over and the worker has handled it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { BackgroundFetch } from "@thomasfosterau/effect-platform-browser"
 *
 * const cancel = Effect.flatMap(
 *   BackgroundFetch.get("film-7"),
 *   Option.match({ onNone: () => Effect.succeed(false), onSome: (film) => film.abort }),
 * )
 * Effect.runPromise(Effect.orElseSucceed(cancel, () => false)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const get = (id: string): Effect.Effect<Option.Option<Registration>, BackgroundFetchError> =>
  Effect.flatMap(manager, (self) =>
    Effect.map(
      attempt(() => self.get(id)),
      (found) => Option.map(Option.fromUndefinedOr(found), toRegistration),
    ),
  );
