import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { NodeInspectSymbol } from "effect/Inspectable";
import * as Number from "effect/Number";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Allocator from "@thomasfosterau/effect-ext/Allocator";
import * as DType from "@thomasfosterau/effect-ext/DType";
import * as NdArray from "@thomasfosterau/effect-ext/NdArray";
import * as Panic from "@thomasfosterau/effect-ext/Panic";
import { counting, defect, indices } from "./helpers.ts";

const dim = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
/** `NdArray.sort`, named so the lint does not take it for `Array.prototype.sort`. */
const sortAlong = NdArray.sort;

const shapeArb = Schema.Array(dim(1, 4)).check(Schema.isBetweenLength(1, 4));

const transposeTwice = ([shape]: readonly [ReadonlyArray<number>]) =>
  Effect.gen(function* () {
    const firstNdArray = yield* counting(shape);
    const secondNdArray = NdArray.transpose(firstNdArray);
    expect(NdArray.equals(NdArray.transpose(secondNdArray), firstNdArray)).toBe(true);
    Array.forEach(indices(shape), (idx) =>
      expect(NdArray.get(secondNdArray, Array.reverse(idx))).toBe(NdArray.get(firstNdArray, idx)),
    );
  });

const reshapeRoundTrip = ([shape, viaTranspose]: readonly [ReadonlyArray<number>, boolean]) =>
  Effect.gen(function* () {
    const base = yield* counting(shape);
    const currentBase = viaTranspose ? NdArray.transpose(base) : base;
    const flat = yield* NdArray.ravel(currentBase);
    expect(NdArray.toFlatArray(flat)).toEqual(NdArray.toFlatArray(currentBase));
    const back = yield* NdArray.reshape(flat, currentBase.shape);
    expect(NdArray.equals(back, currentBase)).toBe(true);
  });

const broadcastTile = ([shape, extra]: readonly [ReadonlyArray<number>, ReadonlyArray<number>]) =>
  Effect.gen(function* () {
    const ones = Array.map(shape, (count, index) => (index % 2 === 0 ? 1 : count));
    const firstNdArray = yield* counting(ones);
    const target = [...extra, ...shape];
    const secondNdArray = NdArray.broadcastTo(firstNdArray, target);
    expect(secondNdArray.shape).toEqual(target);
    Array.forEach(indices(target), (idx) => {
      const source = Array.map(idx.slice(extra.length), (index, position) =>
        ones[position] === 1 ? 0 : index,
      );
      expect(NdArray.get(secondNdArray, idx)).toBe(NdArray.get(firstNdArray, source));
    });
  });

const stableArgsort = ([xs]: readonly [ReadonlyArray<number>]) =>
  Effect.gen(function* () {
    const order = yield* NdArray.argsort(NdArray.fromTypedArray(Int32Array.from(xs)));
    const expected = Array.sort(
      Array.map(xs, (xValue, index) => [xValue, index] as const),
      Order.Tuple([Number.Order, Number.Order]),
    );
    expect(NdArray.toFlatArray(order)).toEqual(Array.map(expected, (points) => points[1]));
  });

describe("DType", () => {
  it("promotion is symmetric and idempotent", () => {
    const all = Record.values(DType.all);
    Array.forEach(all, (dType) => {
      expect(DType.promote(dType, dType)).toBe(dType);
      Array.forEach(all, (other) =>
        expect(DType.promote(dType, other)).toBe(DType.promote(other, dType)),
      );
    });
  });

  it("promotes to a type that holds both", () => {
    expect(DType.promote(DType.u8, DType.i8).name).toBe("i16");
    expect(DType.promote(DType.u16, DType.i16).name).toBe("i32");
    expect(DType.promote(DType.u32, DType.i32).name).toBe("f64");
    expect(DType.promote(DType.f32, DType.u16).name).toBe("f32");
    expect(DType.promote(DType.f32, DType.i32).name).toBe("f64");
    expect(DType.promote(DType.bool, DType.i8).name).toBe("i8");
    expect(DType.toFloat(DType.f32)).toBe(DType.f32);
    expect(DType.toFloat(DType.u8)).toBe(DType.f64);
  });

  it("names, wraps and recognises types", () => {
    expect(DType.fromName("u16")).toBe(DType.u16);
    expect(DType.fromTypedArray(new Int16Array(1))).toBe(DType.i16);
    expect(DType.fromTypedArray(new Uint32Array(1))).toBe(DType.u32);
    expect(DType.fromTypedArray(new Uint16Array(1))).toBe(DType.u16);
    expect(DType.fromTypedArray(new Int8Array(1))).toBe(DType.i8);
    expect(DType.fromTypedArray(new Uint8Array(1))).toBe(DType.u8);
    expect(DType.isDType(DType.bool)).toBe(true);
    expect(DType.isDType({ name: "f64" })).toBe(false);
    expect(Array.every([DType.f32, DType.i32, DType.u32], (dType) => dType.wgsl)).toBe(true);
    expect(DType.f64.wgsl).toBe(false);
    expect(DType.isIntegral(DType.bool)).toBe(true);
    expect(DType.isIntegral(DType.f64)).toBe(false);
  });
});

describe("NdArray", () => {
  it.effect("builds from nested arrays and reads back", () =>
    Effect.gen(function* () {
      const array = yield* NdArray.fromArray(DType.i16, [
        [1, 2, 3],
        [4, 5, 6],
      ]);
      expect(array.shape).toEqual([2, 3]);
      expect(array.strides).toEqual([3, 1]);
      expect(NdArray.get(array, [1, 2])).toBe(6);
      expect(NdArray.get(array, [-1, -3])).toBe(4);
      NdArray.set(array, [0, 0], 9);
      expect(NdArray.toArray(array)).toEqual([
        [9, 2, 3],
        [4, 5, 6],
      ]);
      expect(String(array)).toContain("NdArray");
      expect(array.toJSON().dtype).toBe("i16");
      expect(array[NodeInspectSymbol]()).toEqual(array.toJSON());
      expect(array.pipe(NdArray.transpose).shape).toEqual([3, 2]);
      const scalar = yield* NdArray.fromArray(DType.f64, 3);
      expect(scalar.shape).toEqual([]);
      expect(NdArray.toArray(scalar)).toBe(3);
      expect(NdArray.isNdArray(array)).toBe(true);
      expect(NdArray.isNdArray(null)).toBe(false);
    }),
  );

  it.effect("panics on ragged input, bad indices and bad shapes", () =>
    Effect.gen(function* () {
      expect(yield* defect(NdArray.fromArray(DType.f64, [[1, 2], [3]]))).toBeInstanceOf(
        Panic.InvalidArgumentError,
      );
      const parsed: NdArray.Nested<number> = yield* Schema.decodeEffect(Schema.Any)(["x"]);
      expect(yield* defect(NdArray.fromArray(DType.f64, parsed))).toBeInstanceOf(
        Panic.InvalidArgumentError,
      );
      const ndArray = yield* counting([2, 2]);
      expect(() => NdArray.get(ndArray, [2, 0])).toThrow(Panic.IndexOutOfBoundsError);
      expect(() => NdArray.get(ndArray, [0.5, 0])).toThrow(Panic.IndexOutOfBoundsError);
      expect(() => NdArray.get(ndArray, [0])).toThrow(Panic.InvalidArgumentError);
      expect(yield* defect(NdArray.zeros(DType.f64, [-1]))).toBeInstanceOf(
        Panic.InvalidArgumentError,
      );
      expect(yield* defect(NdArray.reshape(ndArray, [3]))).toBeInstanceOf(
        Panic.InvalidArgumentError,
      );
      expect(yield* defect(NdArray.reshape(ndArray, [-1, -1]))).toBeInstanceOf(
        Panic.InvalidArgumentError,
      );
      expect(() => NdArray.transpose(ndArray, [0, 0])).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.transpose(ndArray, [0])).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.broadcastTo(ndArray, [3, 2])).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.broadcastTo(ndArray, [2])).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.slice(ndArray, [{ step: 0 }])).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.slice(ndArray, [0, 0, 0])).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.fromTypedArray(new Float64Array(3), { shape: [2, 2] })).toThrow(
        Panic.InvalidArgumentError,
      );
    }),
  );

  it.effect("slices like Python", () =>
    Effect.gen(function* () {
      const xs = Array.range(0, 9);
      const firstNdArray = yield* counting([10]);
      const cases: Array<readonly [NdArray.Selector, ReadonlyArray<number>]> = [
        [{ start: 2, stop: 7 }, xs.slice(2, 7)],
        [{ start: -3 }, xs.slice(-3)],
        [{ step: 3 }, [0, 3, 6, 9]],
        [{ step: -1 }, Array.reverse(xs)],
        [{ start: 8, stop: 2, step: -2 }, [8, 6, 4]],
        [{ start: -100, stop: 100 }, xs],
        [{ start: 100, step: -3 }, [9, 6, 3, 0]],
        [{ start: 5, stop: 5 }, []],
        [{ start: 2, stop: 7, step: -1 }, []],
      ];
      Array.forEach(cases, ([sel, expected]) =>
        expect(NdArray.toFlatArray(NdArray.slice(firstNdArray, [sel]))).toEqual(expected),
      );
      const secondNdArray = yield* counting([3, 4]);
      expect(NdArray.toArray(NdArray.slice(secondNdArray, [1]))).toEqual([4, 5, 6, 7]);
      expect(NdArray.toArray(NdArray.slice(secondNdArray, [{}, -1]))).toEqual([3, 7, 11]);
      expect(
        NdArray.toArray(NdArray.slice(secondNdArray, [{ step: 2 }, { start: 1, step: 2 }])),
      ).toEqual([
        [1, 3],
        [9, 11],
      ]);
    }),
  );

  it.effect.prop("transposing twice is the identity", [shapeArb], transposeTwice);

  it.effect.prop(
    "reshape round-trips and keeps row-major order, through views or copies",
    [shapeArb, Schema.Boolean],
    reshapeRoundTrip,
  );

  it.effect("reshape is a view when the strides allow it", () =>
    Effect.gen(function* () {
      const ndArray = yield* counting([4, 6]);
      expect((yield* NdArray.reshape(ndArray, [2, 2, 6])).data).toBe(ndArray.data);
      // Every other row: not contiguous, but each kept row still is.
      const rows = NdArray.slice(ndArray, [{ step: 2 }]);
      const split = yield* NdArray.reshape(rows, [2, 2, 3]);
      expect(split.data).toBe(ndArray.data);
      expect(NdArray.toFlatArray(split)).toEqual(NdArray.toFlatArray(rows));
      const padded = yield* NdArray.reshape(rows, [2, 6, 1]);
      expect(padded.data).toBe(ndArray.data);
      expect(NdArray.toFlatArray(padded)).toEqual(NdArray.toFlatArray(rows));
      expect((yield* NdArray.reshape(NdArray.transpose(ndArray), [24])).data).not.toBe(
        ndArray.data,
      );
      expect((yield* NdArray.reshape(ndArray, [-1])).shape).toEqual([24]);
      const empty = yield* NdArray.zeros(DType.f64, [0, 3]);
      expect((yield* NdArray.reshape(empty, [-1, 3])).shape).toEqual([0, 3]);
    }),
  );

  it.effect.prop(
    "broadcastTo matches an explicit tile",
    [shapeArb, Schema.Array(dim(1, 3)).check(Schema.isMaxLength(2))],
    broadcastTile,
  );

  it.effect("expands and squeezes axes", () =>
    Effect.gen(function* () {
      const firstNdArray = yield* counting([3]);
      expect(NdArray.expandDims(firstNdArray, 0).shape).toEqual([1, 3]);
      expect(NdArray.expandDims(firstNdArray, -1).shape).toEqual([3, 1]);
      const secondNdArray = yield* NdArray.zeros(DType.f64, [1, 3, 1]);
      expect(NdArray.squeeze(secondNdArray).shape).toEqual([3]);
      expect(NdArray.squeeze(secondNdArray, -1).shape).toEqual([1, 3]);
      expect(() => NdArray.squeeze(secondNdArray, 1)).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.expandDims(firstNdArray, 3)).toThrow(Panic.InvalidArgumentError);
    }),
  );

  it.effect("constructs ranges, constants and identities", () =>
    Effect.gen(function* () {
      expect(NdArray.toArray(yield* NdArray.arange(DType.i32, 5, 0, -2))).toEqual([5, 3, 1]);
      expect(NdArray.toArray(yield* NdArray.arange(DType.i32, 0, 0))).toEqual([]);
      expect(yield* defect(NdArray.arange(DType.f64, 0, 1, 0))).toBeInstanceOf(
        Panic.InvalidArgumentError,
      );
      expect(NdArray.toArray(yield* NdArray.linspace(DType.f64, 0, 1, 3))).toEqual([0, 0.5, 1]);
      expect(NdArray.toArray(yield* NdArray.linspace(DType.f64, 2, 9, 1))).toEqual([2]);
      expect(NdArray.toArray(yield* NdArray.full(DType.bool, [2], true))).toEqual([true, true]);
      expect(NdArray.toArray(yield* NdArray.full(DType.u8, [2], 7))).toEqual([7, 7]);
      expect(NdArray.toArray(yield* NdArray.eye(DType.u8, 3))).toEqual([
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ]);
      expect((yield* NdArray.eye(DType.u8, 0)).shape).toEqual([0, 0]);
    }),
  );

  it.effect("converts element types as typed arrays do", () =>
    Effect.gen(function* () {
      const array = yield* NdArray.fromArray(DType.f64, [1.9, -1.9, 256, 0, globalThis.Number.NaN]);
      expect(NdArray.toArray(yield* NdArray.astype(array, DType.u8))).toEqual([1, 255, 0, 0, 0]);
      expect(NdArray.toArray(yield* NdArray.astype(array, DType.bool))).toEqual([
        true,
        true,
        true,
        false,
        true,
      ]);
      expect(NdArray.toArray(yield* NdArray.astype(array, DType.i8))).toEqual([1, -1, 0, 0, 0]);
      const copy = yield* NdArray.copy(array);
      expect(copy.data).not.toBe(array.data);
      expect(NdArray.toFlatArray(copy)).toEqual(NdArray.toFlatArray(array));
    }),
  );

  it.effect("wraps typed arrays without copying and exports them", () =>
    Effect.gen(function* () {
      const data = new Float32Array([1, 2, 3, 4]);
      const firstTypedArray = NdArray.fromTypedArray(data, { shape: [2, 2] });
      expect(NdArray.toTypedArray(firstTypedArray).buffer).toBe(data.buffer);
      const secondTypedArray = NdArray.toTypedArray(NdArray.transpose(firstTypedArray));
      expect(Array.fromIterable(secondTypedArray)).toEqual([1, 3, 2, 4]);
      expect(secondTypedArray.buffer).not.toBe(data.buffer);
      const flags = NdArray.fromTypedArray(new Uint8Array([0, 2]), { dtype: DType.bool });
      expect(NdArray.toArray(flags)).toEqual([false, true]);
      expect(yield* NdArray.ascontiguous(firstTypedArray)).toBe(firstTypedArray);
      expect(
        NdArray.isContiguous(yield* NdArray.ascontiguous(NdArray.transpose(firstTypedArray))),
      ).toBe(true);
      expect(NdArray.equals(firstTypedArray, NdArray.transpose(firstTypedArray))).toBe(false);
      expect(NdArray.equals(firstTypedArray, NdArray.slice(firstTypedArray, [0]))).toBe(false);
    }),
  );

  it.effect("takes along an axis or the flattened array", () =>
    Effect.gen(function* () {
      const ndArray = yield* counting([3, 2]);
      expect(NdArray.toArray(yield* NdArray.take(ndArray, [2, 0, 2], { axis: 0 }))).toEqual([
        [4, 5],
        [0, 1],
        [4, 5],
      ]);
      expect(NdArray.toArray(yield* NdArray.take(ndArray, [1], { axis: -1 }))).toEqual([
        [1],
        [3],
        [5],
      ]);
      expect(NdArray.toArray(yield* NdArray.take(ndArray, [5, -6]))).toEqual([5, 0]);
      expect(yield* defect(NdArray.take(ndArray, [6]))).toBeInstanceOf(Panic.IndexOutOfBoundsError);
    }),
  );

  it.effect("where broadcasts and promotes", () =>
    Effect.gen(function* () {
      const firstArray = yield* NdArray.fromArray(DType.bool, [[true], [false]]);
      const secondArray = yield* NdArray.fromArray(DType.i8, [1, 2, 3]);
      const thirdArray = yield* NdArray.fromArray(DType.u8, [200]);
      const ndArray = yield* NdArray.where(firstArray, secondArray, thirdArray);
      expect(ndArray.dtype).toBe(DType.i16);
      expect(NdArray.toArray(ndArray)).toEqual([
        [1, 2, 3],
        [200, 200, 200],
      ]);
      expect((yield* NdArray.where(firstArray, secondArray, 0.5)).dtype).toBe(DType.f64);
      expect((yield* NdArray.where(firstArray, 2, secondArray)).dtype).toBe(DType.i8);
      expect(NdArray.toArray(yield* NdArray.where(firstArray, 1, 2))).toEqual([[1], [2]]);
    }),
  );

  it.effect("argsort is stable, puts NaN last and works along any axis", () =>
    Effect.gen(function* () {
      const firstArray = yield* NdArray.fromArray(DType.f64, [
        3,
        1,
        globalThis.Number.NaN,
        2,
        1,
        -0,
        0,
      ]);
      expect(NdArray.toArray(yield* NdArray.argsort(firstArray))).toEqual([5, 6, 1, 4, 3, 0, 2]);
      const secondArray = yield* NdArray.fromArray(DType.i32, [
        [3, 1],
        [1, 2],
        [2, 0],
      ]);
      expect(NdArray.toArray(yield* NdArray.argsort(secondArray, { axis: 0 }))).toEqual([
        [1, 2],
        [2, 0],
        [0, 1],
      ]);
      expect(NdArray.toArray(yield* sortAlong(secondArray, { axis: 0 }))).toEqual([
        [1, 0],
        [2, 1],
        [3, 2],
      ]);
      expect(NdArray.toArray(yield* sortAlong(secondArray))).toEqual([
        [1, 3],
        [1, 2],
        [0, 2],
      ]);
      // Long enough to merge sorted runs, with NaN in every run.
      const long = Array.makeBy(100, (index) =>
        index % 7 === 0 ? globalThis.Number.NaN : (index * 37) % 11,
      );
      const order = NdArray.toFlatArray(
        yield* NdArray.argsort(NdArray.fromTypedArray(Float64Array.from(long))),
      );
      const numbered = Array.map(
        long,
        (xValue, index) => [globalThis.Number.isNaN(xValue) ? Infinity : xValue, index] as const,
      );
      expect(order).toEqual(
        Array.map(
          Array.sort(numbered, Order.Tuple([Number.Order, Number.Order])),
          (points) => points[1],
        ),
      );
      const scalar = yield* NdArray.fromArray(DType.f64, 1);
      expect(yield* defect(NdArray.argsort(scalar))).toBeInstanceOf(Panic.InvalidArgumentError);
    }),
  );

  it.effect.prop(
    "argsort matches a stable sort",
    [Schema.Array(dim(0, 5)).check(Schema.isMaxLength(80))],
    stableArgsort,
  );

  it.effect("returns memory to its allocator", () =>
    Effect.gen(function* () {
      const tracked = Allocator.tracked(Allocator.heap);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const ndArray = yield* NdArray.zerosScoped(DType.f64, [16]);
          expect(tracked.stats().liveBytes).toBe(128);
          // A view owns nothing.
          yield* NdArray.free(NdArray.slice(ndArray, [{ step: 2 }]));
          expect(tracked.stats().liveBytes).toBe(128);
        }),
      ).pipe(Allocator.withAllocator(tracked));
      expect(tracked.stats().liveBytes).toBe(0);
    }),
  );
});
