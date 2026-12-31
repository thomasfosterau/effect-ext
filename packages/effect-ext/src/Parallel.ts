/**
 * A worker pool that splits `[0, n)` into chunks and runs a task on each,
 * every chunk writing its own slice of arrays the workers share. The pool is
 * `effect/workers` and `effect/rpc` underneath, so failures and interruption
 * cross the thread boundary as Effects.
 *
 * Arrays from {@link alloc} live in shared memory wherever it is available
 * (Node, Bun, Deno, cross-origin isolated pages); elsewhere each chunk gets a
 * copy and its slice is copied back, through the same API. Where there are no
 * threads, as in a deployed Cloudflare Worker, {@link layerInline} runs the
 * same handlers in-thread.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import * as Parallel from "@thomasfosterau/effect-ext/Parallel"
 *
 * // Shared by the page and the worker script: a task is its schemas.
 * const Square = Parallel.task("Square", {
 *   arrays: { xs: Float64Array, out: Float64Array },
 *   writes: ["out"],
 *   success: Schema.Number,
 * })
 *
 * // The worker script implements it, here run in-thread.
 * const handlers = [
 *   Parallel.handle(Square, ({ arrays: { xs, out }, start, end }) =>
 *     Effect.sync(() => {
 *       let sum = 0
 *       for (let i = start; i < end; i++) sum += out[i] = xs[i] * xs[i]
 *       return sum
 *     }),
 *   ),
 * ]
 *
 * const xs = Parallel.alloc(Float64Array, 1000).map((_, i) => i)
 * const out = Parallel.alloc(Float64Array, 1000)
 * const sums = Effect.runSync(
 *   Parallel.forRange(Square, 1000, { arrays: { xs, out } }).pipe(
 *     Effect.provide(Parallel.layerInline(handlers)),
 *   ),
 * )
 * console.log(sums.reduce((a, b) => a + b), out[999])
 * // → 332833500 998001
 * ```
 *
 * @since 0.6.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Schema from "effect/Schema";
import * as SharedMemory from "effect/workers/SharedMemory";
import * as Transferable from "effect/workers/Transferable";
import type * as Worker from "effect/workers/Worker";
import type * as WorkerError from "effect/workers/WorkerError";
import type * as WorkerRunner from "effect/workers/WorkerRunner";
import * as arrays from "./internal/parallel/arrays.ts";
import { withDefault } from "./internal/parallel/task.ts";
import { InvalidArgumentError } from "./Panic.ts";

/**
 * A typed array a task reads or writes, over a shared or an ordinary buffer.
 *
 * @category models
 * @since 0.6.0
 */
export type TypedArray = arrays.TypedArray;

/**
 * The constructor a task names for each of its arrays.
 *
 * @category models
 * @since 0.6.0
 */
export type Constructor = arrays.Constructor;

/**
 * What a task's schemas may be: encoded to plain data, with no services.
 *
 * @category models
 * @since 0.6.0
 */
export type Codec = Schema.Codec<any, any>;

/**
 * A task: its name, the arrays it reads, the ones it writes, and the schemas
 * of its arguments, of each chunk's result and of its failure. Define it once
 * where both the page and the worker script can import it.
 *
 * @category models
 * @since 0.6.0
 */
export interface Task<
  Name extends string,
  Spec extends Readonly<Record<string, Constructor>>,
  Args extends Codec,
  Success extends Codec,
  Error extends Codec,
> {
  readonly name: Name;
  readonly arrays: Spec;
  readonly writes: ReadonlyArray<keyof Spec & string>;
  readonly args: Args;
  readonly success: Success;
  readonly error: Error;
}

/**
 * Any task.
 *
 * @category models
 * @since 0.6.0
 */
export type AnyTask = Task<string, any, Codec, Codec, Codec>;

/**
 * The arrays a task is run over, by name.
 *
 * @category models
 * @since 0.6.0
 */
export type Arrays<T extends AnyTask> = arrays.ArraysOf<T["arrays"]>;

/**
 * What a handler gets: its chunk `[start, end)` of `[0, size)`, the task's
 * arguments, and its arrays, whole. Index `i` owns elements
 * `[i * k, (i + 1) * k)` of an array it writes, where `k` is the array's
 * length over `size`; write only those.
 *
 * @category models
 * @since 0.6.0
 */
export interface Chunk<T extends AnyTask> {
  readonly start: number;
  readonly end: number;
  readonly size: number;
  readonly args: T["args"]["Type"];
  readonly arrays: Arrays<T>;
}

/**
 * The wire form of one chunk, as the pool sends it to a worker.
 *
 * @category models
 * @since 0.6.0
 */
export interface Request {
  readonly task: string;
  readonly start: number;
  readonly end: number;
  readonly size: number;
  readonly args: unknown;
  readonly arrays: Readonly<Record<string, TypedArray>>;
  /** Whether the arrays are copies, so written slices must come back. */
  readonly copied: boolean;
}

/**
 * The wire form of a chunk's result: its encoded value, and the slices it
 * wrote into copied arrays.
 *
 * @category models
 * @since 0.6.0
 */
export interface Response {
  readonly value: unknown;
  readonly arrays: Readonly<Record<string, TypedArray>>;
}

/**
 * The wire form of a chunk's failure: the task's error, encoded.
 *
 * @category models
 * @since 0.6.0
 */
export interface Failure {
  readonly failure: unknown;
}

/**
 * Why a {@link ParallelError} was raised: a worker failed or exited
 * (`WorkerFailed`), the worker has no handler for the task (`UnknownTask`),
 * or a value crossing the thread boundary did not encode (`Encode`) or
 * decode (`Decode`) with the task's schemas. The last three usually mean the
 * page and the worker were built from different copies of the task, such as a
 * cached worker bundle after a deploy.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import * as Parallel from "@thomasfosterau/effect-ext/Parallel"
 *
 * console.log(Schema.is(Parallel.ParallelErrorReason)("UnknownTask"))
 * // → true
 * ```
 *
 * @category errors
 * @since 0.11.0
 */
export const ParallelErrorReason = Schema.Literals([
  "WorkerFailed",
  "UnknownTask",
  "Encode",
  "Decode",
]);

/**
 * The type of {@link ParallelErrorReason}.
 *
 * @category errors
 * @since 0.11.0
 */
export type ParallelErrorReason = typeof ParallelErrorReason.Type;

/**
 * A chunk could not run: a worker failed or exited, or could not be started;
 * the worker has no handler for the task; or the page's and the worker's
 * schemas for the task disagree. `reason` tells them apart, and defaults to
 * `WorkerFailed`.
 *
 * @example
 * ```ts
 * import * as Parallel from "@thomasfosterau/effect-ext/Parallel"
 *
 * const error = new Parallel.ParallelError({ message: "worker exited" })
 * console.log(error.reason, error.message)
 * // → WorkerFailed worker exited
 * ```
 *
 * @category errors
 * @since 0.6.0
 */
export class ParallelError extends Schema.TaggedError<
  ParallelError,
  { readonly brand: unique symbol }
>()("ParallelError", {
  reason: ParallelErrorReason.pipe(
    Schema.withConstructorDefault(Effect.succeed<ParallelErrorReason>("WorkerFailed")),
  ),
  message: Schema.String,
}) {}

/**
 * Defines a task. `writes` names the arrays its chunks write; the others are
 * read. `args`, `success` and `error` default to `Schema.Void`,
 * `Schema.Void` and `Schema.Never`.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import * as Parallel from "@thomasfosterau/effect-ext/Parallel"
 *
 * const Scale = Parallel.task("Scale", {
 *   arrays: { xs: Float32Array },
 *   writes: ["xs"],
 *   args: Schema.Struct({ factor: Schema.Number }),
 * })
 * console.log(Scale.name, Scale.writes)
 * // → Scale [ 'xs' ]
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const task = <
  const Name extends string,
  const Spec extends Readonly<Record<string, Constructor>>,
  Args extends Codec = typeof Schema.Void,
  Success extends Codec = typeof Schema.Void,
  Error extends Codec = typeof Schema.Never,
>(
  name: Name,
  options: {
    readonly arrays: Spec;
    readonly writes?: ReadonlyArray<keyof Spec & string>;
    readonly args?: Args;
    readonly success?: Success;
    readonly error?: Error;
  },
): Task<Name, Spec, Args, Success, Error> => ({
  name,
  arrays: options.arrays,
  writes: options.writes ?? [],
  args: withDefault(Option.fromUndefinedOr(options.args), Schema.Void),
  success: withDefault(Option.fromUndefinedOr(options.success), Schema.Void),
  error: withDefault(Option.fromUndefinedOr(options.error), Schema.Never),
});

/**
 * A zero-filled array for a task: in shared memory where it is available, so
 * workers write it in place, otherwise an ordinary one that chunks copy.
 *
 * @example
 * ```ts
 * import * as Parallel from "@thomasfosterau/effect-ext/Parallel"
 *
 * const xs = Parallel.alloc(Int32Array, 4)
 * console.log(xs.length, xs.buffer instanceof SharedArrayBuffer)
 * // → 4 true
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const alloc: <C extends Constructor>(ctor: C, length: number) => arrays.ArrayOf<C> =
  arrays.alloc;

/**
 * The pool chunks run on: how many run at once, whether its workers need
 * copies of arrays that are not shared, and how one chunk is run.
 *
 * @category services
 * @since 0.6.0
 */
export class Parallel extends Context.Service<
  Parallel,
  {
    readonly size: number;
    readonly copies: boolean;
    readonly run: (request: Request) => Effect.Effect<Response, Failure | ParallelError>;
  }
>()("@thomasfosterau/effect-ext/Parallel") {}

/**
 * A task's implementation, for {@link layerServer} or {@link layerInline}.
 *
 * @category models
 * @since 0.6.0
 */
export interface Handler<Env> {
  readonly name: string;
  readonly run: (request: Request) => Effect.Effect<Response, Failure | ParallelError, Env>;
}

const encode = <S extends Codec>(schema: S) =>
  Schema.encodeUnknownEffect(Schema.toCodecJson(schema));

const decode = <S extends Codec>(schema: S) =>
  Schema.decodeUnknownEffect(Schema.toCodecJson(schema));

const mismatch =
  (definition: AnyTask, reason: "Encode" | "Decode", what: string) => (error: Schema.SchemaError) =>
    new ParallelError({
      reason,
      message: `Parallel.${definition.name}: ${what} did not ${reason === "Encode" ? "encode" : "decode"}: ${error.message}`,
    });

const failWith = <T extends AnyTask>(
  definition: T,
  { failure }: Failure,
): Effect.Effect<never, T["error"]["Type"] | ParallelError> =>
  Effect.flatMap(
    Effect.mapError(decode(definition.error)(failure), mismatch(definition, "Decode", "the error")),
    (error: T["error"]["Type"]) => Effect.fail(error),
  );

const perIndex = (array: TypedArray, size: number) => array.length / size;

/**
 * Implements a task with `run`, which is given one chunk at a time.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Parallel from "@thomasfosterau/effect-ext/Parallel"
 *
 * const Fill = Parallel.task("Fill", { arrays: { out: Uint32Array }, writes: ["out"] })
 * const handler = Parallel.handle(Fill, ({ arrays: { out }, start, end }) =>
 *   Effect.sync(() => out.fill(7, start, end)),
 * )
 * console.log(handler.name)
 * // → Fill
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const handle = <T extends AnyTask, Env>(
  definition: T,
  run: (chunk: Chunk<T>) => Effect.Effect<T["success"]["Type"], T["error"]["Type"], Env>,
): Handler<Env> => ({
  name: definition.name,
  run: (request) =>
    Effect.gen(function* () {
      const args = yield* Effect.mapError(
        decode(definition.args)(request.args),
        mismatch(definition, "Decode", "the arguments"),
      );
      const given = yield* checkArrays(definition, request.arrays);
      const value = yield* run({
        start: request.start,
        end: request.end,
        size: request.size,
        args,
        arrays: given,
      }).pipe(
        Effect.catch((error) =>
          Effect.flatMap(
            Effect.mapError(
              encode(definition.error)(error),
              mismatch(definition, "Encode", "the error"),
            ),
            (failure) => Effect.fail({ failure }),
          ),
        ),
      );

      return {
        value: yield* Effect.mapError(
          encode(definition.success)(value),
          mismatch(definition, "Encode", "the result"),
        ),
        arrays: request.copied ? written(definition, request) : {},
      };
    }),
});

const checkArrays = <T extends AnyTask>(
  definition: T,
  given: Readonly<Record<string, TypedArray>>,
): Effect.Effect<Arrays<T>> =>
  Effect.suspend(() => {
    const spec: Readonly<Record<string, Constructor>> = definition.arrays;
    const wrong = Array.findFirst(
      Record.toEntries(spec),
      ([key, ctor]) =>
        !Record.get(given, key).pipe(Option.exists((array) => array instanceof ctor)),
    );
    return Option.match(wrong, {
      onNone: () => Effect.succeed(arrays.asArrays(definition.arrays, given)),
      onSome: ([key, ctor]) =>
        Effect.die(
          new InvalidArgumentError({
            operation: `Parallel.${definition.name}`,
            reason: `array ${key} must be a ${ctor.name}`,
          }),
        ),
    });
  });

const written = (definition: AnyTask, request: Request) =>
  Record.fromIterableWith(
    Array.filter(definition.writes, (key) => !SharedMemory.isShared(request.arrays[key])),
    (key) => {
      const array = request.arrays[key];
      const position = perIndex(array, request.size);
      return [key, arrays.copyRange(array, request.start * position, request.end * position)];
    },
  );

const serve =
  <Env>(handlers: ReadonlyArray<Handler<Env>>) =>
  (request: Request): Effect.Effect<Response, Failure | ParallelError, Env> =>
    Option.match(
      Array.findFirst(handlers, (handler) => handler.name === request.task),
      {
        onNone: () =>
          Effect.fail(
            new ParallelError({
              reason: "UnknownTask",
              message: `Parallel: no handler for task ${request.task}`,
            }),
          ),
        onSome: (handler) => handler.run(request),
      },
    );

const isTypedArray = (input: unknown): input is TypedArray =>
  ArrayBuffer.isView(input) && !(input instanceof DataView);

const ArraysSchema = Transferable.schema(
  Schema.declare(
    (input): input is Readonly<Record<string, TypedArray>> =>
      Predicate.isObject(input) && Array.every(Record.values(input), isTypedArray),
    { expected: "a record of typed arrays" },
  ),
  (encoded) =>
    Array.map(
      Array.filter(Record.values(encoded), (array) => !SharedMemory.isShared(array)),
      (array) => array.buffer,
    ),
);

const ChunkRpc = Rpc.make("Chunk", {
  payload: {
    task: Schema.String,
    start: Schema.Int,
    end: Schema.Int,
    size: Schema.Int,
    args: Schema.Any,
    arrays: ArraysSchema,
    copied: Schema.Boolean,
  },
  success: Schema.Struct({ value: Schema.Any, arrays: ArraysSchema }),
  error: Schema.Union([ParallelError, Schema.Struct({ failure: Schema.Any })]),
});

const Group = RpcGroup.make(ChunkRpc);

const defaultSize = (): number =>
  Math.max(
    1,
    Option.fromNullishOr(globalThis.navigator).pipe(
      Option.flatMapNullishOr((navigator) => navigator.hardwareConcurrency),
      Option.getOrElse(() => 2),
    ) - 1,
  );

/**
 * A pool of `size` workers, one chunk each at a time, started with the
 * platform's worker layer (`NodeWorker.layer` from `@effect/platform-node`,
 * `BrowserWorker.layer` from `@effect/platform-browser`) and ended with the
 * scope. `size` defaults to one less than `navigator.hardwareConcurrency`,
 * leaving a core for the caller. Each worker script serves the task handlers
 * with {@link layerServer}.
 *
 * @category layers
 * @since 0.6.0
 */
export const layer = (options?: {
  readonly size?: number;
}): Layer.Layer<Parallel, WorkerError.WorkerError, Worker.WorkerPlatform | Worker.Spawner> => {
  const size = options?.size ?? defaultSize();
  return Layer.effect(
    Parallel,
    Effect.map(RpcClient.make(Group), (client) =>
      Parallel.of({
        size,
        copies: true,
        run: (request) =>
          client
            .Chunk(request)
            .pipe(
              Effect.catchTag("RpcClientError", (error) =>
                Effect.fail(new ParallelError({ message: error.message })),
              ),
            ),
      }),
    ),
  ).pipe(Layer.provide(RpcClient.layerProtocolWorker({ size, concurrency: 1 })));
};

/**
 * Serves `handlers` in a worker script, with the platform's runner layer
 * (`NodeWorkerRunner.layer`, `BrowserWorkerRunner.layer`); launch it with
 * `Layer.launch`.
 *
 * @category layers
 * @since 0.6.0
 */
export const layerServer = <Env>(
  handlers: ReadonlyArray<Handler<Env>>,
): Layer.Layer<never, WorkerError.WorkerError, WorkerRunner.WorkerRunnerPlatform | Env> =>
  RpcServer.layer(Group).pipe(
    Layer.provide(Group.toLayer({ Chunk: serve(handlers) })),
    Layer.provide(RpcServer.layerProtocolWorkerRunner),
  );

/**
 * Runs `handlers` in this thread, one chunk at a time and with no copies:
 * for runtimes without threads (a deployed Cloudflare Worker) and for tests.
 *
 * @category layers
 * @since 0.6.0
 */
export const layerInline = <Env>(
  handlers: ReadonlyArray<Handler<Env>>,
): Layer.Layer<Parallel, never, Env> =>
  Layer.effect(
    Parallel,
    Effect.map(Effect.context<Env>(), (context) =>
      Parallel.of({
        size: 1,
        copies: false,
        run: (request) => Effect.provideContext(serve(handlers)(request), context),
      }),
    ),
  );

/**
 * The options of {@link forRange}: the task's arrays and arguments, and how
 * many chunks to split the range into (by default four per worker, at most
 * one per index).
 *
 * @category models
 * @since 0.6.0
 */
export type Input<T extends AnyTask> = {
  readonly arrays: Arrays<T>;
  readonly chunks?: number;
} & ([T["args"]["Type"]] extends [void]
  ? { readonly args?: T["args"]["Type"] }
  : { readonly args: T["args"]["Type"] });

const invalid = (definition: AnyTask, reason: string) =>
  Effect.die(
    new InvalidArgumentError({ operation: `Parallel.forRange(${definition.name})`, reason }),
  );

const ranges = (size: number, count: number): ReadonlyArray<readonly [number, number]> =>
  count === 0
    ? []
    : Array.makeBy(count, (index) => [
        Math.floor((index * size) / count),
        Math.floor(((index + 1) * size) / count),
      ]);

/**
 * Runs the task over `[0, size)`, split into chunks across the pool, and
 * returns each chunk's result in order once all have finished. A failing
 * chunk fails the whole run and interrupts the others; interrupting the
 * caller interrupts every chunk in flight. A written array's length must be
 * a multiple of `size`.
 *
 * Misuse dies with an `InvalidArgumentError`: a bad `size`, a written array
 * of the wrong length, an array of the wrong type. A value that does not
 * encode or decode with the task's schemas, on either side, or a worker with
 * no handler for the task, fails with a {@link ParallelError} whose `reason`
 * says which.
 *
 * @category running
 * @since 0.6.0
 */
export const forRange = <T extends AnyTask>(
  definition: T,
  size: number,
  input: Input<T>,
): Effect.Effect<Array<T["success"]["Type"]>, T["error"]["Type"] | ParallelError, Parallel> =>
  Effect.gen(function* () {
    if (!Number.isSafeInteger(size) || size < 0) {
      return yield* invalid(definition, `size ${size} must be a non-negative integer`);
    }
    const given: Readonly<Record<string, TypedArray>> = input.arrays;
    const unsized = Array.findFirst(
      definition.writes,
      (key) =>
        size > 0 &&
        Record.get(given, key).pipe(Option.exists((lower) => lower.length % size !== 0)),
    );
    if (Option.isSome(unsized)) {
      return yield* invalid(
        definition,
        `array ${unsized.value} must hold a multiple of ${size} elements`,
      );
    }
    const pool = yield* Parallel;
    const args = yield* Effect.mapError(
      encode(definition.args)(input.args),
      mismatch(definition, "Encode", "the arguments"),
    );
    const count = Math.min(size, Math.max(1, input.chunks ?? pool.size * 4));
    return yield* Effect.forEach(
      ranges(size, count),
      ([start, end]) => runChunk(pool, definition, { start, end, size, args, given }),
      { concurrency: "unbounded" },
    );
  });

const runChunk = <T extends AnyTask>(
  pool: Parallel["Service"],
  definition: T,
  chunk: {
    readonly start: number;
    readonly end: number;
    readonly size: number;
    readonly args: unknown;
    readonly given: Readonly<Record<string, TypedArray>>;
  },
): Effect.Effect<T["success"]["Type"], T["error"]["Type"] | ParallelError> =>
  Effect.gen(function* () {
    const copied = pool.copies;
    const response = yield* pool
      .run({
        task: definition.name,
        start: chunk.start,
        end: chunk.end,
        size: chunk.size,
        args: chunk.args,
        arrays: Record.map(chunk.given, (array) =>
          copied && !SharedMemory.isShared(array) ? arrays.copy(array) : array,
        ),
        copied,
      })
      .pipe(
        Effect.catchIf(
          (error): error is Failure => !(error instanceof ParallelError),
          (failure) => failWith(definition, failure),
        ),
      );
    yield* Effect.forEach(
      Record.toEntries(response.arrays),
      ([key, slice]) =>
        Effect.sync(() => {
          const target = chunk.given[key];
          if (!SharedMemory.isShared(target)) {
            arrays.setAt(target, slice, chunk.start * perIndex(target, chunk.size));
          }
        }),
      { concurrency: 1, discard: true },
    );
    return yield* Effect.mapError(
      decode(definition.success)(response.value),
      mismatch(definition, "Decode", "the result"),
    );
  });
