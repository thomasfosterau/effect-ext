import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Allocator from "@thomasfosterau/effect-ext/Allocator";
import * as BufferStruct from "@thomasfosterau/effect-ext/BufferStruct";
import * as Layout from "@thomasfosterau/effect-ext/Layout";
import * as Panic from "@thomasfosterau/effect-ext/Panic";

const Vec2 = Layout.struct({ x: Layout.f64, y: Layout.f64 });
const Body = Layout.struct({ position: Vec2, mass: Layout.f32, alive: Layout.bool });

describe("BufferStruct", () => {
  it.effect("make initialises fields and exposes them as properties", () =>
    Effect.gen(function* () {
      const bufferStruct = yield* BufferStruct.make(Vec2, { x: 1, y: 2 });
      expect(bufferStruct.x).toBe(1);
      bufferStruct.x += 10;
      expect(BufferStruct.toObject(bufferStruct)).toEqual({ x: 11, y: 2 });
      // Fields are accessors on the prototype, not own properties.
      expect(Object.hasOwn(bufferStruct, "x")).toBe(false);
      expect(BufferStruct.isBufferStruct(bufferStruct)).toBe(true);
    }),
  );

  it.effect("make without init is zeroed", () =>
    Effect.gen(function* () {
      const bufferStruct = yield* BufferStruct.make(Body);
      expect(BufferStruct.toObject(bufferStruct)).toEqual({
        position: { x: 0, y: 0 },
        mass: 0,
        alive: false,
      });
    }),
  );

  it.effect("nested structs are live views", () =>
    Effect.gen(function* () {
      const bufferStruct = yield* BufferStruct.make(Body, {
        position: { x: 1, y: 2 },
        mass: 3,
        alive: true,
      });
      bufferStruct.position.y = 5;
      expect(bufferStruct.position.y).toBe(5);
      BufferStruct.set(bufferStruct, "position", { x: 7, y: 8 });
      expect(BufferStruct.get(bufferStruct, "position")).toEqual({ x: 7, y: 8 });
    }),
  );

  it("view reads and writes existing memory", () => {
    const buffer = new ArrayBuffer(32);
    const bufferStruct = BufferStruct.view(Vec2, buffer, 16);
    bufferStruct.y = 3.25;
    expect(new Float64Array(buffer)[3]).toBe(3.25);
    expect(() => BufferStruct.view(Vec2, buffer, 24)).toThrow(Panic.InvalidArgumentError);
  });

  it.effect("pipe, get, set and assign", () =>
    Effect.gen(function* () {
      const bufferStruct = yield* BufferStruct.make(Vec2, { x: 1, y: 2 });
      const xValue = bufferStruct.pipe(BufferStruct.set("x", 4), BufferStruct.get("x"));
      expect(xValue).toBe(4);
      BufferStruct.assign(bufferStruct, { x: 9, y: 9 });
      expect(BufferStruct.toObject(bufferStruct)).toEqual({ x: 9, y: 9 });
    }),
  );

  it.effect("clone copies memory", () =>
    Effect.gen(function* () {
      const firstBufferStruct = yield* BufferStruct.make(Vec2, { x: 1, y: 2 });
      const secondBufferStruct = yield* BufferStruct.clone(firstBufferStruct);
      secondBufferStruct.x = 100;
      expect(firstBufferStruct.x).toBe(1);
    }),
  );

  it.effect("makeScoped frees on scope close", () =>
    Effect.gen(function* () {
      const tracked = Allocator.tracked(Allocator.heap);
      yield* Effect.scoped(BufferStruct.makeScoped(Vec2, { x: 1, y: 2 })).pipe(
        Allocator.withAllocator(tracked),
      );
      expect(tracked.stats().liveBlocks).toBe(0);
    }),
  );

  it("rejects reserved field names", () => {
    const Bad = Layout.struct({ pipe: Layout.u8 });
    expect(() => BufferStruct.view(Bad, new ArrayBuffer(1))).toThrow(Panic.InvalidArgumentError);
  });

  it("is inspectable", () => {
    const bufferStruct = BufferStruct.view(Vec2, new ArrayBuffer(16));
    expect(bufferStruct.toJSON()).toEqual({ _id: "BufferStruct", x: 0, y: 0 });
  });
});
