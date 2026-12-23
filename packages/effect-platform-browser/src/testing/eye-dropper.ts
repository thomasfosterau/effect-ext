/**
 * An in-memory `EyeDropper` for tests of code that uses `EyeDropper`:
 * {@link layer} provides the real adapter over it, plus {@link Control}, which
 * picks as the user would.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { EyeDropper, type EyeDropperLike, make as makeEyeDropper } from "../EyeDropper.ts";

/**
 * The in-memory eyedropper's setup: `supported` (default `true`) builds the
 * unsupported service when `false`.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
}

/**
 * Drives the in-memory eyedropper. An answer goes to the eyedropper that is
 * open, else to the next one; with none given, it stays open.
 *
 * - `pick(color)` — the user picks `color`, as sRGB hex.
 * - `cancel` — the user presses Esc.
 * - `deny(name)` — the browser refuses, with a `DOMException` of this name
 *   (default `"NotAllowedError"`, for no user gesture).
 * - `open` — whether the eyedropper is open.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly pick: (color: string) => Effect.Effect<void>;
    readonly cancel: Effect.Effect<void>;
    readonly deny: (name?: string) => Effect.Effect<void>;
    readonly open: Effect.Effect<boolean>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/EyeDropperControl") {}

/**
 * What {@link make} builds: the `EyeDropper` service over the in-memory
 * constructor, and the {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly eyeDropper: EyeDropper["Service"];
  readonly control: Control["Service"];
}

type Answer = (user: User) => void;

/** What settles the eyedropper that is open. */
interface User {
  readonly pick: (picked: { readonly sRGBHex: string }) => void;
  readonly refuse: (cause: DOMException) => void;
}

interface State {
  open: Option.Option<User>;
}

const refuse =
  (name: string): Answer =>
  (user) =>
    user.refuse(new DOMException("the eyedropper was closed", name));

/**
 * Builds an in-memory `EyeDropper`: the `EyeDropper` service over it, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestEyeDropper } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { eyeDropper, control } = TestEyeDropper.make()
 * Effect.runPromise(Effect.andThen(control.cancel, eyeDropper.pick)).then(console.log)
 * // { _id: "Option", _tag: "None" }
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const state: State = { open: Option.none() };
  const answers: Array<Answer> = [];
  const settle = (answer: Answer): void => {
    const { open } = state;
    state.open = Option.none();
    Option.map(open, answer);
  };
  const Dropper: EyeDropperLike = class {
    open({ signal }: { readonly signal: AbortSignal }): Promise<{ readonly sRGBHex: string }> {
      return new Promise((resolve, reject) => {
        state.open = Option.some({ pick: resolve, refuse: reject });
        signal.addEventListener("abort", () => settle(refuse("AbortError")), { once: true });
        Option.map(Option.fromUndefinedOr(answers.shift()), settle);
      });
    }
  };
  const answer = (next: Answer): Effect.Effect<void> =>
    Effect.sync(() => {
      if (Option.isSome(state.open)) settle(next);
      else answers.push(next);
    });
  return {
    eyeDropper: makeEyeDropper(options?.supported === false ? undefined : Dropper),
    control: Control.of({
      pick: (color) => answer((user) => user.pick({ sRGBHex: color })),
      cancel: answer(refuse("AbortError")),
      deny: (name = "NotAllowedError") => answer(refuse(name)),
      open: Effect.sync(() => Option.isSome(state.open)),
    }),
  };
};

/**
 * Provides `EyeDropper` over a fresh in-memory eyedropper, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { EyeDropper } from "@thomasfosterau/effect-platform-browser"
 * import { TestEyeDropper } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestEyeDropper.Control
 *   yield* control.deny()
 *   return yield* Effect.flip(EyeDropper.pick)
 * })
 * Effect.runPromise(Effect.provide(program, TestEyeDropper.layer())).then((error) =>
 *   console.log(error.reason), // "NotAllowed"
 * )
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<EyeDropper | Control> =>
  Layer.syncContext(() => {
    const { eyeDropper, control } = make(options);
    return Context.make(EyeDropper, eyeDropper).pipe(Context.add(Control, control));
  });
