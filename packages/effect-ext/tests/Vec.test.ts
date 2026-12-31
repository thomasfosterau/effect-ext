import { describe, expect, it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Allocator from "@thomasfosterau/effect-ext/Allocator";
import * as Layout from "@thomasfosterau/effect-ext/Layout";
import * as Vec from "@thomasfosterau/effect-ext/Vec";
import * as Panic from "@thomasfosterau/effect-ext/Panic";

const Point = Layout.struct({ x: Layout.i32, y: Layout.i32 });

/** The heap, refusing any block larger than `limit` bytes. */
const capped = (limit: number): Allocator.Allocator => ({
  name: "capped",
  allocate: (size, align) =>
    size > limit
      ? Result.fail(new Allocator.AllocationError({ size, align, reason: "over the cap" }))
      : Allocator.heap.allocate(size, align),
  reallocate: (block, size, align) =>
    size > limit
      ? Result.fail(new Allocator.AllocationError({ size, align, reason: "over the cap" }))
      : Allocator.heap.reallocate(block, size, align),
  deallocate: Allocator.heap.deallocate,
});

describe("Vec", () => {
  it.effect("push, get, length and capacity", () =>
    Effect.gen(function* () {
      const vec = yield* Vec.make(Layout.u16);
      expect(vec.capacity).toBe(0);
      yield* Effect.forEach(Array.range(0, 9), (index) => Vec.push(vec, index * 3), {
        concurrency: 1,
        discard: true,
      });
      expect(vec.length).toBe(10);
      expect(vec.capacity).toBeGreaterThanOrEqual(10);
      expect(Vec.get(vec, 3)).toEqual(Option.some(9));
      expect(Vec.get(vec, 10)).toEqual(Option.none());
      expect(() => Vec.getUnsafe(vec, -1)).toThrow(Panic.IndexOutOfBoundsError);
    }),
  );

  it.effect("fromIterable, toArray and typedArray", () =>
    Effect.gen(function* () {
      const iterable = yield* Vec.fromIterable(Layout.f64, [1.5, 2.5, 3.5]);
      expect(Vec.toArray(iterable)).toEqual([1.5, 2.5, 3.5]);
      const array: Float64Array = Vec.typedArray(iterable);
      expect(globalThis.Array.from(array)).toEqual([1.5, 2.5, 3.5]);
      array[0] = 10;
      expect(Vec.getUnsafe(iterable, 0)).toBe(10);
    }),
  );

  it.effect("set, pop, remove, swapRemove, insert", () =>
    Effect.gen(function* () {
      const iterable = yield* Vec.fromIterable(Layout.i32, [0, 1, 2, 3, 4]);
      expect(Vec.set(iterable, 1, 10)).toBe(true);
      expect(Vec.set(iterable, 5, 10)).toBe(false);
      expect(Vec.pop(iterable)).toEqual(Option.some(4));
      expect(Vec.remove(iterable, 0)).toEqual(Option.some(0));
      expect(Vec.toArray(iterable)).toEqual([10, 2, 3]);
      expect(Vec.swapRemove(iterable, 0)).toEqual(Option.some(10));
      expect(Vec.toArray(iterable)).toEqual([3, 2]);
      yield* Vec.insert(iterable, 1, 99);
      yield* Vec.insert(iterable, 3, 100);
      expect(Vec.toArray(iterable)).toEqual([3, 99, 2, 100]);
      const exit = yield* Effect.exit(Vec.insert(iterable, 10, 0));
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  it.effect("truncate, clear, reserve and shrinkToFit", () =>
    Effect.gen(function* () {
      const iterable = yield* Vec.fromIterable(Layout.u8, [1, 2, 3, 4, 5]);
      Vec.truncate(iterable, 2);
      expect(Vec.toArray(iterable)).toEqual([1, 2]);
      yield* Vec.reserve(iterable, 100);
      expect(iterable.capacity).toBeGreaterThanOrEqual(102);
      yield* Vec.shrinkToFit(iterable);
      expect(iterable.capacity).toBe(2);
      expect(Vec.toArray(iterable)).toEqual([1, 2]);
      Vec.clear(iterable);
      expect(Vec.isEmpty(iterable)).toBe(true);
    }),
  );

  it.effect("struct elements and element views", () =>
    Effect.gen(function* () {
      const iterable = yield* Vec.fromIterable(Point, [
        { x: 1, y: 2 },
        { x: 3, y: 4 },
      ]);
      expect(Vec.toArray(iterable)).toEqual([
        { x: 1, y: 2 },
        { x: 3, y: 4 },
      ]);
      const option = yield* Effect.fromOption(Vec.at(iterable, 1));
      option.y = 40;
      expect(Vec.getUnsafe(iterable, 1)).toEqual({ x: 3, y: 40 });
      expect(Vec.bytes(iterable).byteLength).toBe(16);
    }),
  );

  layer(Allocator.layerArena(64))("in an arena of 64 bytes", (arena) => {
    arena.effect("works with an arena and fails cleanly when it is exhausted", () =>
      Effect.gen(function* () {
        const vec = yield* Vec.make(Layout.u32);
        yield* Vec.extend(vec, [1, 2, 3, 4, 5, 6, 7, 8]);
        expect(vec.allocator.name).toBe("arena");
        const exit = yield* Effect.exit(Vec.reserve(vec, 1000));
        expect(Exit.isFailure(exit)).toBe(true);
        expect(Vec.toArray(vec)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      }),
    );
  });

  it.effect("makeScoped frees on scope close", () =>
    Effect.gen(function* () {
      const tracked = Allocator.tracked(Allocator.heap);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const scoped = yield* Vec.makeScoped(Layout.f32);
          yield* Vec.extend(scoped, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
          expect(tracked.stats().liveBlocks).toBe(1);
        }),
      ).pipe(Allocator.withAllocator(tracked));
      expect(tracked.stats()).toMatchObject({ liveBlocks: 0, liveBytes: 0 });
    }),
  );

  it.effect("supports pipe and iteration", () =>
    Effect.gen(function* () {
      const iterable = yield* Vec.fromIterable(Layout.i8, [-1, 0, 1]);
      expect([...iterable]).toEqual([-1, 0, 1]);
      expect(iterable.pipe(Vec.get(0))).toEqual(Option.some(-1));
      expect(iterable.toJSON()).toEqual({ _id: "Vec", layout: "i8", values: [-1, 0, 1] });
    }),
  );

  describe("synchronous append", () => {
    it.effect("pushResult grows from zero capacity", () =>
      Effect.gen(function* () {
        const vec = yield* Vec.make(Layout.u32);
        expect(vec.capacity).toBe(0);
        Array.range(0, 9).forEach((index) =>
          expect(Result.isSuccess(Vec.pushResult(vec, index * 7))).toBe(true),
        );
        expect(Vec.toArray(vec)).toEqual(Array.range(0, 9).map((index) => index * 7));
        expect(vec.capacity).toBeGreaterThanOrEqual(10);
        expect(Result.isSuccess(vec.pipe(Vec.pushResult(70)))).toBe(true);
        expect(Vec.getUnsafe(vec, 10)).toBe(70);
      }),
    );

    it.effect("pushResult reports allocation failure and leaves the vector unchanged", () =>
      Effect.gen(function* () {
        const vec = yield* Vec.make(Layout.u32).pipe(Allocator.withAllocator(capped(16)));
        Array.range(1, 4).forEach((index) =>
          expect(Result.isSuccess(Vec.pushResult(vec, index))).toBe(true),
        );
        expect(vec.capacity).toBe(4);
        const result = Vec.pushResult(vec, 5);
        expect(Result.isFailure(result) && result.failure._tag).toBe("AllocationError");
        expect(Vec.toArray(vec)).toEqual([1, 2, 3, 4]);
        expect(vec.capacity).toBe(4);
      }),
    );

    it.effect("reserveResult reserves synchronously, and fails cleanly", () =>
      Effect.gen(function* () {
        const vec = yield* Vec.make(Point).pipe(Allocator.withAllocator(capped(80)));
        expect(Result.isSuccess(Vec.reserveResult(vec, 0))).toBe(true);
        expect(vec.capacity).toBe(0);
        expect(Result.isSuccess(vec.pipe(Vec.reserveResult(10)))).toBe(true);
        expect(vec.capacity).toBe(10);
        expect(Result.isFailure(Vec.reserveResult(vec, 11))).toBe(true);
        expect(vec.capacity).toBe(10);
        expect(vec.length).toBe(0);
      }),
    );

    it.effect("pushUnsafe fills reserved capacity and throws when full", () =>
      Effect.gen(function* () {
        const empty = yield* Vec.make(Point);
        expect(() => Vec.pushUnsafe(empty, { x: 0, y: 0 })).toThrow(Panic.CapacityError);
        const vec = yield* Vec.make(Point, { capacity: 2 });
        Vec.pushUnsafe(vec, { x: 1, y: 2 });
        vec.pipe(Vec.pushUnsafe({ x: 3, y: 4 }));
        expect(() => Vec.pushUnsafe(vec, { x: 5, y: 6 })).toThrow(Panic.CapacityError);
        expect(Vec.toArray(vec)).toEqual([
          { x: 1, y: 2 },
          { x: 3, y: 4 },
        ]);
      }),
    );

    it.effect("growth keeps the elements written through reserve", () =>
      Effect.gen(function* () {
        const vec = yield* Vec.make(Layout.f64);
        yield* Effect.fromResult(Vec.reserveResult(vec, 3));
        [0.5, 1.5, 2.5].forEach((xValue) => Vec.pushUnsafe(vec, xValue));
        yield* Effect.fromResult(Vec.reserveResult(vec, 100));
        expect(vec.capacity).toBeGreaterThanOrEqual(103);
        Vec.pushUnsafe(vec, 3.5);
        expect(Vec.toArray(vec)).toEqual([0.5, 1.5, 2.5, 3.5]);
      }),
    );
  });

  describe("spare capacity", () => {
    it.effect("is empty with no capacity and when full", () =>
      Effect.gen(function* () {
        const vec = yield* Vec.make(Layout.u16);
        expect(Vec.spareCapacity(vec)).toEqual(new Uint16Array(0));
        expect(Vec.spareBytes(vec).byteLength).toBe(0);
        yield* Vec.extend(vec, [1, 2, 3, 4]);
        yield* Vec.shrinkToFit(vec);
        expect(Vec.spareCapacity(vec).length).toBe(0);
        expect(Vec.spareBytes(vec).byteLength).toBe(0);
      }),
    );

    it.effect("views the slots past the length, which setLenUnsafe then adopts", () =>
      Effect.gen(function* () {
        const iterable = yield* Vec.fromIterable(Layout.i16, [-1]);
        yield* Effect.fromResult(Vec.reserveResult(iterable, 4));
        const spare = Vec.spareCapacity(iterable);
        expect(spare.length).toBe(iterable.capacity - 1);
        spare.set([-2, -3, -4, -5]);
        expect(Vec.toArray(iterable)).toEqual([-1]);
        Vec.setLenUnsafe(iterable, 5);
        expect(Vec.toArray(iterable)).toEqual([-1, -2, -3, -4, -5]);
        expect(Vec.typedArray(iterable)).toEqual(Int16Array.of(-1, -2, -3, -4, -5));
      }),
    );

    it.effect("spareBytes fills a vector of structs at the layout stride", () =>
      Effect.gen(function* () {
        const iterable = yield* Vec.fromIterable(Point, [{ x: 1, y: 1 }]);
        yield* Effect.fromResult(Vec.reserveResult(iterable, 2));
        const bytes = Vec.spareBytes(iterable);
        expect(bytes.byteLength).toBe((iterable.capacity - 1) * Point.size);
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        Point.write(view, 0, { x: 2, y: -2 });
        Point.write(view, Point.size, { x: 3, y: -3 });
        iterable.pipe(Vec.setLenUnsafe(3));
        expect(Vec.toArray(iterable)).toEqual([
          { x: 1, y: 1 },
          { x: 2, y: -2 },
          { x: 3, y: -3 },
        ]);
      }),
    );

    it.effect("setLenUnsafe beyond the capacity, negative or fractional is a defect", () =>
      Effect.gen(function* () {
        const vec = yield* Vec.make(Layout.u8, { capacity: 4 });
        expect(() => Vec.setLenUnsafe(vec, 5)).toThrow(Panic.CapacityError);
        expect(() => Vec.setLenUnsafe(vec, -1)).toThrow(Panic.CapacityError);
        expect(() => Vec.setLenUnsafe(vec, 1.5)).toThrow(Panic.CapacityError);
        expect(() => Vec.setLenUnsafe(vec, Number.NaN)).toThrow(Panic.CapacityError);
        const exit = yield* Effect.exit(Effect.sync(() => Vec.setLenUnsafe(vec, 5)));
        expect(Exit.hasDies(exit)).toBe(true);
        Vec.setLenUnsafe(vec, 4);
        expect(vec.length).toBe(4);
        Vec.setLenUnsafe(vec, 0);
        expect(Vec.isEmpty(vec)).toBe(true);
        const empty = yield* Vec.make(Layout.u8);
        Vec.setLenUnsafe(empty, 0);
        expect(() => Vec.setLenUnsafe(empty, 1)).toThrow(Panic.CapacityError);
      }),
    );

    it.effect("free resets the capacity the synchronous API sees", () =>
      Effect.gen(function* () {
        const iterable = yield* Vec.fromIterable(Layout.u8, [1, 2, 3]);
        yield* Vec.free(iterable);
        expect(iterable.capacity).toBe(0);
        expect(() => Vec.pushUnsafe(iterable, 1)).toThrow(Panic.CapacityError);
        expect(() => Vec.setLenUnsafe(iterable, 1)).toThrow(Panic.CapacityError);
        expect(Result.isSuccess(Vec.pushResult(iterable, 9))).toBe(true);
        expect(Vec.toArray(iterable)).toEqual([9]);
      }),
    );
  });
});
