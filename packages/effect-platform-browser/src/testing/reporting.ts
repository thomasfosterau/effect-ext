/**
 * Reports a test raises, for code that uses `Reporting` (from
 * `@thomasfosterau/effect-platform-worker-shared`): {@link layer} provides the
 * real adapter over them, plus {@link Control}.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  make as makeReporting,
  type ReportingObserverOptions,
  type ReportLike,
  Reporting,
  type ReportingService,
} from "@thomasfosterau/effect-platform-worker-shared/Reporting";

/**
 * The agent to pretend to be: `supported: false` has no `ReportingObserver`.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
}

/**
 * Drives the reports: `raise` sends one to every observer of its type, and
 * keeps it for the `buffered` ones to come; `observing` counts the observers.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly raise: (report: ReportLike) => Effect.Effect<void>;
    readonly observing: Effect.Effect<number>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/ReportingControl") {}

/**
 * What {@link make} builds: the service over the in-memory double, and the
 * {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly reporting: ReportingService;
  readonly control: Control["Service"];
}

type Deliver = (reports: ReadonlyArray<ReportLike>) => void;

/**
 * Builds in-memory reports: the `Reporting` service over them, and their
 * {@link Control}.
 *
 * @example
 * ```ts
 * import { TestReporting } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * console.log(TestReporting.make({ supported: false }).reporting.supported) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const raised: Array<ReportLike> = [];
  const observers: Array<{ readonly self: unknown; readonly deliver: Deliver }> = [];
  class Observer {
    readonly #callback: Deliver;
    readonly #options: ReportingObserverOptions;
    constructor(callback: Deliver, init: ReportingObserverOptions) {
      this.#callback = callback;
      this.#options = init;
    }
    observe(): void {
      const { types } = this.#options;
      const deliver: Deliver = (reports) => {
        const wanted = Array.filter(
          reports,
          ({ type }) => types === undefined || Array.contains(types, type),
        );
        if (Array.isReadonlyArrayNonEmpty(wanted)) this.#callback(wanted);
      };
      observers.push({ self: this, deliver });
      if (this.#options.buffered) deliver(raised);
    }
    disconnect(): void {
      observers.splice(
        0,
        observers.length,
        ...Array.filter(observers, ({ self }) => self !== this),
      );
    }
  }
  return {
    reporting: makeReporting(options?.supported === false ? undefined : Observer),
    control: Control.of({
      raise: (report) =>
        Effect.sync(() => {
          raised.push(report);
          Array.forEach([...observers], ({ deliver }) => deliver([report]));
        }),
      observing: Effect.sync(() => observers.length),
    }),
  };
};

/**
 * Provides `Reporting` over in-memory reports, and their {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import * as Stream from "effect/Stream"
 * import { Reporting } from "@thomasfosterau/effect-platform-worker-shared"
 * import { TestReporting } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestReporting.Control
 *   yield* control.raise({ type: "deprecation", url: "/", body: { message: "Old." } })
 *   return Option.map(yield* Stream.runHead(Reporting.reports()), ({ type }) => type)
 * })
 * Effect.runPromise(Effect.provide(program, TestReporting.layer())).then(console.log) // Some("deprecation")
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Control> =>
  Layer.syncContext(() => {
    const { reporting, control } = make(options);
    return Context.make(Reporting, reporting).pipe(Context.add(Control, control));
  });
