/**
 * Gamepads a test plugs in and presses, for code that uses `Gamepads`:
 * {@link layer} provides the real adapter over them, plus {@link Control}.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  type ButtonState,
  type Connection,
  type GamepadLike,
  Gamepads,
  make as makeGamepads,
} from "../Gamepads.ts";

/**
 * How the agent behaves. `supported: false` removes the API; `denied` makes
 * a permissions policy forbid it; `hold` makes every rumble last until it is
 * interrupted, where by default it is over at once.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly denied?: boolean;
  readonly hold?: boolean;
}

/**
 * The pad to plug in: `buttons` (default 17) and `axes` (default 4) are how
 * many it has, as a standard pad does. `rumble` is what its motor answers
 * (default `"complete"`); `motor: false` leaves it without one.
 *
 * @since 0.15.0
 * @category models
 */
export interface PadOptions {
  readonly mapping?: string;
  readonly buttons?: number;
  readonly axes?: number;
  readonly motor?: boolean;
  readonly rumble?: string;
}

/**
 * Drives the pads, each known by the index `connect` gives. An index with no
 * pad is ignored.
 *
 * - `connect`, `disconnect` — plug a pad in or out, firing the event.
 * - `press` — pushes a button down (`value`, default 1); 0 lets it go.
 * - `move` — moves an axis.
 * - `rumbles` — the parameters of every rumble so far.
 * - `rumbling` — how many rumbles are held and not yet stopped.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly connect: (id: string, options?: PadOptions) => Effect.Effect<number>;
    readonly disconnect: (index: number) => Effect.Effect<void>;
    readonly press: (index: number, button: number, value?: number) => Effect.Effect<void>;
    readonly move: (index: number, axis: number, value: number) => Effect.Effect<void>;
    readonly rumbles: Effect.Effect<ReadonlyArray<GamepadEffectParameters>>;
    readonly rumbling: Effect.Effect<number>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/GamepadsControl") {}

/**
 * What {@link make} builds: the service over the in-memory double, and the
 * {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly gamepads: Gamepads["Service"];
  readonly control: Control["Service"];
}

const released: ButtonState = { pressed: false, touched: false, value: 0 };

const repeat = <A>(count: number, value: A): ReadonlyArray<A> =>
  count === 0 ? [] : Array.replicate(value, count);

/**
 * Builds in-memory pads: the `Gamepads` service over them, and their
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestGamepads } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { gamepads, control } = TestGamepads.make()
 * Effect.runPromise(Effect.andThen(control.connect("Pad"), gamepads.connected)).then((pads) =>
 *   console.log(pads.length), // 1
 * )
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const { supported = true, denied = false, hold = false } = options ?? {};
  const window = new EventTarget();
  // As the browser has it: an unplugged pad leaves a `null` slot.
  const slots: Array<GamepadLike | null> = [];
  const rumbles: Array<GamepadEffectParameters> = [];
  const held: Array<() => void> = [];
  const clock = { now: 0 };
  const tick = (): number => {
    clock.now += 1;
    return clock.now;
  };
  const motor = (answer: string) => ({
    playEffect: (_: "dual-rumble", parameters: GamepadEffectParameters): Promise<string> => {
      rumbles.push(parameters);
      return hold
        ? new Promise((resolve) => held.push(() => resolve("preempted")))
        : Promise.resolve(answer);
    },
    reset: (): Promise<string> => {
      Array.forEach(held.splice(0), (stop) => stop());
      return Promise.resolve("complete");
    },
  });
  const announce = (type: Connection["type"], gamepad: GamepadLike): void => {
    window.dispatchEvent(Object.assign(new Event(`gamepad${type}`), { gamepad }));
  };
  const at = (index: number): Option.Option<GamepadLike> => Option.fromNullishOr(slots[index]);
  const change = (index: number, next: (pad: GamepadLike) => Partial<GamepadLike>) =>
    Effect.sync(() => {
      Option.map(at(index), (pad) => {
        slots[index] = { ...pad, ...next(pad), timestamp: tick() };
      });
    });

  return {
    gamepads: makeGamepads(
      supported
        ? {
            window,
            getGamepads: () => {
              if (denied) throw new DOMException("Forbidden by policy", "SecurityError");
              return slots;
            },
          }
        : undefined,
    ),
    control: Control.of({
      connect: (id, pad) =>
        Effect.sync(() => {
          const index = slots.length;
          const gamepad: GamepadLike = {
            index,
            id,
            mapping: pad?.mapping ?? "standard",
            timestamp: tick(),
            buttons: repeat(pad?.buttons ?? 17, released),
            axes: repeat(pad?.axes ?? 4, 0),
            vibrationActuator: pad?.motor === false ? null : motor(pad?.rumble ?? "complete"),
          };
          slots.push(gamepad);
          announce("connected", gamepad);
          return index;
        }),
      disconnect: (index) =>
        Effect.sync(() => {
          Option.map(at(index), (gamepad) => {
            slots[index] = null;
            announce("disconnected", gamepad);
          });
        }),
      press: (index, button, value = 1) =>
        change(index, ({ buttons }) => ({
          buttons: Array.map(buttons, (state, position) =>
            position === button ? { pressed: value > 0, touched: value > 0, value } : state,
          ),
        })),
      move: (index, axis, value) =>
        change(index, ({ axes }) => ({
          axes: Array.map(axes, (state, position) => (position === axis ? value : state)),
        })),
      rumbles: Effect.sync(() => Array.copy(rumbles)),
      rumbling: Effect.sync(() => held.length),
    }),
  };
};

/**
 * Provides `Gamepads` over in-memory pads (none at first), and their
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Gamepads } from "@thomasfosterau/effect-platform-browser"
 * import { TestGamepads } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * Effect.runPromise(Effect.provide(Gamepads.connected, TestGamepads.layer())).then(console.log) // []
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Gamepads | Control> =>
  Layer.syncContext(() => {
    const { gamepads, control } = make(options);
    return Context.make(Gamepads, gamepads).pipe(Context.add(Control, control));
  });
