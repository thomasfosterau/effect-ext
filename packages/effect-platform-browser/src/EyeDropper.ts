/**
 * The EyeDropper API as an Effect service: the user picks a colour from
 * anywhere on their screen, outside the page too.
 *
 * Only desktop Chromium ships it, from a user gesture. `supported: false` is
 * the common case, so keep an `<input type="color">` beside it.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { reasonOf } from "./internal/dom.ts";
import { ambientEyeDropper } from "./internal/globals.ts";

/**
 * The structural slice of an `EyeDropper` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface EyeDropperInstanceLike {
  open(options: { readonly signal: AbortSignal }): Promise<{ readonly sRGBHex: string }>;
}

/**
 * The structural slice of the `EyeDropper` constructor.
 *
 * @since 0.15.0
 * @category models
 */
export type EyeDropperLike = new () => EyeDropperInstanceLike;

/**
 * Why no colour could be picked.
 *
 * - `Unsupported` — the agent has no `EyeDropper`.
 * - `NotAllowed` — no transient user activation: call it from a click handler.
 * - `InvalidState` — an eyedropper is already open.
 * - `Failed` — any other rejection; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type EyeDropperErrorReason = "Unsupported" | "NotAllowed" | "InvalidState" | "Failed";

/**
 * An eyedropper that could not be used. `cause` carries the browser's
 * rejection, where there was one.
 *
 * @since 0.15.0
 * @category errors
 */
export class EyeDropperError extends Schema.TaggedError<
  EyeDropperError,
  { readonly brand: unique symbol }
>()("EyeDropperError", {
  reason: Schema.Literals(["Unsupported", "NotAllowed", "InvalidState", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const eyeDropperError = (reason: EyeDropperErrorReason, cause: unknown) =>
  new EyeDropperError({ reason, cause, message: `eyedropper: ${reason}` });

const REJECTION_REASONS = {
  NotAllowedError: "NotAllowed",
  SecurityError: "NotAllowed",
  InvalidStateError: "InvalidState",
} satisfies Readonly<Record<string, EyeDropperErrorReason>>;

/**
 * The eyedropper service. Provide {@link layer} in a page, or
 * `TestEyeDropper.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — whether the agent has `EyeDropper`.
 * - `pick` — opens the eyedropper and waits for the user: the colour as sRGB
 *   hex (`"#ff8800"`), or `None` when they press Esc. Interruption closes it.
 *
 * @since 0.15.0
 * @category services
 */
export class EyeDropper extends Context.Service<
  EyeDropper,
  {
    readonly supported: boolean;
    readonly pick: Effect.Effect<Option.Option<string>, EyeDropperError>;
  }
>()("@thomasfosterau/effect-platform-browser/EyeDropper") {}

/** The browser rejects with an `AbortError` when the user presses Esc. */
const isCancelled = (error: EyeDropperError): boolean =>
  Predicate.hasProperty(error.cause, "name") && error.cause.name === "AbortError";

/**
 * Builds the {@link EyeDropper} service over an `EyeDropper` constructor;
 * `undefined` builds the unsupported service. {@link layer} passes the ambient
 * one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { EyeDropper } from "@thomasfosterau/effect-platform-browser"
 *
 * const eyeDropper = EyeDropper.make()
 * Effect.runPromise(Effect.flip(eyeDropper.pick)).then(
 *   (error) => console.log(error.reason), // "Unsupported"
 * )
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (Dropper?: EyeDropperLike): EyeDropper["Service"] =>
  EyeDropper.of(
    Dropper === undefined
      ? { supported: false, pick: Effect.fail(eyeDropperError("Unsupported", undefined)) }
      : {
          supported: true,
          pick: Effect.tryPromise({
            try: (signal) => new Dropper().open({ signal }),
            catch: (cause) => eyeDropperError(reasonOf(cause, REJECTION_REASONS, "Failed"), cause),
          }).pipe(
            Effect.map(({ sRGBHex }) => Option.some(sRGBHex)),
            Effect.catchIf(isCancelled, () => Effect.succeedNone),
          ),
        },
  );

/**
 * The {@link EyeDropper} service over the ambient `EyeDropper`; reports
 * `supported: false` where there is none, which is everywhere but desktop
 * Chromium.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { EyeDropper } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.map(EyeDropper.EyeDropper, (eyeDropper) => eyeDropper.supported)
 * Effect.runPromise(Effect.provide(program, EyeDropper.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<EyeDropper> = Layer.sync(EyeDropper, () =>
  make(Option.getOrUndefined(ambientEyeDropper())),
);

/**
 * Opens the eyedropper and waits for the user, through the
 * {@link EyeDropper} service: the colour as sRGB hex, or `None` when they press
 * Esc. Call it from a user gesture.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { EyeDropper } from "@thomasfosterau/effect-platform-browser"
 * import { TestEyeDropper } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestEyeDropper.Control
 *   yield* control.pick("#ff8800")
 *   return yield* EyeDropper.pick
 * })
 * Effect.runPromise(Effect.provide(program, TestEyeDropper.layer())).then(console.log)
 * // { _id: "Option", _tag: "Some", value: "#ff8800" }
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const pick: Effect.Effect<
  Option.Option<string>,
  EyeDropperError,
  EyeDropper
> = Effect.flatMap(EyeDropper, (eyeDropper) => eyeDropper.pick);
