/**
 * The Window Management API (`getScreenDetails`) as an Effect service: every
 * screen the device has, where each sits, and which one this window is on.
 *
 * Only desktop Chromium ships it, behind the `window-management` permission.
 * `supported: false` is the common case. To show an element fullscreen on
 * one of the screens, pass it to `Fullscreen.enter`.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { reasonOf, watch } from "./internal/dom.ts";
import { ambientScreens } from "./internal/globals.ts";

/**
 * Where a screen sits and how large it is, in CSS pixels. `left` and `top` are
 * from the corner of the primary screen, and the `avail` members leave out what
 * the system keeps, such as a taskbar.
 *
 * @since 0.15.0
 * @category models
 */
export interface ScreenDetailedLike {
  readonly label: string;
  readonly isPrimary: boolean;
  readonly isInternal: boolean;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly availLeft: number;
  readonly availTop: number;
  readonly availWidth: number;
  readonly availHeight: number;
  readonly devicePixelRatio: number;
}

/**
 * A screen, as it was when it was read. `source` is the browser's own live
 * `ScreenDetailed`, which `requestFullscreen` takes.
 *
 * @since 0.15.0
 * @category models
 */
export interface ScreenInfo extends ScreenDetailedLike {
  readonly source: ScreenDetailedLike;
}

/**
 * Every screen, and the one this window is on.
 *
 * @since 0.15.0
 * @category models
 */
export interface ScreensState {
  readonly screens: ReadonlyArray<ScreenInfo>;
  readonly current: ScreenInfo;
}

/**
 * The structural slice of a `ScreenDetails` this module reads.
 *
 * @since 0.15.0
 * @category models
 */
export interface ScreenDetailsLike extends Stream.EventListener {
  readonly screens: ReadonlyArray<ScreenDetailedLike>;
  readonly currentScreen: ScreenDetailedLike;
}

/**
 * What {@link make} reads: `window.getScreenDetails`, bound, and
 * `screen.isExtended`.
 *
 * @since 0.15.0
 * @category models
 */
export interface ScreensEnvironment {
  readonly getScreenDetails: () => Promise<ScreenDetailsLike>;
  readonly isExtended: () => boolean;
}

/**
 * Why the screens could not be read.
 *
 * - `Unsupported` — the agent has no `getScreenDetails`.
 * - `NotAllowed` — the user or a policy refused the permission, or the page had
 *   no user gesture to ask with.
 * - `Failed` — any other rejection; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type ScreensErrorReason = "Unsupported" | "NotAllowed" | "Failed";

/**
 * The screens could not be read. `cause` carries the browser's rejection,
 * where there was one.
 *
 * @since 0.15.0
 * @category errors
 */
export class ScreensError extends Schema.TaggedError<
  ScreensError,
  { readonly brand: unique symbol }
>()("ScreensError", {
  reason: Schema.Literals(["Unsupported", "NotAllowed", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const screensError = (reason: ScreensErrorReason, cause: unknown) =>
  new ScreensError({ reason, cause, message: `screens: ${reason}` });

const REJECTION_REASONS = {
  NotAllowedError: "NotAllowed",
  SecurityError: "NotAllowed",
} satisfies Readonly<Record<string, ScreensErrorReason>>;

/**
 * The screens service. Provide {@link layer} in a page, or `TestScreens.layer`
 * from `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — whether the agent has `getScreenDetails`.
 * - `isExtended` — whether the device has more than one screen. It asks for
 *   nothing, and is `false` where the agent does not say.
 * - `details` — the screens now, then after each `screenschange` (one was added
 *   or removed) and `currentscreenchange` (the window moved to another, or its
 *   own changed). Asks for the permission the first time. A change to a screen
 *   the window is not on is not reported until the next of these.
 *
 * @since 0.15.0
 * @category services
 */
export class Screens extends Context.Service<
  Screens,
  {
    readonly supported: boolean;
    readonly isExtended: Effect.Effect<boolean>;
    readonly details: Stream.Stream<ScreensState, ScreensError>;
  }
>()("@thomasfosterau/effect-platform-browser/Screens") {}

const geometry = (screen: ScreenDetailedLike): ScreenDetailedLike => ({
  label: screen.label,
  isPrimary: screen.isPrimary,
  isInternal: screen.isInternal,
  left: screen.left,
  top: screen.top,
  width: screen.width,
  height: screen.height,
  availLeft: screen.availLeft,
  availTop: screen.availTop,
  availWidth: screen.availWidth,
  availHeight: screen.availHeight,
  devicePixelRatio: screen.devicePixelRatio,
});

const toScreenInfo = (source: ScreenDetailedLike): ScreenInfo => ({ ...geometry(source), source });

const sameScreen = (self: ScreenInfo, that: ScreenInfo): boolean =>
  self.source === that.source && Equal.equals(geometry(self), geometry(that));

const sameScreens = Array.makeEquivalence(sameScreen);

const sameState = (self: ScreensState, that: ScreensState): boolean =>
  sameScreen(self.current, that.current) && sameScreens(self.screens, that.screens);

const unsupported = (): Screens["Service"] =>
  Screens.of({
    supported: false,
    isExtended: Effect.succeed(false),
    details: Stream.fail(screensError("Unsupported", undefined)),
  });

/**
 * Builds the {@link Screens} service over a {@link ScreensEnvironment};
 * `undefined` builds the unsupported service. {@link layer} passes the ambient
 * one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Screens } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Screens.make().isExtended).then(console.log) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (environment?: ScreensEnvironment): Screens["Service"] => {
  if (environment === undefined) return unsupported();
  return Screens.of({
    supported: true,
    isExtended: Effect.sync(environment.isExtended),
    details: Stream.unwrap(
      Effect.map(
        Effect.tryPromise({
          try: environment.getScreenDetails,
          catch: (cause) => screensError(reasonOf(cause, REJECTION_REASONS, "Failed"), cause),
        }),
        (details) =>
          watch(
            details,
            ["screenschange", "currentscreenchange"],
            (): ScreensState => ({
              screens: Array.map(details.screens, toScreenInfo),
              current: toScreenInfo(details.currentScreen),
            }),
            sameState,
          ),
      ),
    ),
  });
};

/**
 * The {@link Screens} service over the ambient `getScreenDetails` and `screen`;
 * reports `supported: false` where there is none, which is everywhere but
 * desktop Chromium.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Screens } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.map(Screens.Screens, (screens) => screens.supported)
 * Effect.runPromise(Effect.provide(program, Screens.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<Screens> = Layer.sync(Screens, () =>
  make(Option.getOrUndefined(ambientScreens())),
);

/**
 * Whether the device has more than one screen, from the {@link Screens}
 * service, without asking for a permission.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Screens } from "@thomasfosterau/effect-platform-browser"
 * import { TestScreens } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const two = TestScreens.layer({ screens: [{ label: "Laptop" }, { label: "Projector" }] })
 * Effect.runPromise(Effect.provide(Screens.isExtended, two)).then(console.log) // true
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const isExtended: Effect.Effect<boolean, never, Screens> = Effect.flatMap(
  Screens,
  (screens) => screens.isExtended,
);

/**
 * The screens now, then each change, from the {@link Screens} service.
 *
 * @example
 * ```ts
 * import * as Array from "effect/Array"
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import * as Stream from "effect/Stream"
 * import { Fullscreen, Screens } from "@thomasfosterau/effect-platform-browser"
 *
 * // Shows `slides` on a screen the window is not on, where there is one.
 * export const present = (slides: Element) =>
 *   Effect.gen(function* () {
 *     const now = yield* Stream.runHead(Screens.details)
 *     const other = Option.flatMap(now, ({ screens, current }) =>
 *       Array.findFirst(screens, (screen) => screen.source !== current.source),
 *     )
 *     yield* Effect.never.pipe(
 *       Fullscreen.withFullscreen(slides, Option.match(other, {
 *         onNone: () => ({}),
 *         onSome: (screen) => ({ screen }),
 *       })),
 *     )
 *   })
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const details: Stream.Stream<ScreensState, ScreensError, Screens> = Stream.unwrap(
  Effect.map(Screens, (screens) => screens.details),
);
