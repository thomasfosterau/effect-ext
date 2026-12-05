import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import * as DType from "@thomasfosterau/effect-ext/DType";
import * as NdArray from "@thomasfosterau/effect-ext/NdArray";

/** The elements of a shape. */
export const sizeOf = (shape: ReadonlyArray<number>): number =>
  Arr.reduce(shape, 1, (a, b) => a * b);

/** `0, 1, …` reshaped to `shape`, as `f64`. */
export const counting = (shape: ReadonlyArray<number>) =>
  Effect.flatMap(NdArray.arange(DType.f64, 0, sizeOf(shape)), (flat) =>
    NdArray.reshape(flat, shape),
  );

/** Every index of a shape, in row-major order. */
export const indices = (shape: ReadonlyArray<number>): Array<Array<number>> =>
  Arr.reduce(shape, Arr.of(Arr.empty<number>()), (acc: Array<Array<number>>, n) =>
    Arr.flatMap(acc, (prefix) => Arr.map(Arr.range(0, n - 1), (i) => [...prefix, i])),
  );

/** The defect an effect died with, if it died. */
export const defect = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<unknown> =>
  Effect.map(Effect.exit(effect), (exit) => Result.getOrUndefined(Exit.findDefect(exit)));

/** NumPy-style broadcast of two shapes, as a reference. */
export const broadcast = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): Array<number> => {
  const n = Math.max(a.length, b.length);
  return Arr.makeBy(n, (i) => Math.max(a[i - (n - a.length)] ?? 1, b[i - (n - b.length)] ?? 1));
};

/** Neumaier's compensated sum: a reference accurate to a few ulps. */
export const exactSum = (xs: Iterable<number>): number => {
  const start: readonly [number, number] = [0, 0];
  const [sum, c] = Arr.reduce(Arr.fromIterable(xs), start, ([s, comp], x) => {
    const t = s + x;
    return [t, comp + (Math.abs(s) >= Math.abs(x) ? s - t + x : x - t + s)] as const;
  });
  return sum + c;
};
