import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as DType from "@thomasfosterau/effect-ext/DType";
import * as NdArray from "@thomasfosterau/effect-ext/NdArray";
import * as Panic from "@thomasfosterau/effect-ext/Panic";
import * as Random from "@thomasfosterau/effect-ext/Random";
import * as Ufunc from "@thomasfosterau/effect-ext/Ufunc";
import { broadcast, defect, exactSum, sizeOf } from "./helpers.ts";

const f64 = (values: NdArray.Nested<number>) => NdArray.fromArray(DType.f64, values);
const list = NdArray.toArray;
const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

/** Doubles from a seeded generator, `scale` wide. */
const doubles = (count: number, seed: number) => {
  const rng = Random.philox(seed);
  return Float64Array.from(
    Array.makeBy(count, (index) =>
      index % 3 === 0 ? 1e8 + rng.nextDouble() : rng.nextDouble() * 1e-3,
    ),
  );
};

const broadcastBinary = ([sa, ones, drop, flip]: readonly [
  ReadonlyArray<number>,
  ReadonlyArray<boolean>,
  number,
  boolean,
]) =>
  Effect.gen(function* () {
    const sb = Array.map(sa, (count, index) => (ones[index] ? 1 : count)).slice(
      Math.min(drop, sa.length),
    );
    const firstNdArray = yield* NdArray.reshape(
      yield* NdArray.arange(DType.f64, 0, sizeOf(sa)),
      sa,
    );
    const secondNdArray = yield* NdArray.reshape(
      yield* NdArray.arange(DType.f64, 100, 100 + sizeOf(sb)),
      sb,
    );
    const [thirdNdArray, fourthNdArray] = flip
      ? [secondNdArray, firstNdArray]
      : [firstNdArray, secondNdArray];
    const out = yield* Ufunc.subtract(thirdNdArray, fourthNdArray);
    const target = broadcast(thirdNdArray.shape, fourthNdArray.shape);
    expect(out.shape).toEqual(target);
    const ex = NdArray.toFlatArray(NdArray.broadcastTo(thirdNdArray, target));
    const ey = NdArray.toFlatArray(NdArray.broadcastTo(fourthNdArray, target));
    expect(NdArray.toFlatArray(out)).toEqual(Array.zipWith(ex, ey, (left, right) => left - right));
  });

describe("Ufunc", () => {
  it.effect.prop(
    "broadcasts binary operations like the explicit loop",
    [
      Schema.Array(between(1, 4)).check(Schema.isBetweenLength(1, 3)),
      Schema.Array(Schema.Boolean).check(Schema.isBetweenLength(3, 3)),
      between(0, 3),
      Schema.Boolean,
    ],
    broadcastBinary,
  );

  it.effect("works on strided and reversed views", () =>
    Effect.gen(function* () {
      const ndArray = yield* NdArray.reshape(yield* NdArray.arange(DType.i32, 0, 12), [3, 4]);
      const view = NdArray.slice(NdArray.transpose(ndArray), [{ step: -2 }]);
      expect(list(yield* Ufunc.multiply(view, 10))).toEqual([
        [30, 70, 110],
        [10, 50, 90],
      ]);
    }),
  );

  it.effect("follows the promotion rules", () =>
    Effect.gen(function* () {
      const u8 = yield* NdArray.fromArray(DType.u8, [250, 3]);
      const i8 = yield* NdArray.fromArray(DType.i8, [-1, 2]);
      const mixed = yield* Ufunc.add(u8, i8);
      expect(mixed.dtype).toBe(DType.i16);
      expect(list(mixed)).toEqual([249, 5]);
      const wrapped = yield* Ufunc.add(u8, 10);
      expect(wrapped.dtype).toBe(DType.u8);
      expect(list(wrapped)).toEqual([4, 13]);
      expect((yield* Ufunc.add(u8, 0.5)).dtype).toBe(DType.f64);
      expect((yield* Ufunc.divide(u8, 2)).dtype).toBe(DType.f64);
      const f32 = yield* NdArray.fromArray(DType.f32, [1, 2]);
      expect((yield* Ufunc.divide(f32, 2)).dtype).toBe(DType.f32);
      expect((yield* Ufunc.exp(f32)).dtype).toBe(DType.f32);
      expect((yield* Ufunc.exp(u8)).dtype).toBe(DType.f64);
      const flags = yield* NdArray.fromArray(DType.bool, [true, false]);
      expect((yield* Ufunc.add(flags, flags)).dtype).toBe(DType.u8);
      expect((yield* Ufunc.add(flags, 1)).dtype).toBe(DType.i32);
      expect((yield* Ufunc.negative(flags)).dtype).toBe(DType.u8);
    }),
  );

  it.effect("multiplies 32-bit integers exactly modulo 2^32", () =>
    Effect.gen(function* () {
      const firstTypedArray = NdArray.fromTypedArray(new Int32Array([0x7fffffff, -3]));
      expect(list(yield* Ufunc.multiply(firstTypedArray, firstTypedArray))).toEqual([1, 9]);
      const secondTypedArray = NdArray.fromTypedArray(new Uint32Array([0xffffffff]));
      expect(list(yield* Ufunc.multiply(secondTypedArray, secondTypedArray))).toEqual([1]);
      expect(list(yield* Ufunc.square(secondTypedArray))).toEqual([1]);
      expect(list(yield* Ufunc.square(firstTypedArray))).toEqual([1, 9]);
      expect(list(yield* Ufunc.negative(NdArray.fromTypedArray(new Int8Array([-128]))))).toEqual([
        -128,
      ]);
    }),
  );

  it.effect("compares in a type that holds both sides", () =>
    Effect.gen(function* () {
      const u8 = yield* NdArray.fromArray(DType.u8, [1, 255]);
      expect(list(yield* Ufunc.less(u8, 300))).toEqual([true, true]);
      expect(list(yield* Ufunc.greater(300, u8))).toEqual([true, true]);
      expect(list(yield* Ufunc.greater(u8, -1))).toEqual([true, true]);
      expect(list(yield* Ufunc.equal(u8, 1.5))).toEqual([false, false]);
      expect(list(yield* Ufunc.lessEqual(u8, 255))).toEqual([true, true]);
      expect(list(yield* Ufunc.greaterEqual(u8, 2))).toEqual([false, true]);
      const ndArray = yield* f64([1, Number.NaN]);
      expect(list(yield* Ufunc.equal(ndArray, ndArray))).toEqual([true, false]);
      expect(list(yield* Ufunc.notEqual(ndArray, ndArray))).toEqual([false, true]);
      const f32 = yield* NdArray.fromArray(DType.f32, [0.1]);
      expect(list(yield* Ufunc.equal(f32, 0.1))).toEqual([false]);
      expect(list(yield* Ufunc.equal(f32, Math.fround(0.1)))).toEqual([true]);
    }),
  );

  it.effect("propagates NaN through minimum and maximum", () =>
    Effect.gen(function* () {
      const firstNdArray = yield* f64([1, Number.NaN, 3]);
      const secondNdArray = yield* f64([Number.NaN, 2, 0]);
      expect(list(yield* Ufunc.minimum(firstNdArray, secondNdArray))).toEqual([
        Number.NaN,
        Number.NaN,
        0,
      ]);
      expect(list(yield* Ufunc.maximum(firstNdArray, secondNdArray))).toEqual([
        Number.NaN,
        Number.NaN,
        3,
      ]);
    }),
  );

  it.effect("computes the float functions", () =>
    Effect.gen(function* () {
      const values = [0.25, 1, 4];
      const ndArray = yield* f64(values);
      const cases: ReadonlyArray<readonly [Ufunc.FloatUnary, (v: number) => number]> = [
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
      ];
      const results = yield* Effect.forEach(cases, ([floatUnary]) => floatUnary(ndArray), {
        concurrency: 1,
      });
      Array.forEach(Array.zip(results, cases), ([out, [, ref]]) =>
        expect(list(out)).toEqual(Array.map(values, ref)),
      );
      expect(list(yield* Ufunc.rint(yield* f64([0.5, 1.5, 2.5, -1.5, -2.5, 2.4])))).toEqual([
        0, 2, 2, -2, -2, 2,
      ]);
      expect(list(yield* Ufunc.absolute(yield* f64([-2, 3])))).toEqual([2, 3]);
      expect(list(yield* Ufunc.square(yield* NdArray.fromArray(DType.i16, [-3])))).toEqual([9]);
      expect(list(yield* Ufunc.power(yield* f64([2, 3]), yield* f64([3, 2])))).toEqual([8, 9]);
      expect(
        list(yield* Ufunc.clip(yield* NdArray.fromArray(DType.i32, [-5, 5, 50]), 0, 10)),
      ).toEqual([0, 5, 10]);
    }),
  );

  it.effect("writes into out, and dies on an out that does not fit", () =>
    Effect.gen(function* () {
      const ndArray = yield* f64([1, 2, 3]);
      const out = yield* NdArray.zeros(DType.f64, [3]);
      expect(yield* Ufunc.add(ndArray, 1, { out })).toBe(out);
      expect(list(out)).toEqual([2, 3, 4]);
      yield* Ufunc.multiply(out, out, { out });
      expect(list(out)).toEqual([4, 9, 16]);
      yield* Ufunc.sqrt(out, { out });
      expect(list(out)).toEqual([2, 3, 4]);
      const wrong = yield* NdArray.zeros(DType.f32, [3]);
      expect(yield* defect(Ufunc.add(ndArray, 1, { out: wrong }))).toBeInstanceOf(
        Panic.InvalidArgumentError,
      );
      const short = yield* NdArray.zeros(DType.f64, [2]);
      expect(yield* defect(Ufunc.add(ndArray, 1, { out: short }))).toBeInstanceOf(
        Panic.InvalidArgumentError,
      );
      expect(yield* defect(Ufunc.add(ndArray, yield* f64([1, 2])))).toBeInstanceOf(
        Panic.InvalidArgumentError,
      );
    }),
  );

  it.effect("reduces the whole array", () =>
    Effect.gen(function* () {
      const firstNdArray = yield* f64([
        [4, 1],
        [1, 0],
      ]);
      expect(Ufunc.sum(firstNdArray)).toBe(6);
      expect(Ufunc.mean(firstNdArray)).toBe(1.5);
      expect(Ufunc.prod(yield* f64([2, 3, 4]))).toBe(24);
      expect(Ufunc.prod(NdArray.transpose(firstNdArray))).toBe(0);
      expect(Ufunc.min(firstNdArray)).toBe(0);
      expect(Ufunc.max(firstNdArray)).toBe(4);
      expect(Ufunc.argmin(firstNdArray)).toBe(3);
      expect(Ufunc.argmax(firstNdArray)).toBe(0);
      // Row-major positions over a transposed view.
      expect(Ufunc.argmin(NdArray.transpose(firstNdArray))).toBe(3);
      const secondNdArray = yield* f64([
        [1, 9],
        [5, 2],
      ]);
      expect(Ufunc.argmax(NdArray.transpose(secondNdArray))).toBe(2);
      expect(Ufunc.argmin(yield* f64([3, Number.NaN, Number.NaN, 0]))).toBe(1);
      expect(Ufunc.max(yield* f64([3, Number.NaN, 7]))).toBeNaN();
      const withNaN = yield* f64([
        [1, 2],
        [Number.NaN, 0],
      ]);
      expect(Ufunc.min(NdArray.transpose(withNaN))).toBeNaN();
      expect(Ufunc.argmin(NdArray.transpose(withNaN))).toBe(1);
      expect(Ufunc.min(NdArray.transpose(secondNdArray))).toBe(1);
      expect(Ufunc.max(NdArray.transpose(secondNdArray))).toBe(9);
      const laterNaN = NdArray.transpose(
        yield* f64([
          [1, Number.NaN],
          [2, 0],
        ]),
      );
      expect(Ufunc.min(laterNaN)).toBeNaN();
      expect(Ufunc.max(laterNaN)).toBeNaN();
      const empty = yield* NdArray.zeros(DType.f64, [0]);
      expect(Ufunc.sum(empty)).toBe(0);
      expect(Ufunc.prod(empty)).toBe(1);
      expect(Ufunc.mean(empty)).toBeNaN();
      expect(() => Ufunc.min(empty)).toThrow(Panic.InvalidArgumentError);
      expect(() => Ufunc.argmax(empty)).toThrow(Panic.InvalidArgumentError);
    }),
  );

  it.effect("reduces along an axis", () =>
    Effect.gen(function* () {
      const array = yield* NdArray.fromArray(DType.i32, [
        [5, 2, 9],
        [3, 4, 1],
      ]);
      const sum0 = yield* Ufunc.sumAxis(array, 0);
      expect(list(sum0)).toEqual([8, 6, 10]);
      expect(sum0.dtype).toBe(DType.f64);
      expect(list(yield* Ufunc.sumAxis(array, -1))).toEqual([16, 8]);
      expect(list(yield* Ufunc.meanAxis(array, 1))).toEqual([16 / 3, 8 / 3]);
      expect(list(yield* Ufunc.prodAxis(array, 0))).toEqual([15, 8, 9]);
      expect(list(yield* Ufunc.minAxis(array, 0))).toEqual([3, 2, 1]);
      expect(list(yield* Ufunc.maxAxis(array, 1))).toEqual([9, 4]);
      expect(list(yield* Ufunc.argminAxis(array, 1))).toEqual([1, 2]);
      expect(list(yield* Ufunc.argmaxAxis(array, 0))).toEqual([0, 1, 0]);
      expect((yield* Ufunc.sumAxis(array, 1, { keepDims: false })).shape).toEqual([2]);
      const kept = yield* Ufunc.sumAxis(array, 1, { keepDims: true });
      expect(kept.shape).toEqual([2, 1]);
      expect(list(yield* Ufunc.subtract(array, kept))).toEqual([
        [-11, -14, -7],
        [-5, -4, -7],
      ]);
      const zeroWide = yield* NdArray.zeros(DType.f64, [2, 0]);
      expect(list(yield* Ufunc.sumAxis(zeroWide, 1))).toEqual([0, 0]);
      expect(list(yield* Ufunc.meanAxis(zeroWide, 1))).toEqual([Number.NaN, Number.NaN]);
      expect(yield* defect(Ufunc.maxAxis(zeroWide, 1))).toBeInstanceOf(Panic.InvalidArgumentError);
      expect(yield* defect(Ufunc.sumAxis(array, 2))).toBeInstanceOf(Panic.InvalidArgumentError);
      const f32 = yield* NdArray.fromArray(DType.f32, [[1, 2]]);
      expect((yield* Ufunc.sumAxis(f32, 1)).dtype).toBe(DType.f32);
    }),
  );

  it.effect("accumulates running sums", () =>
    Effect.gen(function* () {
      const array = yield* NdArray.fromArray(DType.u8, [
        [200, 100],
        [50, 25],
      ]);
      expect(list(yield* Ufunc.cumsum(array))).toEqual([200, 300, 350, 375]);
      expect(list(yield* Ufunc.cumsum(array, { axis: 1 }))).toEqual([
        [200, 300],
        [50, 75],
      ]);
      expect(list(yield* Ufunc.cumsum(NdArray.transpose(array), { axis: 1 }))).toEqual([
        [200, 250],
        [100, 125],
      ]);
    }),
  );

  it("sums pairwise within NumPy's error bound", () => {
    const eps = 2 ** -52;
    // Large values with tiny ones mixed in: naive summation loses the tiny ones.
    Array.forEach([1, 7, 8, 9, 127, 128, 129, 1000, 1 << 16, (1 << 20) + 3], (count) => {
      const xs = doubles(count, 7);
      const exact = exactSum(xs);
      const bound =
        Math.max(1, Math.ceil(Math.log2(count))) *
        eps *
        exactSum(Array.map(Array.fromIterable(xs), Math.abs));
      expect(Math.abs(Ufunc.sum(NdArray.fromTypedArray(xs)) - exact)).toBeLessThanOrEqual(bound);
    });
    // On a long run the pairwise error is far below the naive loop's.
    const xs = new Float64Array(1 << 20).fill(0.1);
    const naive = Array.reduce(Array.fromIterable(xs), 0, (total, xValue) => total + xValue);
    const exact = exactSum(xs);
    expect(Math.abs(Ufunc.sum(NdArray.fromTypedArray(xs)) - exact) * 100).toBeLessThan(
      Math.abs(naive - exact),
    );
  });

  it.effect("compares within a tolerance", () =>
    Effect.gen(function* () {
      const ndArray = yield* f64([1, 2]);
      expect(Ufunc.allClose(ndArray, yield* f64([1 + 1e-9, 2]))).toBe(true);
      const far = yield* f64([1.1, 2]);
      expect(Ufunc.allClose(ndArray, far)).toBe(false);
      expect(Ufunc.allClose(ndArray, far, { rtol: 0.2 })).toBe(true);
      expect(Ufunc.allClose(yield* f64([[1, 1]]), yield* f64([1]))).toBe(true);
      const nan = yield* f64([Number.NaN]);
      expect(Ufunc.allClose(nan, nan)).toBe(false);
      expect(Ufunc.allClose(nan, nan, { equalNan: true })).toBe(true);
      expect(Ufunc.allClose(nan, yield* f64([1]), { equalNan: true })).toBe(false);
      const inf = yield* f64([Infinity]);
      expect(Ufunc.allClose(inf, inf)).toBe(true);
    }),
  );

  it.effect("runs the same on every element type", () =>
    Effect.forEach(
      Record.values(DType.all),
      (dtype) =>
        Effect.gen(function* () {
          const isBool = dtype.name === "bool";
          const array = yield* NdArray.fromArray(dtype, isBool ? [true, false, true] : [1, 0, 3]);
          const ndArray = NdArray.slice(array, [{ step: -1 }]);
          expect(Array.map(NdArray.toFlatArray(yield* Ufunc.add(array, ndArray)), Number)).toEqual(
            isBool ? [2, 0, 2] : [4, 0, 4],
          );
          expect(Ufunc.sum(array)).toBe(isBool ? 2 : 4);
          expect(Ufunc.argmax(array)).toBe(isBool ? 0 : 2);
          expect(list(yield* Ufunc.greater(array, ndArray))).toEqual([false, false, !isBool]);
          const picked = yield* NdArray.where(yield* Ufunc.greater(array, 0), array, ndArray);
          expect(Array.map(NdArray.toFlatArray(picked), Number)).toEqual(
            isBool ? [1, 0, 1] : [1, 0, 3],
          );
        }),
      { concurrency: 1 },
    ),
  );
});
