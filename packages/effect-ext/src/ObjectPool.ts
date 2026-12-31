/**
 * Pools of reusable objects for hot loops (a game's frame, a parser's
 * record): `take` hands out instances that `reset` frees all at once, as
 * `Allocator`'s arena does for bytes. Nothing is freed one at a time, so
 * nothing can be freed twice; an instance is recycled (`Recyclable`) as it
 * is taken again.
 *
 * @since 0.8.0
 */
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import type * as Scope from "effect/Scope";
import { InvalidArgumentError } from "./Panic.ts";
import * as Recyclable from "./Recyclable.ts";

/**
 * A pool of reusable instances of `A`.
 *
 * Instances taken since the last {@link ObjectPool.reset} are in use; a reset frees
 * them all, and `take` hands them out again, recycled, before it makes new
 * ones. An instance must not be used once the pool has been reset: with
 * `checked` on, {@link checkUnsafe} catches that.
 *
 * @since 0.8.0
 * @category models
 */
export interface ObjectPool<A extends object> {
  /** The next free instance, recycled; a new one when every instance is in use. */
  readonly take: () => A;
  /** Frees every instance taken since the last reset. Constant time: recycling waits for `take`. */
  readonly reset: () => void;
  /** Instances taken since the last reset. */
  readonly taken: number;
  /** Instances the pool holds, in use or free. */
  readonly capacity: number;
  /** How many times the pool has been reset. */
  readonly generation: number;
  /** Whether the pool stamps each instance it hands out, for {@link ObjectPool.isCurrent}. */
  readonly checked: boolean;
  /**
   * Whether `a` was taken since the last reset. Always `true` for a pool made
   * without `checked`, which keeps no stamps.
   */
  readonly isCurrent: (a: A) => boolean;
}

/**
 * How a {@link ObjectPool} recycles and checks its instances.
 *
 * @since 0.8.0
 * @category models
 */
export interface Options<A> {
  /**
   * Resets an instance before it is handed out again. Defaults to the
   * instances' own `Recyclable` method, and to nothing when they are not
   * `Recyclable` (every taker then sets every field itself); the first
   * instance built decides, so a pool's instances should share one class.
   */
  readonly recycle?: (self: A) => void;
  /**
   * Stamps each instance with the generation it was taken in, so
   * `isCurrent` and {@link checkUnsafe} can tell a stale one (a development-build setting:
   * it costs a `WeakMap` write per `take`). Defaults to `false`.
   */
  readonly checked?: boolean;
}

const noRecycle = (): void => {};
const unresolved = (): void => {};

class ObjectPoolImpl<A extends object> implements ObjectPool<A> {
  // Without a `recycle` option, the first instance decides: a pool's
  // instances share one class, so the trait is looked up once.
  private recycle: (self: A) => void;
  private readonly instances: Array<A> = [];
  private readonly stamps = new WeakMap<A, number>();
  taken = 0;
  generation = 0;
  readonly checked: boolean;

  private readonly build: () => A;

  constructor(build: () => A, options?: Options<A>) {
    this.build = build;
    this.recycle = options?.recycle ?? unresolved;
    this.checked = options?.checked ?? false;
  }

  private readonly recycleSelf = (value: A): void => {
    if (Recyclable.isRecyclable(value)) Recyclable.recycle(value);
  };

  get capacity(): number {
    return this.instances.length;
  }

  readonly take = (): A => {
    let instance = this.instances[this.taken];
    if (instance === undefined) {
      instance = this.build();
      if (this.recycle === unresolved) {
        this.recycle = Recyclable.isRecyclable(instance) ? this.recycleSelf : noRecycle;
      }
      this.instances.push(instance);
    } else {
      this.recycle(instance);
    }
    this.taken++;
    if (this.checked) this.stamps.set(instance, this.generation);
    return instance;
  };

  readonly reset = (): void => {
    this.taken = 0;
    this.generation++;
  };

  readonly isCurrent = (value: A): boolean =>
    !this.checked || this.stamps.get(value) === this.generation;

  readonly drop = (): void => {
    this.instances.length = 0;
    this.reset();
  };
}

/**
 * Creates a {@link ObjectPool} of instances that `build` makes, synchronously.
 *
 * @example
 * ```ts
 * import { ObjectPool, Recyclable } from "@thomasfosterau/effect-ext"
 *
 * class Hit implements Recyclable.Recyclable {
 *   [Recyclable.symbol]() {
 *     this.distance = 0
 *   }
 *   distance = 0
 * }
 * const hits = ObjectPool.makeUnsafe(() => new Hit())
 * const first = hits.take()
 * first.distance = 4.5
 * hits.reset()
 * const again = hits.take()
 * console.log(again === first, again.distance, hits.capacity)
 * // → true 0 1
 * ```
 *
 * @since 0.8.0
 * @category constructors
 */
export const makeUnsafe = <A extends object>(build: () => A, options?: Options<A>): ObjectPool<A> =>
  new ObjectPoolImpl(build, options);

/**
 * Creates a {@link ObjectPool} of instances that `build` makes.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { ObjectPool } from "@thomasfosterau/effect-ext"
 *
 * const program = Effect.gen(function* () {
 *   const points = yield* ObjectPool.make(() => ({ x: 0, y: 0 }))
 *   points.take()
 *   points.take()
 *   return [points.taken, points.capacity]
 * })
 * console.log(Effect.runSync(program))
 * // → [ 2, 2 ]
 * ```
 *
 * @since 0.8.0
 * @category constructors
 */
export const make = <A extends object>(
  build: () => A,
  options?: Options<A>,
): Effect.Effect<ObjectPool<A>> => Effect.sync(() => makeUnsafe(build, options));

/**
 * Creates a {@link ObjectPool} that lets go of every instance it holds when the
 * scope closes, so they can be garbage-collected (taking from it afterwards
 * starts again from empty).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { ObjectPool } from "@thomasfosterau/effect-ext"
 *
 * const program = Effect.gen(function* () {
 *   const pool = yield* Effect.scoped(
 *     Effect.gen(function* () {
 *       const pool = yield* ObjectPool.makeScoped(() => ({ x: 0 }))
 *       pool.take()
 *       return pool
 *     }),
 *   )
 *   return pool.capacity
 * })
 * console.log(Effect.runSync(program))
 * // → 0
 * ```
 *
 * @since 0.8.0
 * @category constructors
 */
export const makeScoped = <A extends object>(
  build: () => A,
  options?: Options<A>,
): Effect.Effect<ObjectPool<A>, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => new ObjectPoolImpl(build, options)),
    (pool) => Effect.sync(pool.drop),
  );

/**
 * Resets `pool` when the current scope closes, however it closes (success,
 * failure or interruption): a frame's scope frees what the frame took.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { ObjectPool } from "@thomasfosterau/effect-ext"
 *
 * const pool = ObjectPool.makeUnsafe(() => ({ x: 0 }))
 * const frame = Effect.gen(function* () {
 *   yield* ObjectPool.resetOnClose(pool)
 *   pool.take().x = 1
 *   pool.take().x = 2
 *   return pool.taken
 * })
 * console.log(Effect.runSync(Effect.scoped(frame)), pool.taken)
 * // → 2 0
 * ```
 *
 * @since 0.8.0
 * @category combinators
 */
export const resetOnClose = <A extends object>(
  pool: ObjectPool<A>,
): Effect.Effect<void, never, Scope.Scope> => Effect.addFinalizer(() => Effect.sync(pool.reset));

/**
 * Runs `self`, then resets `pool` however `self` ends (success, failure or
 * interruption).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { ObjectPool } from "@thomasfosterau/effect-ext"
 *
 * const pool = ObjectPool.makeUnsafe(() => ({ x: 0 }))
 * const frame = Effect.sync(() => {
 *   pool.take()
 *   return pool.taken
 * })
 * console.log(Effect.runSync(frame.pipe(ObjectPool.resetAfter(pool))), pool.taken)
 * // → 1 0
 * ```
 *
 * @since 0.8.0
 * @category combinators
 */
export const resetAfter: {
  <B extends object>(
    pool: ObjectPool<B>,
  ): <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  <A, E, R, B extends object>(
    self: Effect.Effect<A, E, R>,
    pool: ObjectPool<B>,
  ): Effect.Effect<A, E, R>;
} = dual(
  2,
  <A, E, R, B extends object>(
    self: Effect.Effect<A, E, R>,
    pool: ObjectPool<B>,
  ): Effect.Effect<A, E, R> => Effect.ensuring(self, Effect.sync(pool.reset)),
);

/**
 * Returns `value`, throwing a `Panic.InvalidArgumentError` if it was not taken
 * from `pool` since its last reset: an instance kept past a reset, which the
 * next `take` would hand to someone else. Once a `take` has handed it out
 * again it is current, for its new taker and an old one alike. Checks only a pool made with
 * `checked`; for any other it returns `value` at no cost.
 *
 * @example
 * ```ts
 * import { ObjectPool } from "@thomasfosterau/effect-ext"
 *
 * const pool = ObjectPool.makeUnsafe(() => ({ x: 0 }), { checked: true })
 * const kept = pool.take()
 * pool.reset()
 * try {
 *   ObjectPool.checkUnsafe(pool, kept)
 * } catch (e) {
 *   console.log((e as Error).message)
 * }
 * // → ObjectPool.checkUnsafe: the value was not taken since the pool's last reset (generation 1)
 * ```
 *
 * @since 0.8.0
 * @category operations
 */
export const checkUnsafe = <A extends object>(pool: ObjectPool<A>, value: A): A => {
  if (pool.isCurrent(value)) return value;
  throw new InvalidArgumentError({
    operation: "ObjectPool.checkUnsafe",
    reason: `the value was not taken since the pool's last reset (generation ${pool.generation})`,
  });
};
