/**
 * A machine a test puts under load, for code that uses `ComputePressure`
 * (from `@thomasfosterau/effect-platform-worker-shared`): {@link layer}
 * provides the real adapter over it, plus {@link Control}.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  ComputePressure,
  type ComputePressureService,
  make as makeComputePressure,
  type PressureReading,
} from "@thomasfosterau/effect-platform-worker-shared/ComputePressure";

/**
 * The machine to pretend to be: `initial` is its load at the start (default
 * `nominal`, at `0`). `supported: false` removes the API.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly initial?: PressureReading;
}

/**
 * Drives the machine.
 *
 * - `set` — changes its load, telling every observer.
 * - `refuseNext` — refuses the next stream with a `DOMException` of this name.
 * - `intervals` — the sample interval of each running observer, in
 *   milliseconds; `None` where it left that to the agent.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly set: (reading: PressureReading) => Effect.Effect<void>;
    readonly refuseNext: (name: string) => Effect.Effect<void>;
    readonly intervals: Effect.Effect<ReadonlyArray<Option.Option<number>>>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/ComputePressureControl") {}

/**
 * What {@link make} builds: the service over the in-memory double, and the
 * {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly computePressure: ComputePressureService;
  readonly control: Control["Service"];
}

type Deliver = (records: ReadonlyArray<PressureReading>) => void;

interface Machine {
  reading: PressureReading;
}

interface Running {
  readonly self: unknown;
  readonly deliver: Deliver;
  readonly interval: Option.Option<number>;
}

/**
 * Builds an in-memory machine: the `ComputePressure` service over it, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { TestComputePressure } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { computePressure } = TestComputePressure.make({ initial: { state: "fair", time: 5 } })
 * Effect.runPromise(Stream.runHead(computePressure.pressure("cpu"))).then(console.log)
 * // Some({ state: "fair", time: 5 })
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const machine: Machine = { reading: options?.initial ?? { state: "nominal", time: 0 } };
  const running: Array<Running> = [];
  const refusals: Array<string> = [];
  class Observer {
    readonly #deliver: Deliver;
    constructor(deliver: Deliver) {
      this.#deliver = deliver;
    }
    observe(_source: string, init?: { readonly sampleInterval?: number }): Promise<void> {
      return Option.match(Option.fromUndefinedOr(refusals.shift()), {
        onSome: (name) => Promise.reject(new DOMException("Refused", name)),
        onNone: () => {
          running.push({
            self: this,
            deliver: this.#deliver,
            interval: Option.fromUndefinedOr(init?.sampleInterval),
          });
          this.#deliver([machine.reading]);
          return Promise.resolve();
        },
      });
    }
    disconnect(): void {
      running.splice(0, running.length, ...Array.filter(running, ({ self }) => self !== this));
    }
  }
  return {
    computePressure: makeComputePressure(options?.supported === false ? undefined : Observer),
    control: Control.of({
      set: (reading) =>
        Effect.sync(() => {
          machine.reading = reading;
          Array.forEach([...running], ({ deliver }) => deliver([reading]));
        }),
      refuseNext: (name) =>
        Effect.sync(() => {
          refusals.push(name);
        }),
      intervals: Effect.sync(() => Array.map(running, ({ interval }) => interval)),
    }),
  };
};

/**
 * Provides `ComputePressure` over an in-memory machine, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { ComputePressure } from "@thomasfosterau/effect-platform-worker-shared"
 * import { TestComputePressure } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestComputePressure.Control
 *   yield* control.set({ state: "critical", time: 10 })
 *   return yield* Stream.runHead(ComputePressure.pressure("cpu"))
 * })
 * Effect.runPromise(Effect.provide(program, TestComputePressure.layer())).then(console.log)
 * // Some({ state: "critical", time: 10 })
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Control> =>
  Layer.syncContext(() => {
    const { computePressure, control } = make(options);
    return Context.make(ComputePressure, computePressure).pipe(Context.add(Control, control));
  });
