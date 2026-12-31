/**
 * In-memory screens for tests of code that uses `Screens`: {@link layer}
 * provides the real adapter over an in-memory `getScreenDetails`, plus
 * {@link Control}, which plugs screens in and moves the window between them.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { make as makeScreens, type ScreenDetailedLike, Screens } from "../Screens.ts";

/**
 * The in-memory screens' setup.
 *
 * - `supported` (default `true`) — builds the unsupported service when `false`.
 * - `allow` (default `true`) — whether the user grants the permission.
 * - `screens` (default one) — each a 1920 by 1080 screen but for what is given,
 *   the first of them primary, laid left to right.
 * - `current` (default `0`) — the index of the one the window is on.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly allow?: boolean;
  readonly screens?: Array.NonEmptyReadonlyArray<Partial<ScreenDetailedLike>>;
  readonly current?: number;
}

/**
 * Drives the in-memory screens.
 *
 * - `plug(screens, current?)` — replaces the screens, as {@link Options} gives
 *   them, firing `screenschange` and `currentscreenchange`.
 * - `move(index)` — moves the window to another, firing `currentscreenchange`.
 *   An index with no screen is the first.
 *   An index there is no screen for is the first.
 * - `setAllowed(allowed)` — whether the user grants the permission.
 * - `listeners` — how many listeners are attached.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly plug: (
      screens: Array.NonEmptyReadonlyArray<Partial<ScreenDetailedLike>>,
      current?: number,
    ) => Effect.Effect<void>;
    readonly move: (index: number) => Effect.Effect<void>;
    readonly setAllowed: (allowed: boolean) => Effect.Effect<void>;
    readonly listeners: Effect.Effect<number>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/ScreensControl") {}

/**
 * What {@link make} builds: the `Screens` service over the in-memory screens,
 * and the {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly screens: Screens["Service"];
  readonly control: Control["Service"];
}

const one: Array.NonEmptyReadonlyArray<Partial<ScreenDetailedLike>> = [{}];

const toScreen = (input: Partial<ScreenDetailedLike>, index: number): ScreenDetailedLike => {
  const screen = {
    label: `Screen ${index + 1}`,
    isPrimary: index === 0,
    isInternal: false,
    left: index * 1920,
    top: 0,
    width: 1920,
    height: 1080,
    devicePixelRatio: 1,
    ...input,
  };
  return {
    availLeft: screen.left,
    availTop: screen.top,
    availWidth: screen.width,
    availHeight: screen.height,
    ...screen,
  };
};

/** The page's one `ScreenDetails`, counting its listeners. */
class TestScreenDetails extends EventTarget {
  screens: Array.NonEmptyReadonlyArray<ScreenDetailedLike>;
  current: number;
  listeners = 0;
  constructor(screens: Array.NonEmptyReadonlyArray<ScreenDetailedLike>, current: number) {
    super();
    this.screens = screens;
    this.current = current;
  }
  get currentScreen(): ScreenDetailedLike {
    return Option.getOrElse(Array.get(this.screens, this.current), () => this.screens[0]);
  }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void {
    this.listeners += 1;
    super.addEventListener(...args);
  }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void {
    this.listeners -= 1;
    super.removeEventListener(...args);
  }
}

/**
 * Builds an in-memory `getScreenDetails`: the `Screens` service over it, and
 * its {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestScreens } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { screens, control } = TestScreens.make()
 * Effect.runPromise(
 *   Effect.andThen(control.plug([{ label: "Laptop" }, { label: "Projector" }]), screens.isExtended),
 * ).then(console.log) // true
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const state = { allowed: options?.allow ?? true };
  const details = new TestScreenDetails(
    Array.map(options?.screens ?? one, toScreen),
    options?.current ?? 0,
  );
  const environment = {
    isExtended: () => details.screens.length > 1,
    getScreenDetails: () =>
      state.allowed
        ? Promise.resolve(details)
        : Promise.reject(new DOMException("the user refused", "NotAllowedError")),
  };
  return {
    screens: makeScreens(options?.supported === false ? undefined : environment),
    control: Control.of({
      plug: (screens, current = 0) =>
        Effect.sync(() => {
          details.screens = Array.map(screens, toScreen);
          details.current = current;
          details.dispatchEvent(new Event("screenschange"));
          details.dispatchEvent(new Event("currentscreenchange"));
        }),
      move: (index) =>
        Effect.sync(() => {
          details.current = index;
          details.dispatchEvent(new Event("currentscreenchange"));
        }),
      setAllowed: (allowed) =>
        Effect.sync(() => {
          state.allowed = allowed;
        }),
      listeners: Effect.sync(() => details.listeners),
    }),
  };
};

/**
 * Provides `Screens` over fresh in-memory screens, and its {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import * as Stream from "effect/Stream"
 * import { Screens } from "@thomasfosterau/effect-platform-browser"
 * import { TestScreens } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.map(
 *   Stream.runHead(Screens.details),
 *   Option.map(({ current }) => current.label),
 * )
 * Effect.runPromise(
 *   Effect.provide(program, TestScreens.layer({ screens: [{ label: "Laptop" }] })),
 * ).then(console.log) // { _id: "Option", _tag: "Some", value: "Laptop" }
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Screens | Control> =>
  Layer.syncContext(() => {
    const { screens, control } = make(options);
    return Context.make(Screens, screens).pipe(Context.add(Control, control));
  });
