/**
 * The Media Session API as an Effect service: the play, pause and seek
 * controls on a lock screen, a headset or a keyboard, and what they show.
 *
 * Handlers and metadata are page-wide globals the platform never cleans up.
 * Here {@link actions} registers its handlers for as long as the stream
 * runs, and {@link setMetadata} belongs to a scope. Controls are an extra: a
 * page without the API gets a stream that ends at once and metadata that
 * goes nowhere, not a failure.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as Types from "effect/Types";
import { reasonOf } from "./internal/dom.ts";
import { ambientMediaSession } from "./internal/globals.ts";

/**
 * A control the user can press. Which ones an agent has varies; the
 * `microphone`, `camera` and `hangup` ones are for calls, the slide ones for
 * presentations.
 *
 * @since 0.15.0
 * @category models
 */
export type Action =
  | "play"
  | "pause"
  | "stop"
  | "seekbackward"
  | "seekforward"
  | "seekto"
  | "previoustrack"
  | "nexttrack"
  | "skipad"
  | "togglecamera"
  | "togglemicrophone"
  | "hangup"
  | "previousslide"
  | "nextslide";

/**
 * What the platform hands an action's handler, times in seconds.
 *
 * @since 0.15.0
 * @category models
 */
export interface ActionDetailsLike {
  readonly seekTime?: number;
  readonly seekOffset?: number;
  readonly fastSeek?: boolean;
}

/**
 * The slice of `navigator.mediaSession` this module uses. `metadata` and a
 * removed handler are `null`, the platform's own spelling.
 *
 * @since 0.15.0
 * @category models
 */
export interface MediaSessionLike<Shown = unknown> {
  metadata: Shown | null;
  playbackState: MediaSessionPlaybackState;
  setActionHandler(action: string, handler: ((details: ActionDetailsLike) => void) | null): void;
  setPositionState(state?: MediaPositionState): void;
}

/**
 * What {@link make} builds over: the session, and the `MediaMetadata`
 * constructor its metadata is made with.
 *
 * @since 0.15.0
 * @category models
 */
export interface MediaSessionEnvironment<Shown = unknown> {
  readonly session: MediaSessionLike<Shown>;
  readonly metadata: (init: MediaMetadataInit) => Shown;
}

/**
 * A control the user pressed. `seekTime` is where `"seekto"` goes,
 * `seekOffset` how far `"seekforward"` and `"seekbackward"` go where the
 * agent says, and `fastSeek` is set while the user is still dragging.
 *
 * @since 0.15.0
 * @category models
 */
export interface ActionEvent {
  readonly action: Action;
  readonly seekTime: Option.Option<Duration.Duration>;
  readonly seekOffset: Option.Option<Duration.Duration>;
  readonly fastSeek: boolean;
}

/**
 * What is playing.
 *
 * @since 0.15.0
 * @category models
 */
export interface Metadata {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
  readonly artwork?: ReadonlyArray<MediaImage>;
}

/**
 * How far through it is. An infinite `duration` is a live stream, which shows
 * no position in a browser that has no way to say so (Firefox, Safari). An
 * empty object clears the position.
 *
 * @since 0.15.0
 * @category models
 */
export interface Position {
  readonly duration?: Duration.Input;
  readonly position?: Duration.Input;
  readonly playbackRate?: number;
}

/**
 * Why the session refused.
 *
 * - `InvalidRequest` — a position past the duration or with no duration, a
 *   playback rate of zero, or artwork whose `src` is not a URL.
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type MediaSessionErrorReason = "InvalidRequest" | "Failed";

/**
 * Metadata or a position the session refused.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { MediaSession } from "@thomasfosterau/effect-platform-browser"
 * import { TestMediaSession } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.flip(MediaSession.setPosition({ position: "10 seconds" }))
 * Effect.runPromise(Effect.provide(program, TestMediaSession.layer())).then((error) =>
 *   console.log(error.reason), // "InvalidRequest"
 * )
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class MediaSessionError extends Schema.TaggedError<
  MediaSessionError,
  { readonly brand: unique symbol }
>()("MediaSessionError", {
  reason: Schema.Literals(["InvalidRequest", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const REASONS = {
  TypeError: "InvalidRequest",
} as const satisfies Record<string, MediaSessionErrorReason>;

const attempt = <A>(run: () => A): Effect.Effect<A, MediaSessionError> =>
  Effect.try({
    try: run,
    catch: (cause) => {
      const reason: MediaSessionErrorReason = reasonOf(cause, REASONS, "Failed");
      return new MediaSessionError({ reason, cause, message: `media session: ${reason}` });
    },
  });

/**
 * The media session service. Provide {@link layer} in a page, or
 * `TestMediaSession.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — whether the agent has the API.
 * - `actions` — each press of one of the given controls.
 * - `setMetadata` — shows what is playing until the scope closes.
 * - `setPlaybackState` — says whether it is playing.
 * - `setPosition` — says how far through it is.
 *
 * @since 0.15.0
 * @category services
 */
export class MediaSession extends Context.Service<
  MediaSession,
  {
    readonly supported: boolean;
    readonly actions: (actions: ReadonlyArray<Action>) => Stream.Stream<ActionEvent>;
    readonly setMetadata: (
      metadata: Metadata,
    ) => Effect.Effect<void, MediaSessionError, Scope.Scope>;
    readonly setPlaybackState: (state: MediaSessionPlaybackState) => Effect.Effect<void>;
    readonly setPosition: (position: Position) => Effect.Effect<void, MediaSessionError>;
  }
>()("@thomasfosterau/effect-platform-browser/MediaSession") {}

const seconds = (value?: number): Option.Option<Duration.Duration> =>
  Option.map(Option.fromUndefinedOr(value), Duration.seconds);

const toEvent = (action: Action, details: ActionDetailsLike): ActionEvent => ({
  action,
  seekTime: seconds(details.seekTime),
  seekOffset: seconds(details.seekOffset),
  fastSeek: details.fastSeek === true,
});

const positionState = ({ duration, position, playbackRate }: Position): MediaPositionState => {
  const state: Types.Mutable<MediaPositionState> = {};
  if (duration !== undefined) state.duration = Duration.toSeconds(duration);
  if (position !== undefined) state.position = Duration.toSeconds(position);
  if (playbackRate !== undefined) state.playbackRate = playbackRate;
  return state;
};

type Actions = Queue.Queue<ActionEvent, Cause.Done>;

const over = <M>({ session, metadata }: MediaSessionEnvironment<M>): MediaSession["Service"] => {
  // An action has one handler for the whole page, so the stream that set it
  // last owns it: an earlier stream ending must not remove it.
  const owners = MutableHashMap.empty<Action, Actions>();

  const register = (queue: Actions, action: Action) =>
    attempt(() => {
      session.setActionHandler(action, (details) => {
        Queue.offerUnsafe(queue, toEvent(action, details));
      });
      MutableHashMap.set(owners, action, queue);
    }).pipe(
      Effect.catch((error) =>
        Effect.logDebug(`media session: the agent has no "${action}" control`, error),
      ),
    );

  const release = (queue: Actions, action: Action): void => {
    if (Option.contains(MutableHashMap.get(owners, action), queue)) {
      MutableHashMap.remove(owners, action);
      session.setActionHandler(action, null);
    }
  };

  return MediaSession.of({
    supported: true,
    actions: (actions) =>
      Stream.callback<ActionEvent>((queue) =>
        Effect.acquireRelease(
          Effect.forEach(actions, (action) => register(queue, action), {
            concurrency: 1,
            discard: true,
          }),
          () => Effect.sync(() => Array.forEach(actions, (action) => release(queue, action))),
        ),
      ),
    setMetadata: ({ artwork, ...text }) =>
      Effect.asVoid(
        Effect.acquireRelease(
          attempt(() => {
            const shown = metadata(
              artwork === undefined ? text : { ...text, artwork: [...artwork] },
            );
            session.metadata = shown;
            return shown;
          }),
          (shown) =>
            Effect.sync(() => {
              if (session.metadata === shown) session.metadata = null;
            }),
        ),
      ),
    setPlaybackState: (state) =>
      Effect.sync(() => {
        session.playbackState = state;
      }),
    setPosition: (position) => {
      const state = positionState(position);
      const clear = attempt(() => session.setPositionState());
      // Safari takes no empty state.
      if (Equal.equals(state, {})) return clear;
      const set = attempt(() => session.setPositionState(state));
      // Firefox and Safari take no infinite duration: a live stream shows no
      // position there.
      return state.duration === Infinity ? set.pipe(Effect.catch(() => clear)) : set;
    },
  });
};

const unsupported = MediaSession.of({
  supported: false,
  actions: () => Stream.empty,
  setMetadata: () => Effect.void,
  setPlaybackState: () => Effect.void,
  setPosition: () => Effect.void,
});

/**
 * Builds the {@link MediaSession} service over a session; without one, its
 * calls do nothing. {@link layer} passes the navigator's.
 *
 * @example
 * ```ts
 * import { MediaSession } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(MediaSession.make().supported) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = <M>(environment?: MediaSessionEnvironment<M>): MediaSession["Service"] =>
  environment === undefined ? unsupported : over(environment);

/**
 * The {@link MediaSession} service over `navigator.mediaSession`; reports
 * `supported: false` where there is none.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { MediaSession } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = MediaSession.MediaSession.useSync((session) => session.supported)
 * Effect.runPromise(Effect.provide(program, MediaSession.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<MediaSession> = Layer.sync(MediaSession, () =>
  make(Option.getOrUndefined(ambientMediaSession())),
);

/**
 * Each press of one of the given controls, which are shown while the stream
 * runs and removed when it ends. A control the agent does not have is left
 * out, with a debug log. Where two streams take the same control, the later
 * one gets it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { MediaSession } from "@thomasfosterau/effect-platform-browser"
 * import { TestMediaSession } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestMediaSession.Control
 *   const pressed = yield* Effect.forkChild(
 *     Stream.runHead(MediaSession.actions(["play", "pause", "seekto"])),
 *     { startImmediately: true },
 *   )
 *   yield* control.press("seekto", { seekTime: 90 })
 *   return yield* Fiber.join(pressed)
 * })
 * Effect.runPromise(Effect.provide(program, TestMediaSession.layer())).then(console.log)
 * // Some({ action: "seekto", seekTime: Some(90s), seekOffset: None, fastSeek: false })
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const actions = (
  controls: ReadonlyArray<Action>,
): Stream.Stream<ActionEvent, never, MediaSession> =>
  Stream.unwrap(MediaSession.useSync((session) => session.actions(controls)));

/**
 * Shows what is playing until the scope closes. A later call replaces it,
 * and then this one's scope leaves it alone.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { MediaSession } from "@thomasfosterau/effect-platform-browser"
 * import { TestMediaSession } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestMediaSession.Control
 *   yield* MediaSession.setMetadata({ title: "Clair de Lune", artist: "Debussy" })
 *   return yield* control.metadata
 * })
 * Effect.runPromise(Effect.provide(Effect.scoped(program), TestMediaSession.layer())).then(console.log)
 * // Some({ title: "Clair de Lune", artist: "Debussy" })
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const setMetadata = (
  metadata: Metadata,
): Effect.Effect<void, MediaSessionError, MediaSession | Scope.Scope> =>
  MediaSession.use((session) => session.setMetadata(metadata));

/**
 * Says whether the page is `"playing"` or `"paused"`, which picks the control
 * shown; `"none"` leaves it to the browser.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { MediaSession } from "@thomasfosterau/effect-platform-browser"
 * import { TestMediaSession } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   yield* MediaSession.setPlaybackState("playing")
 *   return yield* (yield* TestMediaSession.Control).playbackState
 * })
 * Effect.runPromise(Effect.provide(program, TestMediaSession.layer())).then(console.log) // "playing"
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const setPlaybackState = (
  state: MediaSessionPlaybackState,
): Effect.Effect<void, never, MediaSession> =>
  MediaSession.use((session) => session.setPlaybackState(state));

/**
 * Says how far through playback is. Set it when playback starts, seeks or
 * changes rate; the browser moves it on in between.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { MediaSession } from "@thomasfosterau/effect-platform-browser"
 * import { TestMediaSession } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   yield* MediaSession.setPosition({ duration: "5 minutes", position: "30 seconds" })
 *   return yield* (yield* TestMediaSession.Control).position
 * })
 * Effect.runPromise(Effect.provide(program, TestMediaSession.layer())).then(console.log)
 * // { duration: 300, position: 30 }
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const setPosition = (
  position: Position,
): Effect.Effect<void, MediaSessionError, MediaSession> =>
  MediaSession.use((session) => session.setPosition(position));
