/**
 * Seeded random number generators for simulation and statistics: Philox4x32-10
 * (counter-based, so any draw can be computed directly and streams split
 * freely), PCG32, and mulberry32 and a keyed hash kept for existing seeded
 * data. A generator also runs as Effect's own `Random` service.
 *
 * @example
 * ```ts
 * import { Effect, Random as EffectRandom } from "effect"
 * import * as Random from "@thomasfosterau/effect-ext/Random"
 *
 * const rng = Random.philox(42)
 * rng.nextDouble() // a double in [0, 1)
 * rng.nextBelow(6) // 0 to 5, unbiased
 *
 * // Independent named streams from one seed.
 * const weather = rng.split("weather")
 * const noise = Random.fillDouble(weather, new Float64Array(1024))
 *
 * // A pure draw for a key: the same seed and key always give the same number.
 * const luck = Random.keyedPhilox(42).double(7, 365, 0)
 *
 * // Effect's Random service, driven by a seeded generator.
 * const roll = EffectRandom.nextIntBetween(1, 6).pipe(Random.withGenerator(Random.pcg32(42)))
 * Effect.runSync(roll)
 * ```
 *
 * @since 0.5.0
 */
import * as Effect from "effect/Effect";
import * as Function from "effect/Function";
import * as Predicate from "effect/Predicate";
import * as EffectRandom from "effect/Random";
import { Mulberry32 as Mulberry32Impl, Pcg32, Philox } from "./internal/random/generators.ts";
import { philoxKeyed } from "./internal/random/philox.ts";
import { mix as mixHash } from "./internal/random/small.ts";
import { toDouble32, toDouble53, words64 } from "./internal/random/words.ts";
import { InvalidArgumentError } from "./Panic.ts";

/**
 * A seed: a non-negative safe integer (its 53 bits are used as they are) or a
 * string (hashed to 64 bits).
 *
 * @category models
 * @since 0.5.0
 */
export type Seed = number | string;

/**
 * A mutable, seeded stream of random numbers. Methods rather than functions,
 * so a hot loop pays one call per draw.
 *
 * @category models
 * @since 0.5.0
 */
export interface Generator {
  /** The algorithm's name, such as `"philox4x32-10"`. */
  readonly algorithm: string;
  /** The next uniformly distributed unsigned 32-bit integer. */
  nextU32(): number;
  /** A double in `[0, 1)` with all 53 bits of the mantissa random (two words). */
  nextDouble(): number;
  /** An integer in `[0, bound)`, unbiased, for an integer `bound` from 1 to 2^32. */
  nextBelow(bound: number): number;
  /** Fills `out` with consecutive 32-bit words and returns it. */
  fillU32(out: Uint32Array): Uint32Array;
  /** Fills `out` with consecutive `nextDouble`s and returns it. */
  fillDouble<A extends Float64Array | Float32Array>(out: A): A;
  /**
   * A generator for the child stream `name`: independent of this one and of
   * every other name, and the same whatever has been drawn from this one.
   */
  split(name: number | string): Generator;
  /** A copy at the same position, advancing independently from here on. */
  clone(): Generator;
}

/**
 * The mulberry32 generator, whose whole state is one 32-bit word that can be
 * read and saved.
 *
 * @category models
 * @since 0.5.0
 */
export interface Mulberry32 extends Generator {
  /** The current state; assign to restore a saved one. */
  state: number;
  /** One word over 2^32: the `[0, 1)` draw data seeded with mulberry32 was made with. */
  nextFloat32(): number;
}

/**
 * A stateless generator: a pure function from up to three integer keys to a
 * random number. The same keys always give the same draw, in any order, on
 * any thread.
 *
 * @category models
 * @since 0.5.0
 */
export interface Keyed {
  /** The algorithm's name. */
  readonly algorithm: string;
  /** An unsigned 32-bit integer for the keys. */
  u32(a: number, b: number, c: number): number;
  /** A double in `[0, 1)` for the keys, with 32 random bits (`u32 / 2^32`). */
  double(a: number, b: number, c: number): number;
}

const seedWords = (operation: string, seed: Seed): readonly [number, number] => {
  if (Predicate.isNumber(seed) && !(Number.isSafeInteger(seed) && seed >= 0)) {
    throw new InvalidArgumentError({
      operation,
      reason: `seed must be a non-negative safe integer or a string, got ${seed}`,
    });
  }
  return words64(seed);
};

/**
 * Options for a generator with streams.
 *
 * @category models
 * @since 0.5.0
 */
export interface StreamOptions {
  /** The stream: generators with the same seed and different streams are independent. Defaults to `0`. */
  readonly stream?: Seed;
}

/**
 * A Philox4x32-10 generator: the counter-based generator NumPy, cuRAND and
 * JAX offer, passing BigCrush. Its stream is part of the counter, so `split`
 * is free and any block can be computed without the ones before it.
 *
 * Throws an `InvalidArgumentError` for a negative or unsafe numeric seed.
 *
 * @example
 * ```ts
 * import * as Random from "@thomasfosterau/effect-ext/Random"
 *
 * const a = Random.philox(1, { stream: "voters" })
 * const b = Random.philox(1, { stream: "voters" })
 * a.nextU32() === b.nextU32() // true
 * ```
 *
 * @category constructors
 * @since 0.5.0
 */
export const philox = (seed: Seed, options?: StreamOptions): Generator => {
  const [k1, k0] = seedWords("Random.philox", seed);
  const [s1, s0] = seedWords("Random.philox", options?.stream ?? 0);
  return new Philox(k0, k1, s0, s1);
};

/**
 * A PCG32 generator (O'Neill's `pcg32_random_r`, XSH RR 64/32): 64 bits of
 * state and a stream selector, small and fast for sequential use. The
 * numeric seed and stream are `initstate` and `initseq` of the reference
 * `pcg32_srandom_r`, so its outputs match the reference implementation.
 *
 * Throws an `InvalidArgumentError` for a negative or unsafe numeric seed.
 *
 * @example
 * ```ts
 * import * as Random from "@thomasfosterau/effect-ext/Random"
 *
 * const rng = Random.pcg32(42, { stream: 54 })
 * rng.nextU32() // 0xa15c02b7, as in pcg32-demo
 * ```
 *
 * @category constructors
 * @since 0.5.0
 */
export const pcg32 = (seed: Seed, options?: StreamOptions): Generator =>
  Pcg32.make(seedWords("Random.pcg32", seed), seedWords("Random.pcg32", options?.stream ?? 0));

/**
 * The mulberry32 generator. Small and quick but not statistically strong:
 * use it only to reproduce sequences already seeded with it. Its state is
 * the 32-bit seed, readable and writable as `state`.
 *
 * @example
 * ```ts
 * import * as Random from "@thomasfosterau/effect-ext/Random"
 *
 * const dice = Random.mulberry32(7)
 * dice.nextFloat32()
 * const saved = dice.state
 * ```
 *
 * @category constructors
 * @since 0.5.0
 */
export const mulberry32 = (state: number): Mulberry32 => new Mulberry32Impl(state >>> 0);

/**
 * The 32-bit keyed hash behind `keyedMix`, as a plain function. Its output
 * is fixed: data seeded with it stays reproducible across versions.
 *
 * @example
 * ```ts
 * import * as Random from "@thomasfosterau/effect-ext/Random"
 *
 * Random.mix(1, 2, 3, 4) === Random.keyedMix(1).u32(2, 3, 4) // true
 * ```
 *
 * @category keyed
 * @since 0.5.0
 */
export const mix: (seed: number, a: number, b: number, c: number) => number = mixHash;

/**
 * A keyed generator from a fast 32-bit avalanche hash of a 32-bit seed and
 * three keys. Cheaper than `keyedPhilox` and good enough for game
 * simulation; its output is fixed, so seeded worlds stay the same.
 *
 * @example
 * ```ts
 * import * as Random from "@thomasfosterau/effect-ext/Random"
 *
 * const luck = Random.keyedMix(2026)
 * luck.double(1234, 365, 10) // person 1234, day 365, salt 10
 * ```
 *
 * @category keyed
 * @since 0.5.0
 */
export const keyedMix = (seed: number): Keyed => {
  const shifted = seed >>> 0;
  return {
    algorithm: "mix",
    u32: (first, second, third) => mixHash(shifted, first, second, third),
    double: (first, second, third) => toDouble32(mixHash(shifted, first, second, third)),
  };
};

/**
 * A keyed generator from one Philox4x32-10 block: the seed is the key and
 * the three keys and the stream are the counter. Statistically strong at
 * the cost of ten rounds per draw.
 *
 * @example
 * ```ts
 * import * as Random from "@thomasfosterau/effect-ext/Random"
 *
 * const draws = Random.keyedPhilox(9, { stream: "turnout" })
 * draws.u32(1, 2, 3) === Random.keyedPhilox(9, { stream: "turnout" }).u32(1, 2, 3) // true
 * ```
 *
 * @category keyed
 * @since 0.5.0
 */
export const keyedPhilox = (seed: Seed, options?: StreamOptions): Keyed => {
  const [k1, k0] = seedWords("Random.keyedPhilox", seed);
  const [, stream] = seedWords("Random.keyedPhilox", options?.stream ?? 0);
  const block = new Uint32Array(4);
  const draw = (first: number, second: number, third: number) =>
    philoxKeyed(k0, k1, first, second, third, stream, block);
  return {
    algorithm: "philox4x32-10",
    u32: draw,
    double: (first, second, third) => toDouble32(draw(first, second, third)),
  };
};

/**
 * Fills a typed array with doubles in `[0, 1)` from a generator, returning it.
 *
 * @example
 * ```ts
 * import * as Random from "@thomasfosterau/effect-ext/Random"
 *
 * const xs = Random.fillDouble(Random.philox(3), new Float64Array(8))
 * ```
 *
 * @category bulk
 * @since 0.5.0
 */
export const fillDouble = <A extends Float64Array | Float32Array>(
  generator: Generator,
  out: A,
): A => generator.fillDouble(out);

/**
 * Fills a `Uint32Array` with 32-bit words from a generator, returning it.
 * Philox fills four words per block straight into the array.
 *
 * @example
 * ```ts
 * import * as Random from "@thomasfosterau/effect-ext/Random"
 *
 * const words = Random.fillU32(Random.philox(3), new Uint32Array(1024))
 * ```
 *
 * @category bulk
 * @since 0.5.0
 */
export const fillU32 = (generator: Generator, out: Uint32Array): Uint32Array =>
  generator.fillU32(out);

const SAFE_SPAN = Number.MAX_SAFE_INTEGER - Number.MIN_SAFE_INTEGER + 1;

/**
 * Effect's `Random` service backed by a generator: `nextDoubleUnsafe` is the
 * generator's `nextDouble`, and `nextIntUnsafe` a safe integer from it.
 *
 * @example
 * ```ts
 * import { Effect, Random as EffectRandom } from "effect"
 * import * as Random from "@thomasfosterau/effect-ext/Random"
 *
 * const program = EffectRandom.next.pipe(
 *   Effect.provideService(EffectRandom.Random, Random.toEffectRandom(Random.philox(5))),
 * )
 * Effect.runSync(program)
 * ```
 *
 * @category interop
 * @since 0.5.0
 */
export const toEffectRandom = (generator: Generator): EffectRandom.Random => ({
  nextDoubleUnsafe: () => generator.nextDouble(),
  nextIntUnsafe: () =>
    Math.floor(toDouble53(generator.nextU32(), generator.nextU32()) * SAFE_SPAN) +
    Number.MIN_SAFE_INTEGER,
});

/**
 * Runs an effect with Effect's `Random` service drawing from `generator`.
 * The generator advances as the effect draws, so reuse a `clone` to replay.
 *
 * @example
 * ```ts
 * import { Effect, Random as EffectRandom } from "effect"
 * import * as Random from "@thomasfosterau/effect-ext/Random"
 *
 * const shuffled = EffectRandom.shuffle([1, 2, 3, 4]).pipe(
 *   Random.withGenerator(Random.philox("deck")),
 * )
 * Effect.runSync(shuffled)
 * ```
 *
 * @category interop
 * @since 0.5.0
 */
export const withGenerator: {
  (generator: Generator): <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  <A, E, R>(self: Effect.Effect<A, E, R>, generator: Generator): Effect.Effect<A, E, R>;
} = Function.dual(
  2,
  <A, E, R>(self: Effect.Effect<A, E, R>, generator: Generator): Effect.Effect<A, E, R> =>
    Effect.provideService(self, EffectRandom.Random, toEffectRandom(generator)),
);
