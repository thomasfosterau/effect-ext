/**
 * The Gamepad API as an Effect service: which pads are connected, what is
 * pressed on each at every animation frame, and rumble.
 *
 * The browser has no event for a button or a stick: a page has to ask at each
 * frame. {@link states} does, and says nothing while there is no pad or
 * nothing has moved. A pad stays hidden until the user presses something on
 * it with the page in front.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Types from "effect/Types";
import * as Frames from "./Frames.ts";
import { reasonOf } from "./internal/dom.ts";
import { listen } from "./internal/events.ts";
import { ambientGamepads } from "./internal/globals.ts";

/**
 * The slice of a pad's motor this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface ActuatorLike {
  playEffect(type: "dual-rumble", params: GamepadEffectParameters): Promise<string>;
  reset(): Promise<string>;
}

/**
 * The slice of a `Gamepad` this module reads. `vibrationActuator` is `null`
 * or missing on a pad with no motor.
 *
 * @since 0.15.0
 * @category models
 */
export interface GamepadLike {
  readonly index: number;
  readonly id: string;
  readonly mapping: string;
  readonly timestamp: number;
  readonly buttons: ReadonlyArray<ButtonState>;
  readonly axes: ReadonlyArray<number>;
  readonly vibrationActuator?: ActuatorLike | null;
}

/**
 * What {@link make} builds over: `navigator.getGamepads`, whose empty slots
 * are `null`, and the window its connection events fire on.
 *
 * @since 0.15.0
 * @category models
 */
export interface GamepadsEnvironment {
  readonly window: Stream.EventListener<any>;
  readonly getGamepads: () => ReadonlyArray<GamepadLike | null>;
}

/**
 * One button. `value` is how far down it is, from 0 to 1.
 *
 * @since 0.15.0
 * @category models
 */
export interface ButtonState {
  readonly pressed: boolean;
  readonly touched: boolean;
  readonly value: number;
}

/**
 * A pad as it was at one moment. A `mapping` of `"standard"` means the
 * buttons and axes are in the standard order; `""` that they are in the
 * device's own.
 *
 * @since 0.15.0
 * @category models
 */
export interface GamepadState {
  readonly index: number;
  readonly id: string;
  readonly mapping: string;
  readonly timestamp: number;
  readonly buttons: ReadonlyArray<ButtonState>;
  readonly axes: ReadonlyArray<number>;
}

/**
 * A pad plugged in or out.
 *
 * @since 0.15.0
 * @category models
 */
export interface Connection {
  readonly type: "connected" | "disconnected";
  readonly index: number;
  readonly id: string;
}

/**
 * A rumble: how long, and how hard each motor turns, from 0 to 1. The strong
 * motor is the low one, the weak motor the high.
 *
 * @since 0.15.0
 * @category models
 */
export interface Rumble {
  readonly duration: Duration.Input;
  readonly strongMagnitude?: number;
  readonly weakMagnitude?: number;
}

/**
 * Why a pad could not be read or shaken.
 *
 * - `Unsupported` — the agent has no Gamepad API, or the pad no motor.
 * - `NotAllowed` — a permissions policy forbids it.
 * - `NotFound` — no pad is connected at that index.
 * - `InvalidRequest` — a magnitude outside 0 to 1, or too long a rumble.
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type GamepadErrorReason =
  | "Unsupported"
  | "NotAllowed"
  | "NotFound"
  | "InvalidRequest"
  | "Failed";

/**
 * A pad that could not be read or shaken.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Gamepads } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.flip(Gamepads.make().connected)).then((error) =>
 *   console.log(error.reason), // "Unsupported"
 * )
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class GamepadError extends Schema.TaggedError<
  GamepadError,
  { readonly brand: unique symbol }
>()("GamepadError", {
  reason: Schema.Literals(["Unsupported", "NotAllowed", "NotFound", "InvalidRequest", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const failure = (reason: GamepadErrorReason, cause: unknown): GamepadError =>
  new GamepadError({ reason, cause, message: `gamepad: ${reason}` });

const REASONS = {
  SecurityError: "NotAllowed",
  NotSupportedError: "Unsupported",
  TypeError: "InvalidRequest",
  RangeError: "InvalidRequest",
} as const satisfies Record<string, GamepadErrorReason>;

const toError = (cause: unknown): GamepadError =>
  failure(reasonOf(cause, REASONS, "Failed"), cause);

/**
 * The gamepads service. Provide {@link layer} in a page, or
 * `TestGamepads.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — whether the agent has the API.
 * - `connected` — the pads connected now, as they are now.
 * - `connections` — each pad plugged in or out.
 * - `rumble` — shakes a pad for a while.
 *
 * @since 0.15.0
 * @category services
 */
export class Gamepads extends Context.Service<
  Gamepads,
  {
    readonly supported: boolean;
    readonly connected: Effect.Effect<ReadonlyArray<GamepadState>, GamepadError>;
    readonly connections: Stream.Stream<Connection, GamepadError>;
    readonly rumble: (index: number, effect: Rumble) => Effect.Effect<void, GamepadError>;
  }
>()("@thomasfosterau/effect-platform-browser/Gamepads") {}

const snapshot = (pad: GamepadLike): GamepadState => ({
  index: pad.index,
  id: pad.id,
  mapping: pad.mapping,
  timestamp: pad.timestamp,
  buttons: Array.map(pad.buttons, ({ pressed, touched, value }) => ({ pressed, touched, value })),
  axes: Array.copy(pad.axes),
});

/** Chromium answers a rumble it can't do, where others reject. */
const refusal = (answer: string): Effect.Effect<void, GamepadError> =>
  answer === "invalid-parameter"
    ? Effect.fail(failure("InvalidRequest", answer))
    : answer === "not-supported"
      ? Effect.fail(failure("Unsupported", answer))
      : Effect.void;

const effectParameters = (effect: Rumble): GamepadEffectParameters => {
  const parameters: Types.Mutable<GamepadEffectParameters> = {
    duration: Duration.toMillis(effect.duration),
  };
  if (effect.strongMagnitude !== undefined) parameters.strongMagnitude = effect.strongMagnitude;
  if (effect.weakMagnitude !== undefined) parameters.weakMagnitude = effect.weakMagnitude;
  return parameters;
};

const unsupported = failure("Unsupported", undefined);

const over = ({ window, getGamepads }: GamepadsEnvironment): Gamepads["Service"] => {
  const pads = Effect.map(Effect.try({ try: getGamepads, catch: toError }), (slots) =>
    Array.getSomes(Array.map(slots, Option.fromNullOr)),
  );
  const changes = (type: Connection["type"]) =>
    Stream.map(
      listen<Event & { readonly gamepad: GamepadLike }>(window, `gamepad${type}`),
      ({ gamepad }): Connection => ({ type, index: gamepad.index, id: gamepad.id }),
    );
  return Gamepads.of({
    supported: true,
    connected: Effect.map(pads, Array.map(snapshot)),
    connections: Stream.merge(changes("connected"), changes("disconnected")),
    rumble: Effect.fnUntraced(function* (index, effect) {
      const found = Array.findFirst(yield* pads, (pad) => pad.index === index);
      const pad = yield* Effect.mapError(Effect.fromOption(found), () =>
        failure("NotFound", undefined),
      );
      const actuator = yield* Effect.mapError(
        Effect.fromNullishOr(pad.vibrationActuator),
        () => unsupported,
      );
      const answer = yield* Effect.tryPromise({
        try: () => actuator.playEffect("dual-rumble", effectParameters(effect)),
        catch: toError,
      }).pipe(
        Effect.onInterrupt(() =>
          Effect.ignore(Effect.tryPromise({ try: () => actuator.reset(), catch: toError })),
        ),
      );
      yield* refusal(answer);
    }),
  });
};

/**
 * Builds the {@link Gamepads} service over the window; without one, every
 * call fails `Unsupported`. {@link layer} passes the ambient one.
 *
 * @example
 * ```ts
 * import { Gamepads } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(Gamepads.make().supported) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (environment?: GamepadsEnvironment): Gamepads["Service"] =>
  environment === undefined
    ? Gamepads.of({
        supported: false,
        connected: Effect.fail(unsupported),
        connections: Stream.fail(unsupported),
        rumble: () => Effect.fail(unsupported),
      })
    : over(environment);

/**
 * The {@link Gamepads} service over `navigator.getGamepads`; reports
 * `supported: false` where there is none.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Gamepads } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Gamepads.Gamepads.useSync((gamepads) => gamepads.supported)
 * Effect.runPromise(Effect.provide(program, Gamepads.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<Gamepads> = Layer.sync(Gamepads, () =>
  make(Option.getOrUndefined(ambientGamepads())),
);

/**
 * The pads connected now, as they are now.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Gamepads } from "@thomasfosterau/effect-platform-browser"
 * import { TestGamepads } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestGamepads.Control
 *   yield* control.connect("Pad")
 *   return yield* Gamepads.connected
 * })
 * Effect.runPromise(Effect.provide(program, TestGamepads.layer())).then((pads) =>
 *   console.log(pads.map(({ id }) => id)), // ["Pad"]
 * )
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const connected: Effect.Effect<
  ReadonlyArray<GamepadState>,
  GamepadError,
  Gamepads
> = Gamepads.use((gamepads) => gamepads.connected);

/**
 * Each pad plugged in or out while the stream runs. A pad already plugged in
 * is announced at its first press.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { Gamepads } from "@thomasfosterau/effect-platform-browser"
 * import { TestGamepads } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestGamepads.Control
 *   const first = yield* Effect.forkChild(Stream.runHead(Gamepads.connections))
 *   yield* Effect.sleep("1 millis")
 *   yield* control.connect("Pad")
 *   return yield* Fiber.join(first)
 * })
 * Effect.runPromise(Effect.provide(program, TestGamepads.layer())).then(console.log)
 * // Some({ type: "connected", index: 0, id: "Pad" })
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const connections: Stream.Stream<Connection, GamepadError, Gamepads> = Stream.unwrap(
  Gamepads.useSync((gamepads) => gamepads.connections),
);

const sameReading = (self: GamepadState, that: GamepadState): boolean =>
  self.index === that.index && self.id === that.id && self.timestamp === that.timestamp;

/**
 * Every connected pad, read at each animation frame and emitted when one has
 * changed. Nothing is emitted while no pad is connected, and nothing is read
 * once the stream ends or while the tab is hidden.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Layer from "effect/Layer"
 * import * as Stream from "effect/Stream"
 * import { Gamepads } from "@thomasfosterau/effect-platform-browser"
 * import { TestFrames, TestGamepads } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestGamepads.Control
 *   const index = yield* control.connect("Pad")
 *   yield* control.press(index, 0)
 *   const first = yield* Effect.forkChild(Stream.runCollect(Stream.take(Gamepads.states, 1)))
 *   yield* (yield* TestFrames.Control).frame()
 *   return yield* Fiber.join(first)
 * })
 * const layer = Layer.merge(TestGamepads.layer(), TestFrames.layer())
 * Effect.runPromise(Effect.provide(program, layer)).then(([pads]) =>
 *   console.log(pads.map(({ buttons }) => buttons[0]?.pressed)), // [true]
 * )
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const states: Stream.Stream<
  ReadonlyArray<GamepadState>,
  GamepadError | Frames.FramesError,
  Gamepads | Frames.Frames
> = Frames.ticks.pipe(
  Stream.mapEffect(() => connected),
  Stream.changesWith(Array.makeEquivalence(sameReading)),
  Stream.filter(Array.isReadonlyArrayNonEmpty),
);

/**
 * Shakes the pad at `index`, and waits for it to stop. Interrupting it stops
 * the motors. A later rumble cuts this one short, without an error.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Gamepads } from "@thomasfosterau/effect-platform-browser"
 * import { TestGamepads } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestGamepads.Control
 *   const index = yield* control.connect("Pad")
 *   yield* Gamepads.rumble(index, { duration: "200 millis", strongMagnitude: 1 })
 *   return yield* control.rumbles
 * })
 * Effect.runPromise(Effect.provide(program, TestGamepads.layer())).then(console.log)
 * // [{ duration: 200, strongMagnitude: 1 }]
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const rumble = (
  index: number,
  effect: Rumble,
): Effect.Effect<void, GamepadError, Gamepads> =>
  Gamepads.use((gamepads) => gamepads.rumble(index, effect));
