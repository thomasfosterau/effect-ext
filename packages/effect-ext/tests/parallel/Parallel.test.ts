import { describe, expect, layer } from "@effect/vitest";
import * as NodeWorker from "@effect/platform-node/NodeWorker";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Schedule from "effect/Schedule";
import * as WorkerThreads from "node:worker_threads";
import * as Parallel from "@thomasfosterau/effect-ext/Parallel";
import { Block, Crash, Fail, Pairs, Scale, Sum, handlers } from "./tasks.ts";

const spawner = NodeWorker.layer(
  () => new WorkerThreads.Worker(new URL("worker.ts", import.meta.url)),
);

const workers = (size: number) => Parallel.layer({ size }).pipe(Layer.provide(spawner));

const inline = Parallel.layerInline(handlers);

/** In-thread, but copying arrays as a pool of workers without shared memory does. */
const copying = Layer.succeed(Parallel.Parallel)(
  Parallel.Parallel.of({
    size: 2,
    copies: true,
    run: (request) =>
      Option.match(
        Array.findFirst(handlers, (handler) => handler.name === request.task),
        {
          onNone: () => Effect.die(`no handler for ${request.task}`),
          onSome: (handler) => handler.run(request),
        },
      ),
  }),
);

const iota = (count: number) => Parallel.alloc(Float64Array, count).map((_, index) => index + 1);

const sumOf = (xs: Iterable<number>) =>
  Array.reduce(Array.fromIterable(xs), 0, (total, second) => total + second);

/** How `self` died, or that it did not. */
const defectOf = <A, E>(self: Effect.Effect<A, E, Parallel.Parallel>) =>
  Effect.map(Effect.exit(self), (exit) =>
    Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "succeeded",
  );

/** Why `self` failed with a `ParallelError`. */
const reasonOf = <A, E>(self: Effect.Effect<A, E, Parallel.Parallel>) =>
  Effect.map(Effect.flip(self), (error) =>
    error instanceof Parallel.ParallelError ? error.reason : "not a ParallelError",
  );

const isolation = (isolated: boolean) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const before = Object.getOwnPropertyDescriptor(globalThis, "crossOriginIsolated");
      Object.defineProperty(globalThis, "crossOriginIsolated", {
        value: isolated,
        configurable: true,
      });
      return before;
    }),
    (before) =>
      Effect.sync(() =>
        before === undefined
          ? Reflect.deleteProperty(globalThis, "crossOriginIsolated")
          : Object.defineProperty(globalThis, "crossOriginIsolated", before),
      ),
  );

describe("Parallel", () => {
  layer(workers(4), { excludeTestServices: true })("on 4 Node workers", (it) => {
    it.effect("a chunked sum matches the single-threaded one", () =>
      Effect.gen(function* () {
        const xs = iota(10_000);
        const sums = yield* Parallel.forRange(Sum, xs.length, { arrays: { xs } });
        expect(sums).toHaveLength(16);
        expect(sumOf(sums)).toBe(sumOf(xs));
      }),
    );

    it.effect("chunks write their slices of shared memory in place", () =>
      Effect.gen(function* () {
        const xs = iota(1000);
        const out = Parallel.alloc(Float64Array, 1000);
        expect(out.buffer).toBeInstanceOf(SharedArrayBuffer);
        yield* Parallel.forRange(Scale, 1000, {
          arrays: { xs, out },
          args: { factor: 2 },
          chunks: 7,
        });
        expect(globalThis.Array.from(out)).toEqual(globalThis.Array.from(xs, (index) => 2 * index));
      }),
    );

    it.effect("copies arrays and their written slices back when memory is not shared", () =>
      Effect.gen(function* () {
        yield* isolation(false);
        const xs = iota(1000);
        const out = Parallel.alloc(Float64Array, 1000);
        const pairs = Parallel.alloc(Int32Array, 2 * 99);
        expect(out.buffer).not.toBeInstanceOf(SharedArrayBuffer);
        yield* Parallel.forRange(Scale, 1000, { arrays: { xs, out }, args: { factor: 3 } });
        yield* Parallel.forRange(Pairs, 99, { arrays: { pairs }, chunks: 5 });
        expect(globalThis.Array.from(out)).toEqual(globalThis.Array.from(xs, (index) => 3 * index));
        expect(globalThis.Array.from(pairs.subarray(194))).toEqual([97, -97, 98, -98]);
        expect(sumOf(yield* Parallel.forRange(Sum, xs.length, { arrays: { xs } }))).toBe(sumOf(xs));
      }).pipe(Effect.scoped),
    );

    it.effect("fails with the task's error", () =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(Parallel.forRange(Fail, 8, { arrays: {} }));
        expect(exit).toEqual(Exit.fail({ at: 0 }));
      }),
    );

    it.effect("fails with a ParallelError when a worker exits", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(Parallel.forRange(Crash, 1, { arrays: {} }));
        expect(error).toBeInstanceOf(Parallel.ParallelError);
        expect(error).toMatchObject({ reason: "WorkerFailed" });
      }),
    );

    it.effect("carries a worker's UnknownTask failure back to the caller", () =>
      Effect.gen(function* () {
        const Unknown = Parallel.task("Unknown", { arrays: {} });
        const error = yield* Effect.flip(Parallel.forRange(Unknown, 1, { arrays: {} }));
        expect(error).toBeInstanceOf(Parallel.ParallelError);
        expect(error).toMatchObject({ reason: "UnknownTask" });
      }),
    );

    it.effect("interrupting the caller interrupts the chunks in flight", () =>
      Effect.gen(function* () {
        const flags = Parallel.alloc(Int32Array, 2);
        const fiber = yield* Effect.forkChild(
          Parallel.forRange(Block, 4, { arrays: { flags }, chunks: 4 }),
        );
        const until = (index: number, count: number) =>
          Effect.sync(() => Atomics.load(flags, index)).pipe(
            Effect.repeat({
              until: (total) => total === count,
              schedule: Schedule.spaced("10 millis"),
            }),
          );
        yield* until(0, 4);
        yield* Fiber.interrupt(fiber);
        yield* until(1, 4);
        expect(Atomics.load(flags, 1)).toBe(4);
      }),
    );
  });

  layer(inline)("in-thread", (it) => {
    it.effect("runs every chunk over the caller's arrays", () =>
      Effect.gen(function* () {
        const xs = iota(10);
        const out = Parallel.alloc(Float64Array, 10);
        const sums = yield* Parallel.forRange(Sum, 10, { arrays: { xs } });
        yield* Parallel.forRange(Scale, 10, { arrays: { xs, out }, args: { factor: -1 } });
        expect(sums).toEqual([3, 12, 13, 27]);
        expect(out[9]).toBe(-10);
      }),
    );

    it.effect("has a chunk per index at most, and none for an empty range", () =>
      Effect.gen(function* () {
        const xs = iota(2);
        expect(yield* Parallel.forRange(Sum, 2, { arrays: { xs }, chunks: 9 })).toEqual([1, 2]);
        expect(yield* Parallel.forRange(Sum, 0, { arrays: { xs } })).toEqual([]);
      }),
    );

    it.effect("rejects a bad size, an unsized written array and a mistyped array", () =>
      Effect.gen(function* () {
        const xs = iota(10);
        const out = Parallel.alloc(Float64Array, 10);
        // Named like `Sum`, so `Sum`'s handler gets an `Int32Array`.
        const SumOfInts = Parallel.task("Sum", {
          arrays: { xs: Int32Array },
          success: Schema.Finite,
        });
        expect(yield* defectOf(Parallel.forRange(Sum, 1.5, { arrays: { xs } }))).toBe(
          "InvalidArgumentError: Parallel.forRange(Sum): size 1.5 must be a non-negative integer",
        );
        expect(
          yield* defectOf(
            Parallel.forRange(Scale, 3, { arrays: { xs, out }, args: { factor: 1 } }),
          ),
        ).toBe(
          "InvalidArgumentError: Parallel.forRange(Scale): array out must hold a multiple of 3 elements",
        );
        expect(
          yield* defectOf(
            Parallel.forRange(SumOfInts, 10, { arrays: { xs: Parallel.alloc(Int32Array, 10) } }),
          ),
        ).toBe("InvalidArgumentError: Parallel.Sum: array xs must be a Float64Array");
      }),
    );

    it.effect("fails with UnknownTask on a task it has no handler for", () =>
      Effect.gen(function* () {
        const Unknown = Parallel.task("Unknown", { arrays: {} });
        const error = yield* Effect.flip(Parallel.forRange(Unknown, 1, { arrays: {} }));
        expect(error).toBeInstanceOf(Parallel.ParallelError);
        expect(error).toMatchObject({
          reason: "UnknownTask",
          message: "Parallel: no handler for task Unknown",
        });
      }),
    );

    it.effect("fails with Encode or Decode when the two sides' schemas disagree", () =>
      Effect.gen(function* () {
        const xs = iota(4);
        const out = Parallel.alloc(Float64Array, 4);
        // Named like the handled tasks, with schemas a stale bundle might hold.
        const StaleScale = Parallel.task("Scale", {
          arrays: { xs: Float64Array, out: Float64Array },
          writes: ["out"],
          args: Schema.Struct({ factor: Schema.String }),
        });
        const StaleSum = Parallel.task("Sum", {
          arrays: { xs: Float64Array },
          success: Schema.String,
        });
        expect(
          yield* reasonOf(
            Parallel.forRange(StaleScale, 4, { arrays: { xs, out }, args: { factor: "2" } }),
          ),
        ).toBe("Decode");
        expect(yield* reasonOf(Parallel.forRange(StaleSum, 4, { arrays: { xs } }))).toBe("Decode");
        expect(
          yield* reasonOf(
            Parallel.forRange(Scale, 4, { arrays: { xs, out }, args: { factor: Number.NaN } }),
          ),
        ).toBe("Encode");
      }),
    );
  });

  layer(copying)("copying in-thread", (it) => {
    it.effect("sends copies and writes back only each chunk's slice", () =>
      Effect.gen(function* () {
        yield* isolation(false);
        const xs = iota(12);
        const out = Parallel.alloc(Float64Array, 12);
        expect(out.buffer).not.toBeInstanceOf(SharedArrayBuffer);
        yield* Parallel.forRange(Scale, 12, { arrays: { xs, out }, args: { factor: 2 } });
        expect(globalThis.Array.from(out)).toEqual(globalThis.Array.from(xs, (index) => 2 * index));
        expect(globalThis.Array.from(xs)).toEqual(globalThis.Array.from(iota(12)));
      }).pipe(Effect.scoped),
    );

    it.effect("encodes the task's error and decodes it on the caller's side", () =>
      Effect.gen(function* () {
        expect(yield* Effect.flip(Parallel.forRange(Fail, 4, { arrays: {} }))).toEqual({ at: 0 });
      }),
    );
  });

  layer(Parallel.layer().pipe(Layer.provide(spawner)), { excludeTestServices: true })(
    "with the default size",
    (it) => {
      it.effect("leaves a core for the caller", () =>
        Effect.gen(function* () {
          const pool = yield* Parallel.Parallel;
          expect(pool.size).toBe(Math.max(1, navigator.hardwareConcurrency - 1));
        }),
      );
    },
  );
});
