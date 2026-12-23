/**
 * The Keyboard API (Chromium only) as an Effect service: take keys the system
 * would keep, such as Esc and Alt+Tab, while the page is fullscreen, and find
 * out what each physical key types.
 *
 * A key lock has effect only in fullscreen, so run it inside
 * `Fullscreen.withFullscreen`. The user can still leave by holding Esc.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { reasonOf } from "./internal/dom.ts";
import { ambientKeyboard } from "./internal/globals.ts";

/**
 * The slice of `navigator.keyboard` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface KeyboardLike {
  lock(codes?: ReadonlyArray<string>): Promise<void>;
  unlock(): void;
  getLayoutMap(): Promise<Iterable<readonly [string, string]>>;
}

/**
 * Why the keyboard refused.
 *
 * - `Unsupported` — the agent has no Keyboard API.
 * - `NotAllowed` — a permissions policy forbids it.
 * - `InvalidRequest` — a code that is not a `KeyboardEvent.code`.
 * - `InvalidState` — a page inside a frame, or no longer active.
 * - `Aborted` — another lock replaced this one before it was granted.
 * - `Failed` — any other rejection; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type KeyboardErrorReason =
  | "Unsupported"
  | "NotAllowed"
  | "InvalidRequest"
  | "InvalidState"
  | "Aborted"
  | "Failed";

/**
 * A key lock or a layout that was not given.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Keyboard } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.flip(Keyboard.make().layoutMap)).then((error) =>
 *   console.log(error.reason), // "Unsupported"
 * )
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class KeyboardError extends Schema.TaggedError<
  KeyboardError,
  { readonly brand: unique symbol }
>()("KeyboardError", {
  reason: Schema.Literals([
    "Unsupported",
    "NotAllowed",
    "InvalidRequest",
    "InvalidState",
    "Aborted",
    "Failed",
  ]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const failure = (reason: KeyboardErrorReason, cause: unknown): KeyboardError =>
  new KeyboardError({ reason, cause, message: `keyboard: ${reason}` });

const REASONS = {
  NotAllowedError: "NotAllowed",
  SecurityError: "NotAllowed",
  InvalidAccessError: "InvalidRequest",
  InvalidStateError: "InvalidState",
  AbortError: "Aborted",
} as const satisfies Record<string, KeyboardErrorReason>;

const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, KeyboardError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => failure(reasonOf(cause, REASONS, "Failed"), cause),
  });

/**
 * The keyboard service. Provide {@link layer} in a page, or
 * `TestKeyboard.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — whether the agent has the API.
 * - `lockKeys` — takes keys from the system until the scope closes.
 * - `layoutMap` — what each physical key types, by `KeyboardEvent.code`.
 *
 * @since 0.15.0
 * @category services
 */
export class Keyboard extends Context.Service<
  Keyboard,
  {
    readonly supported: boolean;
    readonly lockKeys: (
      codes?: ReadonlyArray<string>,
    ) => Effect.Effect<void, KeyboardError, Scope.Scope>;
    readonly layoutMap: Effect.Effect<HashMap.HashMap<string, string>, KeyboardError>;
  }
>()("@thomasfosterau/effect-platform-browser/Keyboard") {}

const over = (keyboard: KeyboardLike): Keyboard["Service"] => {
  // The page has one lock, which each call replaces: only the scope that set
  // it last may release it.
  const state = { latest: 0 };
  return Keyboard.of({
    supported: true,
    lockKeys: (codes) =>
      Effect.asVoid(
        Effect.acquireRelease(
          Effect.map(
            attempt(() => keyboard.lock(codes)),
            () => {
              state.latest += 1;
              return state.latest;
            },
          ),
          (mine) =>
            Effect.sync(() => {
              if (state.latest === mine) keyboard.unlock();
            }),
        ),
      ),
    layoutMap: Effect.map(
      attempt(() => keyboard.getLayoutMap()),
      HashMap.fromIterable,
    ),
  });
};

/**
 * Builds the {@link Keyboard} service over a keyboard; without one, every
 * call fails `Unsupported`. {@link layer} passes the navigator's.
 *
 * @example
 * ```ts
 * import { Keyboard } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(Keyboard.make().supported) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (keyboard?: KeyboardLike): Keyboard["Service"] =>
  keyboard === undefined
    ? Keyboard.of({
        supported: false,
        lockKeys: () => Effect.fail(failure("Unsupported", undefined)),
        layoutMap: Effect.fail(failure("Unsupported", undefined)),
      })
    : over(keyboard);

/**
 * The {@link Keyboard} service over `navigator.keyboard`; reports
 * `supported: false` where there is none (outside Chromium).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Keyboard } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Keyboard.Keyboard.useSync((keyboard) => keyboard.supported)
 * Effect.runPromise(Effect.provide(program, Keyboard.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<Keyboard> = Layer.sync(Keyboard, () =>
  make(Option.getOrUndefined(ambientKeyboard())),
);

/**
 * Takes the keys with these `KeyboardEvent.code`s (every key without any)
 * from the system until the scope closes, while the page is fullscreen. A
 * later call replaces the keys, and then this one's scope leaves them alone.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Fullscreen, Keyboard } from "@thomasfosterau/effect-platform-browser"
 *
 * // A game that keeps Esc for its menu, from a click.
 * const play = <E, R>(canvas: HTMLElement, game: Effect.Effect<void, E, R>) =>
 *   Effect.andThen(Keyboard.lockKeys(["Escape"]), game).pipe(
 *     Effect.scoped,
 *     Fullscreen.withFullscreen(canvas),
 *   )
 * console.log(typeof play) // "function"
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const lockKeys = (
  codes?: ReadonlyArray<string>,
): Effect.Effect<void, KeyboardError, Keyboard | Scope.Scope> =>
  Keyboard.use((keyboard) => keyboard.lockKeys(codes));

/**
 * What each physical key types in the user's layout, by
 * `KeyboardEvent.code`: to show "Z to jump" on the key a German keyboard
 * labels Y.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as HashMap from "effect/HashMap"
 * import { Keyboard } from "@thomasfosterau/effect-platform-browser"
 * import { TestKeyboard } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.map(Keyboard.layoutMap, HashMap.get("KeyY"))
 * Effect.runPromise(
 *   Effect.provide(program, TestKeyboard.layer({ layout: { KeyY: "z" } })),
 * ).then(console.log) // Some("z")
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const layoutMap: Effect.Effect<
  HashMap.HashMap<string, string>,
  KeyboardError,
  Keyboard
> = Keyboard.use((keyboard) => keyboard.layoutMap);
