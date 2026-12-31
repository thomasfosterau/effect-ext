/**
 * An in-memory media session for tests of code that uses `MediaSession`:
 * {@link layer} provides the real adapter over it, plus {@link Control} to
 * press a control and read what the page has set.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import {
  type Action,
  type ActionDetailsLike,
  make as makeMediaSession,
  MediaSession,
  type MediaSessionLike,
} from "../MediaSession.ts";

/**
 * The in-memory session's setup: `supported` (default `true`) removes the
 * API when `false`, `unavailable` lists controls the agent refuses, and
 * `liveStreams: false` makes it refuse an infinite duration, as Firefox and
 * Safari do.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly unavailable?: ReadonlyArray<Action>;
  readonly liveStreams?: boolean;
}

/**
 * Drives the in-memory session.
 *
 * - `press` — presses a control, as a headset would: `true` if the page had
 *   a handler for it.
 * - `controls` — the controls that have a handler now.
 * - `metadata`, `playbackState`, `position` — what the page last set, the
 *   position in seconds.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly press: (action: Action, details?: ActionDetailsLike) => Effect.Effect<boolean>;
    readonly controls: Effect.Effect<ReadonlyArray<string>>;
    readonly metadata: Effect.Effect<Option.Option<MediaMetadataInit>>;
    readonly playbackState: Effect.Effect<MediaSessionPlaybackState>;
    readonly position: Effect.Effect<MediaPositionState>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/MediaSessionControl") {}

/**
 * What {@link make} builds: the `MediaSession` service over the in-memory
 * session, and the {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly mediaSession: MediaSession["Service"];
  readonly control: Control["Service"];
}

/** What the platform refuses: a position with no duration or past it, or a rate of zero. */
const isValidPosition = ({ duration, position = 0, playbackRate = 1 }: MediaPositionState) =>
  duration === undefined
    ? position === 0 && playbackRate === 1
    : duration >= 0 && position >= 0 && position <= duration && playbackRate !== 0;

/**
 * Builds an in-memory session: the `MediaSession` service over it, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestMediaSession } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { mediaSession, control } = TestMediaSession.make()
 * const program = Effect.andThen(mediaSession.setPlaybackState("paused"), control.playbackState)
 * Effect.runPromise(program).then(console.log) // "paused"
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const unavailable: ReadonlyArray<string> = options?.unavailable ?? [];
  const handlers = MutableHashMap.empty<string, (details: ActionDetailsLike) => void>();
  const positions: Array<MediaPositionState> = [];
  const session: MediaSessionLike<MediaMetadataInit> = {
    metadata: null,
    playbackState: "none",
    setActionHandler: (action, handler) => {
      if (Array.contains(unavailable, action)) throw new TypeError(`"${action}" is not an action`);
      if (handler === null) MutableHashMap.remove(handlers, action);
      else MutableHashMap.set(handlers, action, handler);
    },
    setPositionState: (position = {}) => {
      const refused = position.duration === Infinity && options?.liveStreams === false;
      if (refused || !isValidPosition(position)) throw new TypeError("not a position");
      positions.push(position);
    },
  };
  return {
    mediaSession: makeMediaSession(
      options?.supported === false ? undefined : { session, metadata: (init) => init },
    ),
    control: Control.of({
      press: (action, details = {}) =>
        Effect.sync(() =>
          Option.match(MutableHashMap.get(handlers, action), {
            onNone: () => false,
            onSome: (handler) => {
              handler(details);
              return true;
            },
          }),
        ),
      controls: Effect.sync(() => Array.fromIterable(MutableHashMap.keys(handlers))),
      metadata: Effect.sync(() => Option.fromNullishOr(session.metadata)),
      playbackState: Effect.sync(() => session.playbackState),
      position: Effect.sync(() => Option.getOrElse(Array.last(positions), () => ({}))),
    }),
  };
};

/**
 * Provides `MediaSession` over a fresh in-memory session, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestMediaSession } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = TestMediaSession.Control.use((control) => control.press("play"))
 * Effect.runPromise(Effect.provide(program, TestMediaSession.layer())).then(console.log) // false
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<MediaSession | Control> =>
  Layer.syncContext(() => {
    const { mediaSession, control } = make(options);
    return Context.make(MediaSession, mediaSession).pipe(Context.add(Control, control));
  });
