// Each kernel is generated once per element type, so every operation runs on
// every type, on contiguous and on strided operands, against plain arithmetic
// stored through the result's typed array.
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as DType from "@thomasfosterau/effect-ext/DType";
import * as NdArray from "@thomasfosterau/effect-ext/NdArray";
import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc";

const types = Record.values(DType.all);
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
    ? Array.map(xs, (xValue) => (xValue === 0 ? 0 : 1))
    : Array.fromIterable(native[dtype.name].from(xs));

/** The elements of an array as numbers. */
const numbers = (ndArray: NdArray.NdArray): Array<number> =>
  Array.map(NdArray.toFlatArray(ndArray), Number);

/** `xs` as a contiguous array and as a strided view of every other element. */
const layouts = (dtype: DType.DType, xs: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const values = stored(dtype, xs);
    const contiguous = yield* NdArray.astype(
      NdArray.fromTypedArray(Float64Array.from(values)),
      dtype,
    );
    const doubled = yield* NdArray.astype(
      NdArray.fromTypedArray(Float64Array.from(Array.flatMap(values, (value) => [value, 0]))),
      dtype,
    );

    return [contiguous, NdArray.slice(doubled, [{ step: 2 }])] as const;
  });

/** Products as a 32-bit integer kernel computes them: exactly, modulo 2^32. */
const times = (dtype: DType.DType) =>
  dtype.name === "i32" || dtype.name === "u32"
    ? Math.imul
    : (first: number, second: number) => first * second;

const binaries: ReadonlyArray<
  readonly [Ufunc.Arithmetic, (dtype: DType.DType) => (a: number, b: number) => number]
> = [
  [Ufunc.add, () => (first, second) => first + second],
  [Ufunc.subtract, () => (first, second) => first - second],
  [Ufunc.multiply, times],
  [Ufunc.power, () => (first, second) => first ** second],
  [Ufunc.minimum, () => Math.min],
  [Ufunc.maximum, () => Math.max],
];

const comparisons: ReadonlyArray<readonly [Ufunc.Comparison, (a: number, b: number) => boolean]> = [
  [Ufunc.equal, (first, second) => first === second],
  [Ufunc.notEqual, (first, second) => first !== second],
  [Ufunc.less, (first, second) => first < second],
  [Ufunc.lessEqual, (first, second) => first <= second],
  [Ufunc.greater, (first, second) => first > second],
  [Ufunc.greaterEqual, (first, second) => first >= second],
];

const unaries: ReadonlyArray<
  readonly [Ufunc.Unary, (dtype: DType.DType) => (a: number) => number]
> = [
  [Ufunc.negative, () => (amount) => -amount],
  [Ufunc.absolute, () => Math.abs],
  [Ufunc.square, (dtype) => (amount) => times(dtype)(amount, amount)],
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
  [Ufunc.rint, (amount) => Math.round(amount)],
];

const each = <A, E>(items: ReadonlyArray<A>, transform: (a: A) => Effect.Effect<void, E>) =>
  Effect.forEach(items, transform, { concurrency: 1, discard: true });

describe("kernels on every element type", () => {
  it.effect("binary arithmetic and comparisons", () =>
    each(types, (dtype) =>
      Effect.gen(function* () {
        const xs = yield* layouts(dtype, left);
        const ys = yield* layouts(dtype, right);
        const firstStoredValue = stored(dtype, left);
        const secondStoredValue = stored(dtype, right);
        yield* each(Array.cartesian(xs, ys), ([firstNdArray, secondNdArray]) =>
          Effect.gen(function* () {
            yield* each(binaries, ([arithmetic, ref]) =>
              Effect.map(arithmetic(firstNdArray, secondNdArray), (out) =>
                expect(numbers(out)).toEqual(
                  stored(
                    out.dtype,
                    Array.zipWith(firstStoredValue, secondStoredValue, ref(out.dtype)),
                  ),
                ),
              ),
            );
            yield* each(comparisons, ([comparison, ref]) =>
              Effect.map(comparison(firstNdArray, secondNdArray), (out) =>
                expect(NdArray.toFlatArray(out)).toEqual(
                  Array.zipWith(firstStoredValue, secondStoredValue, ref),
                ),
              ),
            );
            const quotient = yield* Ufunc.divide(firstNdArray, secondNdArray);
            expect(numbers(quotient)).toEqual(
              stored(
                quotient.dtype,
                Array.zipWith(firstStoredValue, secondStoredValue, (point, value) => point / value),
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
        const storedValue = stored(dtype, left);
        const mask = [true, false, true, false, false, true];
        const flags = yield* NdArray.fromArray(DType.bool, mask);
        yield* each(yield* layouts(dtype, left), (ndArray) =>
          Effect.gen(function* () {
            yield* each(unaries, ([unary, ref]) =>
              Effect.map(unary(ndArray), (out) =>
                expect(numbers(out)).toEqual(
                  stored(out.dtype, Array.map(storedValue, ref(out.dtype))),
                ),
              ),
            );
            yield* each(floats, ([floatUnary, ref]) =>
              Effect.map(floatUnary(ndArray), (out) =>
                expect(numbers(out)).toEqual(stored(out.dtype, Array.map(storedValue, ref))),
              ),
            );
            const clipped = yield* Ufunc.clip(ndArray, 2, 6);
            expect(numbers(clipped)).toEqual(
              stored(
                clipped.dtype,
                Array.map(storedValue, (value) => Math.min(Math.max(value, 2), 6)),
              ),
            );
            const picked = yield* NdArray.where(
              flags,
              ndArray,
              NdArray.slice(ndArray, [{ step: -1 }]),
            );
            expect(numbers(picked)).toEqual(
              Array.zipWith(
                Array.zip(mask, storedValue),
                Array.reverse(storedValue),
                ([keep, value], weight) => (keep ? value : weight),
              ),
            );
          }),
        );
      }),
    ),
  );

  it.effect("conversions between every pair of types", () =>
    each(Array.cartesian(types, types), ([from, to]) =>
      Effect.gen(function* () {
        const storedValue = stored(from, [0, 1, 7, 127, 200]);
        yield* each(yield* layouts(from, storedValue), (ndArray) =>
          Effect.map(NdArray.astype(ndArray, to), (out) =>
            expect(numbers(out)).toEqual(stored(to, storedValue)),
          ),
        );
      }),
    ),
  );

  it.effect("reductions, scans and ranges", () =>
    each(types, (dtype) =>
      Effect.gen(function* () {
        // Long enough for the pairwise sum to split into blocks.
        const long = Array.makeBy(300, (index) => (index * 7) % 5);
        const storedValue = stored(dtype, long);
        const total = Array.reduce(storedValue, 0, (result, value) => result + value);
        yield* each(yield* layouts(dtype, long), (ndArray) =>
          Effect.gen(function* () {
            expect(Ufunc.sum(ndArray)).toBe(total);
            expect(Ufunc.min(ndArray)).toBe(Math.min(...storedValue));
            expect(Ufunc.max(ndArray)).toBe(Math.max(...storedValue));
            expect(Ufunc.argmin(ndArray)).toBe(storedValue.indexOf(Math.min(...storedValue)));
            expect(Ufunc.argmax(ndArray)).toBe(storedValue.indexOf(Math.max(...storedValue)));
            expect(Ufunc.prod(NdArray.slice(ndArray, [{ stop: 4 }]))).toBe(
              Array.reduce(storedValue.slice(0, 4), 1, (result, value) => result * value),
            );
            const running = yield* Ufunc.cumsum(ndArray);
            expect(numbers(running)).toEqual(
              stored(
                running.dtype,
                Array.scan(storedValue, 0, (result, value) => result + value).slice(1),
              ),
            );
            const reshapeResult = yield* NdArray.reshape(ndArray, [30, 10]);
            expect(Ufunc.sum(yield* Ufunc.sumAxis(reshapeResult, 0))).toBe(total);
            expect(numbers(yield* Ufunc.maxAxis(reshapeResult, 1))).toEqual(
              Array.makeBy(30, (index) =>
                Math.max(...storedValue.slice(index * 10, index * 10 + 10)),
              ),
            );
          }),
        );
      }),
    ),
  );

  it.effect("ranges", () =>
    each(
      Array.filter(types, (dtype) => dtype.name !== "bool"),
      (dtype) =>
        Effect.map(NdArray.arange(dtype, 1, 7, 2), (ndArray) =>
          expect(numbers(ndArray)).toEqual([1, 3, 5]),
        ),
    ),
  );
});
