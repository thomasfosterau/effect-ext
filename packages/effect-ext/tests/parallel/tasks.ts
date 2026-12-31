import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Parallel from "../../src/Parallel.ts";

export const Sum = Parallel.task("Sum", {
  arrays: { xs: Float64Array },
  success: Schema.Finite,
});

export const Scale = Parallel.task("Scale", {
  arrays: { xs: Float64Array, out: Float64Array },
  writes: ["out"],
  args: Schema.Struct({ factor: Schema.Finite }),
});

export const Pairs = Parallel.task("Pairs", {
  arrays: { pairs: Int32Array },
  writes: ["pairs"],
});

export const Fail = Parallel.task("Fail", {
  arrays: {},
  error: Schema.Struct({ at: Schema.Finite }),
});

/** Ends the worker thread running it. */
export const Crash = Parallel.task("Crash", { arrays: {} });

/** `flags[0]` counts started chunks, `flags[1]` interrupted ones. */
export const Block = Parallel.task("Block", { arrays: { flags: Int32Array } });

const sum = (xs: Float64Array, start: number, end: number) => {
  let total = 0;
  for (let index = start; index < end; index++) total += xs[index] ?? 0;
  return total;
};

export const handlers = [
  Parallel.handle(Sum, ({ arrays: { xs }, start, end }) => Effect.sync(() => sum(xs, start, end))),
  Parallel.handle(Scale, ({ arrays: { xs, out }, args: { factor }, start, end }) =>
    Effect.sync(() => {
      for (let index = start; index < end; index++) out[index] = (xs[index] ?? 0) * factor;
    }),
  ),
  Parallel.handle(Pairs, ({ arrays: { pairs }, start, end }) =>
    Effect.sync(() => {
      for (let index = start; index < end; index++) {
        pairs[2 * index] = index;
        pairs[2 * index + 1] = -index;
      }
    }),
  ),
  Parallel.handle(Fail, ({ start }) => (start === 0 ? Effect.fail({ at: start }) : Effect.void)),
  Parallel.handle(Crash, () => Effect.sync(() => process.exit(1))),
  Parallel.handle(Block, ({ arrays: { flags } }) =>
    Effect.sync(() => Atomics.add(flags, 0, 1)).pipe(
      Effect.andThen(Effect.never),
      Effect.onInterrupt(() => Effect.sync(() => Atomics.add(flags, 1, 1))),
    ),
  ),
];
