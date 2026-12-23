/**
 * A page a test hides, freezes and restores, for code that uses
 * `PageLifecycle`: {@link layer} provides the real adapter over an
 * in-memory window and document, plus {@link Control} to drive them with
 * the events the browser would fire.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { make as makePageLifecycle, PageLifecycle } from "../PageLifecycle.ts";

/**
 * The in-memory page's setup: `wasDiscarded` (default `false`) is what the
 * browser says of a tab it had discarded.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly wasDiscarded?: boolean;
}

/**
 * Drives the in-memory page: `show` and `hide` fire `pageshow` and
 * `pagehide` (`persisted` for the back/forward cache); `freeze` and
 * `resume` fire the events of the same names.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly show: (persisted: boolean) => Effect.Effect<void>;
    readonly hide: (persisted: boolean) => Effect.Effect<void>;
    readonly freeze: Effect.Effect<void>;
    readonly resume: Effect.Effect<void>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/PageLifecycleControl") {}

/**
 * What {@link make} builds: the `PageLifecycle` service over the in-memory
 * page, and the {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly lifecycle: PageLifecycle["Service"];
  readonly control: Control["Service"];
}

const fire = (
  target: EventTarget,
  type: string,
  fields: { readonly persisted?: boolean } = {},
): Effect.Effect<void> =>
  Effect.sync(() => {
    target.dispatchEvent(Object.assign(new Event(type), fields));
  });

/**
 * Builds an in-memory page: the `PageLifecycle` service over it, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import { TestPageLifecycle } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { lifecycle } = TestPageLifecycle.make({ wasDiscarded: true })
 * console.log(lifecycle.wasDiscarded) // true
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options: Options = {}): Fixture => {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), {
    wasDiscarded: options.wasDiscarded ?? false,
  });
  return {
    lifecycle: makePageLifecycle({ window, document }),
    control: Control.of({
      show: (persisted) => fire(window, "pageshow", { persisted }),
      hide: (persisted) => fire(window, "pagehide", { persisted }),
      freeze: fire(document, "freeze"),
      resume: fire(document, "resume"),
    }),
  };
};

/**
 * Provides `PageLifecycle` over a fresh in-memory page, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PageLifecycle } from "@thomasfosterau/effect-platform-browser"
 * import { TestPageLifecycle } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.map(PageLifecycle.PageLifecycle, (page) => page.wasDiscarded)
 * Effect.runPromise(Effect.provide(program, TestPageLifecycle.layer())).then(console.log) // false
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<PageLifecycle | Control> =>
  Layer.syncContext(() => {
    const { lifecycle, control } = make(options);
    return Context.make(PageLifecycle, lifecycle).pipe(Context.add(Control, control));
  });
