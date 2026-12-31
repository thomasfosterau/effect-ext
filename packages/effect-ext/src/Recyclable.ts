/**
 * The `Recyclable` trait: a mutable value that can be put back to a clean
 * state in place, so a `Pool` can hand the same instance out again instead of
 * allocating a new one. Like `Equal` and `Hash`, it is a method under a
 * symbol.
 *
 * @since 0.8.0
 */
import * as Predicate from "effect/Predicate";

/**
 * The key of the method that resets a `Recyclable` value.
 *
 * @since 0.8.0
 * @category symbols
 */
export const symbol: unique symbol = Symbol.for("@thomasfosterau/effect-ext/Recyclable");

/**
 * A mutable value that resets itself in place: after `[Recyclable.symbol]()`
 * it must hold nothing of its last use, as if it were new.
 *
 * @since 0.8.0
 * @category models
 */
export interface Recyclable {
  [symbol](): void;
}

/**
 * Whether `input` implements {@link Recyclable}.
 *
 * @example
 * ```ts
 * import { Recyclable } from "@thomasfosterau/effect-ext"
 *
 * class Hit implements Recyclable.Recyclable {
 *   [Recyclable.symbol]() {
 *     this.distance = 0
 *   }
 *   distance = 0
 * }
 * console.log(Recyclable.isRecyclable(new Hit()), Recyclable.isRecyclable({ distance: 0 }))
 * // → true false
 * ```
 *
 * @since 0.8.0
 * @category guards
 */
export const isRecyclable = (input: unknown): input is Recyclable =>
  Predicate.hasProperty(input, symbol) && Predicate.isFunction(input[symbol]);

/**
 * Resets `self` in place.
 *
 * @example
 * ```ts
 * import { Recyclable } from "@thomasfosterau/effect-ext"
 *
 * class Hit implements Recyclable.Recyclable {
 *   [Recyclable.symbol]() {
 *     this.distance = 0
 *   }
 *   distance = 0
 * }
 * const hit = new Hit()
 * hit.distance = 4.5
 * Recyclable.recycle(hit)
 * console.log(hit.distance)
 * // → 0
 * ```
 *
 * @since 0.8.0
 * @category operations
 */
export const recycle = (self: Recyclable): void => self[symbol]();
