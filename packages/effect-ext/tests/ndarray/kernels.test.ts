// Each kernel is generated once per element type, so every operation runs on
// every type, on contiguous and on strided operands, against plain arithmetic
// stored through the result's typed array.
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as R from "effect/Record";
import * as DType from "@thomasfosterau/effect-ext/DType";
import * as NdArray from "@thomasfosterau/effect-ext/NdArray";
import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc";

const types = R.values(DType.all);
const left = [5, -6, 7, 8, 1, 3];
const right = [1, 2, 3, 4, 3, 3];

const native = {
  f64: Float64Array,
  f32: Float32Array,
  i32: Int32Array,
  u32: Uint32Array,
  i16: Int16Array,
  u16: Uint16Array,
  i8: Int8Array,
  u8: Uint8Array,
  bool: Uint8Array,
} as const;

/** Numbers as `dtype` stores them. */
const stored = (dtype: DType.DType, xs: ReadonlyArray<number>): Array<number> =>
  dtype.name === "bool"
    ? Arr.map(xs, (x) => (x === 0 ? 0 : 1))
    : Arr.fromIterable(native[dtype.name].from(xs));

/** The elements of an array as numbers. */
const numbers = (a: NdArray.NdArray): Array<number> => Arr.map(NdArray.toFlatArray(a), Number);

/** `xs` as a contiguous array and as a strided view of every other element. */
const layouts = (dtype: DType.DType, xs: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const values = stored(dtype, xs);
    const contiguous = yield* NdArray.astype(
      NdArray.fromTypedArray(Float64Array.from(values)),
      dtype,
    );
    const doubled = yield* NdArray.astype(
      NdArray.fromTypedArray(Float64Array.from(Arr.flatMap(values, (x) => [x, 0]))),
      dtype,
    );
    return [contiguous, NdArray.slice(doubled, [{ step: 2 }])] as const;
  });

/** Products as a 32-bit integer kernel computes them: exactly, modulo 2^32. */
const times = (dtype: DType.DType) =>
  dtype.name === "i32" || dtype.name === "u32" ? Math.imul : (a: number, b: number) => a * b;

const binaries: ReadonlyArray<
  readonly [Ufunc.Arithmetic, (dtype: DType.DType) => (a: number, b: number) => number]
> = [
  [Ufunc.add, () => (a, b) => a + b],
  [Ufunc.subtract, () => (a, b) => a - b],
  [Ufunc.multiply, times],
  [Ufunc.power, () => (a, b) => a ** b],
  [Ufunc.minimum, () => Math.min],
  [Ufunc.maximum, () => Math.max],
];

const comparisons: ReadonlyArray<readonly [Ufunc.Comparison, (a: number, b: number) => boolean]> = [
  [Ufunc.equal, (a, b) => a === b],
  [Ufunc.notEqual, (a, b) => a !== b],
  [Ufunc.less, (a, b) => a < b],
  [Ufunc.lessEqual, (a, b) => a <= b],
  [Ufunc.greater, (a, b) => a > b],
  [Ufunc.greaterEqual, (a, b) => a >= b],
];

const unaries: ReadonlyArray<
  readonly [Ufunc.Unary, (dtype: DType.DType) => (a: number) => number]
> = [
  [Ufunc.negative, () => (a) => -a],
  [Ufunc.absolute, () => Math.abs],
  [Ufunc.square, (dtype) => (a) => times(dtype)(a, a)],
];

const floats: ReadonlyArray<readonly [Ufunc.FloatUnary, (a: number) => number]> = [
  [Ufunc.exp, Math.exp],
  [Ufunc.expm1, Math.expm1],
  [Ufunc.log, Math.log],
  [Ufunc.log1p, Math.log1p],
  [Ufunc.log2, Math.log2],
  [Ufunc.log10, Math.log10],
  [Ufunc.sqrt, Math.sqrt],
  [Ufunc.sin, Math.sin],
  [Ufunc.cos, Math.cos],
  [Ufunc.tan, Math.tan],
  [Ufunc.tanh, Math.tanh],
  [Ufunc.floor, Math.floor],
  [Ufunc.ceil, Math.ceil],
  [Ufunc.rint, (a) => Math.round(a)],
];

const each = <A, E>(items: ReadonlyArray<A>, f: (a: A) => Effect.Effect<void, E>) =>
  Effect.forEach(items, f, { concurrency: 1, discard: true });

describe("kernels on every element type", () => {
  it.effect("binary arithmetic and comparisons", () =>
    each(types, (dtype) =>
      Effect.gen(function* () {
        const xs = yield* layouts(dtype, left);
        const ys = yield* layouts(dtype, right);
        const a = stored(dtype, left);
        const b = stored(dtype, right);
        yield* each(Arr.cartesian(xs, ys), ([x, y]) =>
          Effect.gen(function* () {
            yield* each(binaries, ([f, ref]) =>
              Effect.map(f(x, y), (out) =>
                expect(numbers(out)).toEqual(stored(out.dtype, Arr.zipWith(a, b, ref(out.dtype)))),
              ),
            );
            yield* each(comparisons, ([f, ref]) =>
              Effect.map(f(x, y), (out) =>
                expect(NdArray.toFlatArray(out)).toEqual(Arr.zipWith(a, b, ref)),
              ),
            );
            const quotient = yield* Ufunc.divide(x, y);
            expect(numbers(quotient)).toEqual(
              stored(
                quotient.dtype,
                Arr.zipWith(a, b, (p, q) => p / q),
              ),
            );
          }),
        );
      }),
    ),
  );

  it.effect("unary functions, clip and where", () =>
    each(types, (dtype) =>
      Effect.gen(function* () {
        const a = stored(dtype, left);
        const mask = [true, false, true, false, false, true];
        const flags = yield* NdArray.fromArray(DType.bool, mask);
        yield* each(yield* layouts(dtype, left), (x) =>
          Effect.gen(function* () {
            yield* each(unaries, ([f, ref]) =>
              Effect.map(f(x), (out) =>
                expect(numbers(out)).toEqual(stored(out.dtype, Arr.map(a, ref(out.dtype)))),
              ),
            );
            yield* each(floats, ([f, ref]) =>
              Effect.map(f(x), (out) =>
                expect(numbers(out)).toEqual(stored(out.dtype, Arr.map(a, ref))),
              ),
            );
            const clipped = yield* Ufunc.clip(x, 2, 6);
            expect(numbers(clipped)).toEqual(
              stored(
                clipped.dtype,
                Arr.map(a, (v) => Math.min(Math.max(v, 2), 6)),
              ),
            );
            const picked = yield* NdArray.where(flags, x, NdArray.slice(x, [{ step: -1 }]));
            expect(numbers(picked)).toEqual(
              Arr.zipWith(Arr.zip(mask, a), Arr.reverse(a), ([keep, v], w) => (keep ? v : w)),
            );
          }),
        );
      }),
    ),
  );

  it.effect("conversions between every pair of types", () =>
    each(Arr.cartesian(types, types), ([from, to]) =>
      Effect.gen(function* () {
        const a = stored(from, [0, 1, 7, 127, 200]);
        yield* each(yield* layouts(from, a), (x) =>
          Effect.map(NdArray.astype(x, to), (out) => expect(numbers(out)).toEqual(stored(to, a))),
        );
      }),
    ),
  );

  it.effect("reductions, scans and ranges", () =>
    each(types, (dtype) =>
      Effect.gen(function* () {
        // Long enough for the pairwise sum to split into blocks.
        const long = Arr.makeBy(300, (i) => (i * 7) % 5);
        const a = stored(dtype, long);
        const total = Arr.reduce(a, 0, (s, v) => s + v);
        yield* each(yield* layouts(dtype, long), (x) =>
          Effect.gen(function* () {
            expect(Ufunc.sum(x)).toBe(total);
            expect(Ufunc.min(x)).toBe(Math.min(...a));
            expect(Ufunc.max(x)).toBe(Math.max(...a));
            expect(Ufunc.argmin(x)).toBe(a.indexOf(Math.min(...a)));
            expect(Ufunc.argmax(x)).toBe(a.indexOf(Math.max(...a)));
            expect(Ufunc.prod(NdArray.slice(x, [{ stop: 4 }]))).toBe(
              Arr.reduce(a.slice(0, 4), 1, (p, v) => p * v),
            );
            const running = yield* Ufunc.cumsum(x);
            expect(numbers(running)).toEqual(
              stored(running.dtype, Arr.scan(a, 0, (s, v) => s + v).slice(1)),
            );
            const m = yield* NdArray.reshape(x, [30, 10]);
            expect(Ufunc.sum(yield* Ufunc.sumAxis(m, 0))).toBe(total);
            expect(numbers(yield* Ufunc.maxAxis(m, 1))).toEqual(
              Arr.makeBy(30, (r) => Math.max(...a.slice(r * 10, r * 10 + 10))),
            );
          }),
        );
      }),
    ),
  );

  it.effect("ranges", () =>
    each(
      Arr.filter(types, (dtype) => dtype.name !== "bool"),
      (dtype) =>
        Effect.map(NdArray.arange(dtype, 1, 7, 2), (a) => expect(numbers(a)).toEqual([1, 3, 5])),
    ),
  );
});
