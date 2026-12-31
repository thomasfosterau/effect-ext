import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import * as DType from "@thomasfosterau/effect-ext/DType";
import * as NdArray from "@thomasfosterau/effect-ext/NdArray";

/** The elements of a shape. */
export const sizeOf = (shape: ReadonlyArray<number>): number =>
  Array.reduce(shape, 1, (total, second) => total * second);

/** `0, 1, …` reshaped to `shape`, as `f64`. */
export const counting = (shape: ReadonlyArray<number>) =>
  Effect.flatMap(NdArray.arange(DType.f64, 0, sizeOf(shape)), (flat) =>
    NdArray.reshape(flat, shape),
  );

/** Every index of a shape, in row-major order. */
export const indices = (shape: ReadonlyArray<number>): Array<Array<number>> =>
  Array.reduce(shape, Array.of(Array.empty<number>()), (acc: Array<Array<number>>, count) =>
    Array.flatMap(acc, (prefix) =>
      Array.map(Array.range(0, count - 1), (index) => [...prefix, index]),
    ),
  );

/** The defect an effect died with, if it died. */
export const defect = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<unknown> =>
  Effect.map(Effect.exit(effect), (exit) => Result.getOrUndefined(Exit.findDefect(exit)));

/** NumPy-style broadcast of two shapes, as a reference. */
export const broadcast = (
  left: ReadonlyArray<number>,
  right: ReadonlyArray<number>,
): Array<number> => {
  const largest = Math.max(left.length, right.length);
  return Array.makeBy(largest, (index) =>
    Math.max(
      left[index - (largest - left.length)] ?? 1,
      right[index - (largest - right.length)] ?? 1,
    ),
  );
};

/** Neumaier's compensated sum: a reference accurate to a few ulps. */
export const exactSum = (xs: Iterable<number>): number => {
  const start: readonly [number, number] = [0, 0];
  const [sum, code] = Array.reduce(Array.fromIterable(xs), start, ([scale, comp], xValue) => {
    const time = scale + xValue;
    return [
      time,
      comp + (Math.abs(scale) >= Math.abs(xValue) ? scale - time + xValue : xValue - time + scale),
    ] as const;
  });
  return sum + code;
};
