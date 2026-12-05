import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { NodeInspectSymbol } from "effect/Inspectable";
import * as Num from "effect/Number";
import * as Order from "effect/Order";
import * as R from "effect/Record";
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
    const a = yield* counting(shape);
    const t = NdArray.transpose(a);
    expect(NdArray.equals(NdArray.transpose(t), a)).toBe(true);
    Arr.forEach(indices(shape), (idx) =>
      expect(NdArray.get(t, Arr.reverse(idx))).toBe(NdArray.get(a, idx)),
    );
  });

const reshapeRoundTrip = ([shape, viaTranspose]: readonly [ReadonlyArray<number>, boolean]) =>
  Effect.gen(function* () {
    const base = yield* counting(shape);
    const a = viaTranspose ? NdArray.transpose(base) : base;
    const flat = yield* NdArray.ravel(a);
    expect(NdArray.toFlatArray(flat)).toEqual(NdArray.toFlatArray(a));
    const back = yield* NdArray.reshape(flat, a.shape);
    expect(NdArray.equals(back, a)).toBe(true);
  });

const broadcastTile = ([shape, extra]: readonly [ReadonlyArray<number>, ReadonlyArray<number>]) =>
  Effect.gen(function* () {
    const ones = Arr.map(shape, (n, i) => (i % 2 === 0 ? 1 : n));
    const a = yield* counting(ones);
    const target = [...extra, ...shape];
    const b = NdArray.broadcastTo(a, target);
    expect(b.shape).toEqual(target);
    Arr.forEach(indices(target), (idx) => {
      const source = Arr.map(idx.slice(extra.length), (i, k) => (ones[k] === 1 ? 0 : i));
      expect(NdArray.get(b, idx)).toBe(NdArray.get(a, source));
    });
  });

const stableArgsort = ([xs]: readonly [ReadonlyArray<number>]) =>
  Effect.gen(function* () {
    const order = yield* NdArray.argsort(NdArray.fromTypedArray(Int32Array.from(xs)));
    const expected = Arr.sort(
      Arr.map(xs, (x, i) => [x, i] as const),
      Order.Tuple([Num.Order, Num.Order]),
    );
    expect(NdArray.toFlatArray(order)).toEqual(Arr.map(expected, (p) => p[1]));
  });

describe("DType", () => {
  it("promotion is symmetric and idempotent", () => {
    const all = R.values(DType.all);
    Arr.forEach(all, (a) => {
      expect(DType.promote(a, a)).toBe(a);
      Arr.forEach(all, (b) => expect(DType.promote(a, b)).toBe(DType.promote(b, a)));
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
    expect(Arr.every([DType.f32, DType.i32, DType.u32], (d) => d.wgsl)).toBe(true);
    expect(DType.f64.wgsl).toBe(false);
    expect(DType.isIntegral(DType.bool)).toBe(true);
    expect(DType.isIntegral(DType.f64)).toBe(false);
  });
});

describe("NdArray", () => {
  it.effect("builds from nested arrays and reads back", () =>
    Effect.gen(function* () {
      const m = yield* NdArray.fromArray(DType.i16, [
        [1, 2, 3],
        [4, 5, 6],
      ]);
      expect(m.shape).toEqual([2, 3]);
      expect(m.strides).toEqual([3, 1]);
      expect(NdArray.get(m, [1, 2])).toBe(6);
      expect(NdArray.get(m, [-1, -3])).toBe(4);
      NdArray.set(m, [0, 0], 9);
      expect(NdArray.toArray(m)).toEqual([
        [9, 2, 3],
        [4, 5, 6],
      ]);
      expect(String(m)).toContain("NdArray");
      expect(m.toJSON().dtype).toBe("i16");
      expect(m[NodeInspectSymbol]()).toEqual(m.toJSON());
      expect(m.pipe(NdArray.transpose).shape).toEqual([3, 2]);
      const scalar = yield* NdArray.fromArray(DType.f64, 3);
      expect(scalar.shape).toEqual([]);
      expect(NdArray.toArray(scalar)).toBe(3);
      expect(NdArray.isNdArray(m)).toBe(true);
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
      const m = yield* counting([2, 2]);
      expect(() => NdArray.get(m, [2, 0])).toThrow(Panic.IndexOutOfBoundsError);
      expect(() => NdArray.get(m, [0.5, 0])).toThrow(Panic.IndexOutOfBoundsError);
      expect(() => NdArray.get(m, [0])).toThrow(Panic.InvalidArgumentError);
      expect(yield* defect(NdArray.zeros(DType.f64, [-1]))).toBeInstanceOf(
        Panic.InvalidArgumentError,
      );
      expect(yield* defect(NdArray.reshape(m, [3]))).toBeInstanceOf(Panic.InvalidArgumentError);
      expect(yield* defect(NdArray.reshape(m, [-1, -1]))).toBeInstanceOf(
        Panic.InvalidArgumentError,
      );
      expect(() => NdArray.transpose(m, [0, 0])).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.transpose(m, [0])).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.broadcastTo(m, [3, 2])).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.broadcastTo(m, [2])).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.slice(m, [{ step: 0 }])).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.slice(m, [0, 0, 0])).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.fromTypedArray(new Float64Array(3), { shape: [2, 2] })).toThrow(
        Panic.InvalidArgumentError,
      );
    }),
  );

  it.effect("slices like Python", () =>
    Effect.gen(function* () {
      const xs = Arr.range(0, 9);
      const a = yield* counting([10]);
      const cases: Array<readonly [NdArray.Selector, ReadonlyArray<number>]> = [
        [{ start: 2, stop: 7 }, xs.slice(2, 7)],
        [{ start: -3 }, xs.slice(-3)],
        [{ step: 3 }, [0, 3, 6, 9]],
        [{ step: -1 }, Arr.reverse(xs)],
        [{ start: 8, stop: 2, step: -2 }, [8, 6, 4]],
        [{ start: -100, stop: 100 }, xs],
        [{ start: 100, step: -3 }, [9, 6, 3, 0]],
        [{ start: 5, stop: 5 }, []],
        [{ start: 2, stop: 7, step: -1 }, []],
      ];
      Arr.forEach(cases, ([sel, expected]) =>
        expect(NdArray.toFlatArray(NdArray.slice(a, [sel]))).toEqual(expected),
      );
      const m = yield* counting([3, 4]);
      expect(NdArray.toArray(NdArray.slice(m, [1]))).toEqual([4, 5, 6, 7]);
      expect(NdArray.toArray(NdArray.slice(m, [{}, -1]))).toEqual([3, 7, 11]);
      expect(NdArray.toArray(NdArray.slice(m, [{ step: 2 }, { start: 1, step: 2 }]))).toEqual([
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
      const m = yield* counting([4, 6]);
      expect((yield* NdArray.reshape(m, [2, 2, 6])).data).toBe(m.data);
      // Every other row: not contiguous, but each kept row still is.
      const rows = NdArray.slice(m, [{ step: 2 }]);
      const split = yield* NdArray.reshape(rows, [2, 2, 3]);
      expect(split.data).toBe(m.data);
      expect(NdArray.toFlatArray(split)).toEqual(NdArray.toFlatArray(rows));
      const padded = yield* NdArray.reshape(rows, [2, 6, 1]);
      expect(padded.data).toBe(m.data);
      expect(NdArray.toFlatArray(padded)).toEqual(NdArray.toFlatArray(rows));
      expect((yield* NdArray.reshape(NdArray.transpose(m), [24])).data).not.toBe(m.data);
      expect((yield* NdArray.reshape(m, [-1])).shape).toEqual([24]);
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
      const v = yield* counting([3]);
      expect(NdArray.expandDims(v, 0).shape).toEqual([1, 3]);
      expect(NdArray.expandDims(v, -1).shape).toEqual([3, 1]);
      const a = yield* NdArray.zeros(DType.f64, [1, 3, 1]);
      expect(NdArray.squeeze(a).shape).toEqual([3]);
      expect(NdArray.squeeze(a, -1).shape).toEqual([1, 3]);
      expect(() => NdArray.squeeze(a, 1)).toThrow(Panic.InvalidArgumentError);
      expect(() => NdArray.expandDims(v, 3)).toThrow(Panic.InvalidArgumentError);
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
      const a = yield* NdArray.fromArray(DType.f64, [1.9, -1.9, 256, 0, Number.NaN]);
      expect(NdArray.toArray(yield* NdArray.astype(a, DType.u8))).toEqual([1, 255, 0, 0, 0]);
      expect(NdArray.toArray(yield* NdArray.astype(a, DType.bool))).toEqual([
        true,
        true,
        true,
        false,
        true,
      ]);
      expect(NdArray.toArray(yield* NdArray.astype(a, DType.i8))).toEqual([1, -1, 0, 0, 0]);
      const copy = yield* NdArray.copy(a);
      expect(copy.data).not.toBe(a.data);
      expect(NdArray.toFlatArray(copy)).toEqual(NdArray.toFlatArray(a));
    }),
  );

  it.effect("wraps typed arrays without copying and exports them", () =>
    Effect.gen(function* () {
      const data = new Float32Array([1, 2, 3, 4]);
      const m = NdArray.fromTypedArray(data, { shape: [2, 2] });
      expect(NdArray.toTypedArray(m).buffer).toBe(data.buffer);
      const t = NdArray.toTypedArray(NdArray.transpose(m));
      expect(Arr.fromIterable(t)).toEqual([1, 3, 2, 4]);
      expect(t.buffer).not.toBe(data.buffer);
      const flags = NdArray.fromTypedArray(new Uint8Array([0, 2]), { dtype: DType.bool });
      expect(NdArray.toArray(flags)).toEqual([false, true]);
      expect(yield* NdArray.ascontiguous(m)).toBe(m);
      expect(NdArray.isContiguous(yield* NdArray.ascontiguous(NdArray.transpose(m)))).toBe(true);
      expect(NdArray.equals(m, NdArray.transpose(m))).toBe(false);
      expect(NdArray.equals(m, NdArray.slice(m, [0]))).toBe(false);
    }),
  );

  it.effect("takes along an axis or the flattened array", () =>
    Effect.gen(function* () {
      const m = yield* counting([3, 2]);
      expect(NdArray.toArray(yield* NdArray.take(m, [2, 0, 2], { axis: 0 }))).toEqual([
        [4, 5],
        [0, 1],
        [4, 5],
      ]);
      expect(NdArray.toArray(yield* NdArray.take(m, [1], { axis: -1 }))).toEqual([[1], [3], [5]]);
      expect(NdArray.toArray(yield* NdArray.take(m, [5, -6]))).toEqual([5, 0]);
      expect(yield* defect(NdArray.take(m, [6]))).toBeInstanceOf(Panic.IndexOutOfBoundsError);
    }),
  );

  it.effect("where broadcasts and promotes", () =>
    Effect.gen(function* () {
      const c = yield* NdArray.fromArray(DType.bool, [[true], [false]]);
      const x = yield* NdArray.fromArray(DType.i8, [1, 2, 3]);
      const y = yield* NdArray.fromArray(DType.u8, [200]);
      const w = yield* NdArray.where(c, x, y);
      expect(w.dtype).toBe(DType.i16);
      expect(NdArray.toArray(w)).toEqual([
        [1, 2, 3],
        [200, 200, 200],
      ]);
      expect((yield* NdArray.where(c, x, 0.5)).dtype).toBe(DType.f64);
      expect((yield* NdArray.where(c, 2, x)).dtype).toBe(DType.i8);
      expect(NdArray.toArray(yield* NdArray.where(c, 1, 2))).toEqual([[1], [2]]);
    }),
  );

  it.effect("argsort is stable, puts NaN last and works along any axis", () =>
    Effect.gen(function* () {
      const a = yield* NdArray.fromArray(DType.f64, [3, 1, Number.NaN, 2, 1, -0, 0]);
      expect(NdArray.toArray(yield* NdArray.argsort(a))).toEqual([5, 6, 1, 4, 3, 0, 2]);
      const m = yield* NdArray.fromArray(DType.i32, [
        [3, 1],
        [1, 2],
        [2, 0],
      ]);
      expect(NdArray.toArray(yield* NdArray.argsort(m, { axis: 0 }))).toEqual([
        [1, 2],
        [2, 0],
        [0, 1],
      ]);
      expect(NdArray.toArray(yield* sortAlong(m, { axis: 0 }))).toEqual([
        [1, 0],
        [2, 1],
        [3, 2],
      ]);
      expect(NdArray.toArray(yield* sortAlong(m))).toEqual([
        [1, 3],
        [1, 2],
        [0, 2],
      ]);
      // Long enough to merge sorted runs, with NaN in every run.
      const long = Arr.makeBy(100, (i) => (i % 7 === 0 ? Number.NaN : (i * 37) % 11));
      const order = NdArray.toFlatArray(
        yield* NdArray.argsort(NdArray.fromTypedArray(Float64Array.from(long))),
      );
      const numbered = Arr.map(long, (x, i) => [Number.isNaN(x) ? Infinity : x, i] as const);
      expect(order).toEqual(
        Arr.map(Arr.sort(numbered, Order.Tuple([Num.Order, Num.Order])), (p) => p[1]),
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
          const a = yield* NdArray.zerosScoped(DType.f64, [16]);
          expect(tracked.stats().liveBytes).toBe(128);
          // A view owns nothing.
          yield* NdArray.free(NdArray.slice(a, [{ step: 2 }]));
          expect(tracked.stats().liveBytes).toBe(128);
        }),
      ).pipe(Allocator.withAllocator(tracked));
      expect(tracked.stats().liveBytes).toBe(0);
    }),
  );
});
