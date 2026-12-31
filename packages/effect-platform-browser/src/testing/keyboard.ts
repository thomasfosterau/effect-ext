/**
 * An in-memory `navigator.keyboard` for tests of code that uses `Keyboard`:
 * {@link layer} provides the real adapter over it, plus {@link Control}.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { Keyboard, make as makeKeyboard } from "../Keyboard.ts";

/**
 * The keyboard to pretend to be: `layout` is what each key types, by
 * `KeyboardEvent.code` (default: `KeyQ` types `q`, and so on for `KeyW`
 * and `KeyY`). `supported: false` removes the API.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly layout?: Readonly<Record<string, string>>;
}

/**
 * Drives the keyboard: `locked` is the codes taken from the system (empty
 * for every key), `None` while it has them all; `refuseNext` refuses the
 * next call with a `DOMException` of this name.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly locked: Effect.Effect<Option.Option<ReadonlyArray<string>>>;
    readonly refuseNext: (name: string) => Effect.Effect<void>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/KeyboardControl") {}

/**
 * What {@link make} builds: the service over the in-memory double, and the
 * {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly keyboard: Keyboard["Service"];
  readonly control: Control["Service"];
}

const QWERTY = { KeyQ: "q", KeyW: "w", KeyY: "y" };

interface State {
  locked: Option.Option<ReadonlyArray<string>>;
}

/**
 * Builds an in-memory keyboard: the `Keyboard` service over it, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestKeyboard } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { keyboard, control } = TestKeyboard.make()
 * const program = Effect.andThen(keyboard.lockKeys(["Escape"]), control.locked)
 * Effect.runPromise(Effect.scoped(program)).then(console.log) // Some(["Escape"])
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const { supported = true, layout = QWERTY } = options ?? {};
  const state: State = { locked: Option.none() };
  const refusals: Array<string> = [];
  const answer = <A>(value: () => A): Promise<A> =>
    Option.match(Option.fromUndefinedOr(refusals.shift()), {
      onNone: () => Promise.resolve(value()),
      onSome: (name) => Promise.reject(new DOMException("Refused", name)),
    });
  return {
    keyboard: makeKeyboard(
      supported
        ? {
            lock: (codes = []) =>
              answer(() => {
                state.locked = Option.some(codes);
              }),
            unlock: () => {
              state.locked = Option.none();
            },
            getLayoutMap: () => answer(() => Record.toEntries(layout)),
          }
        : undefined,
    ),
    control: Control.of({
      locked: Effect.sync(() => state.locked),
      refuseNext: (name) =>
        Effect.sync(() => {
          refusals.push(name);
        }),
    }),
  };
};

/**
 * Provides `Keyboard` over an in-memory keyboard, and its {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as HashMap from "effect/HashMap"
 * import { Keyboard } from "@thomasfosterau/effect-platform-browser"
 * import { TestKeyboard } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const french = TestKeyboard.layer({ layout: { KeyQ: "a" } })
 * Effect.runPromise(Effect.provide(Keyboard.layoutMap, french)).then((layout) =>
 *   console.log(HashMap.get(layout, "KeyQ")), // Some("a")
 * )
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Keyboard | Control> =>
  Layer.syncContext(() => {
    const { keyboard, control } = make(options);
    return Context.make(Keyboard, keyboard).pipe(Context.add(Control, control));
  });
