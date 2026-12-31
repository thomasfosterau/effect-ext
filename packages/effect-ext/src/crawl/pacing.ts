/**
 * Per-origin pacing: the gap a polite crawler leaves between requests to
 * one origin, and the pause a `429` or `503` asks for. The schedule lives
 * behind {@link PacingStore}, so crawlers in several processes can share one
 * (a Durable Object or Redis implementation lives in the consuming
 * application); {@link layerMemory} serves one process.
 *
 * @since 0.7.0
 */
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import type * as Origin from "../Origin.ts";

/**
 * The shared per-origin schedule. Both operations must be atomic per origin.
 *
 * @since 0.7.0
 * @category services
 */
export class PacingStore extends Context.Service<
  PacingStore,
  {
    /**
     * Reserves the next slot for `origin` at or after `nowMillis` and returns
     * its start (epoch milliseconds). The slot after it starts no sooner than
     * `intervalMillis` later.
     */
    readonly reserve: (
      origin: Origin.Origin,
      intervalMillis: number,
      nowMillis: number,
    ) => Effect.Effect<number>;
    /** Moves `origin`'s next slot to no sooner than `notBeforeMillis`. */
    readonly defer: (origin: Origin.Origin, notBeforeMillis: number) => Effect.Effect<void>;
  }
>()("@thomasfosterau/effect-ext/Crawl/PacingStore") {}

/** Past this many origins, the memory store drops those whose next slot has passed. */
const PRUNE_ABOVE = 10_000;

/**
 * Builds an in-memory {@link PacingStore} for one process.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Pacing } from "@thomasfosterau/effect-ext/Crawl"
 * import { Origin } from "@thomasfosterau/effect-ext/Origin"
 *
 * const origin = Origin.make("https://example.com")
 * const program = Effect.gen(function* () {
 *   const store = yield* Pacing.makeMemory
 *   const first = yield* store.reserve(origin, 1000, 0)
 *   const second = yield* store.reserve(origin, 1000, 0)
 *   return [first, second]
 * })
 * console.log(Effect.runSync(program)) // [0, 1000]
 * ```
 *
 * @since 0.7.0
 * @category constructors
 */
export const makeMemory: Effect.Effect<PacingStore["Service"]> = Effect.sync(() => {
  const next = MutableHashMap.empty<string, number>();
  const prune = (nowMillis: number) => {
    if (MutableHashMap.size(next) <= PRUNE_ABOVE) return;
    Array.forEach(Array.fromIterable(next), ([origin, at]) => {
      if (at <= nowMillis) MutableHashMap.remove(next, origin);
    });
  };
  return PacingStore.of({
    reserve: (origin, intervalMillis, nowMillis) =>
      Effect.sync(() => {
        prune(nowMillis);
        const start = Math.max(
          nowMillis,
          Option.getOrElse(MutableHashMap.get(next, origin), () => 0),
        );
        MutableHashMap.set(next, origin, start + Math.max(0, intervalMillis));
        return start;
      }),
    defer: (origin, notBeforeMillis) =>
      Effect.sync(() => {
        const current = Option.getOrElse(MutableHashMap.get(next, origin), () => 0);
        MutableHashMap.set(next, origin, Math.max(current, notBeforeMillis));
      }),
  });
});

/**
 * An in-memory {@link PacingStore} for one process.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Pacing } from "@thomasfosterau/effect-ext/Crawl"
 * import { Origin } from "@thomasfosterau/effect-ext/Origin"
 *
 * const program = Pacing.paced(Origin.make("https://example.com"), "1 second")(Effect.succeed("fetched"))
 * Effect.runPromise(Effect.provide(program, Pacing.layerMemory)).then(console.log) // "fetched"
 * ```
 *
 * @since 0.7.0
 * @category layers
 */
export const layerMemory: Layer.Layer<PacingStore> = Layer.effect(PacingStore, makeMemory);

/**
 * Runs `effect` in `origin`'s next slot: it waits for the slot, runs, and
 * then holds the origin for `interval` after it finished. A request that
 * reserves its slot after the previous one finished therefore starts
 * `interval` after that end, whatever the response time; slots reserved
 * while one is in flight are `interval` apart start to start.
 * `PoliteClient.make` runs one request per origin at a time by
 * default, so its gaps are end to start.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Pacing } from "@thomasfosterau/effect-ext/Crawl"
 * import { Origin } from "@thomasfosterau/effect-ext/Origin"
 *
 * const origin = Origin.make("https://example.com")
 * const fetchPage = Effect.succeed("page")
 * const program = Effect.all([
 *   Pacing.paced(origin, "1 second")(fetchPage),
 *   Pacing.paced(origin, "1 second")(fetchPage),
 * ])
 * Effect.runPromise(Effect.provide(program, Pacing.layerMemory)).then(console.log) // ["page", "page"], a second apart
 * ```
 *
 * @since 0.7.0
 * @category combinators
 */
export const paced =
  (origin: Origin.Origin, interval: Duration.Input) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | PacingStore> =>
    Effect.gen(function* () {
      const store = yield* PacingStore;
      const intervalMillis = Duration.toMillis(Duration.fromInputUnsafe(interval));
      const now = yield* Clock.currentTimeMillis;
      const start = yield* store.reserve(origin, intervalMillis, now);
      if (start > now) yield* Effect.sleep(Duration.millis(start - now));
      return yield* effect.pipe(
        Effect.ensuring(
          Effect.flatMap(Clock.currentTimeMillis, (end) =>
            store.defer(origin, end + intervalMillis),
          ),
        ),
      );
    });

/**
 * Pauses `origin` for `duration` from now: what a `429` or `503`, with or
 * without `Retry-After`, asks of every request to the origin, not only the
 * one that was refused.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Pacing } from "@thomasfosterau/effect-ext/Crawl"
 * import { Origin } from "@thomasfosterau/effect-ext/Origin"
 *
 * const program = Pacing.pause(Origin.make("https://example.com"), "30 seconds")
 * Effect.runSync(Effect.provide(program, Pacing.layerMemory))
 * ```
 *
 * @since 0.7.0
 * @category combinators
 */
export const pause = (
  origin: Origin.Origin,
  duration: Duration.Input,
): Effect.Effect<void, never, PacingStore> =>
  Effect.gen(function* () {
    const store = yield* PacingStore;
    const now = yield* Clock.currentTimeMillis;
    yield* store.defer(origin, now + Duration.toMillis(Duration.fromInputUnsafe(duration)));
  });
