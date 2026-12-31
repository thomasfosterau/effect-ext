import { describe, expect, it } from "@effect/vitest";
import * as Layout from "@thomasfosterau/effect-ext/Layout";
import * as Panic from "@thomasfosterau/effect-ext/Panic";

const sizes = (layout: Layout.Any) => [layout.size, layout.align, Layout.extent(layout)];

describe("Layout", () => {
  it("alignUp is exact past 2^31 bytes", () => {
    expect(Layout.alignUp(2 ** 31, 8)).toBe(2 ** 31);
    expect(Layout.alignUp(2 ** 31 + 1, 8)).toBe(2 ** 31 + 8);
    expect(Layout.alignUp(2 ** 32 + 1, 8)).toBe(2 ** 32 + 8);
    expect(Layout.alignUp(2 ** 52 + 3, 4)).toBe(2 ** 52 + 4);
  });

  it("primitives have matching size and alignment", () => {
    expect(
      [Layout.u8, Layout.i16, Layout.u32, Layout.f64, Layout.i64].map(
        (primitive) => primitive.size,
      ),
    ).toEqual([1, 2, 4, 8, 8]);
    expect(Layout.bool.size).toBe(1);
  });

  it("primitives round-trip little-endian", () => {
    const view = new DataView(new ArrayBuffer(8));
    Layout.u32.write(view, 0, 0x01020304);
    expect(new Uint8Array(view.buffer).slice(0, 4)).toEqual(new Uint8Array([4, 3, 2, 1]));
    Layout.i64.write(view, 0, -5n);
    expect(Layout.i64.read(view, 0)).toBe(-5n);
    Layout.bool.write(view, 7, true);
    expect(Layout.bool.read(view, 7)).toBe(true);
  });

  it("struct computes C-like offsets, alignment and padding", () => {
    const struct = Layout.struct({ a: Layout.u8, b: Layout.u32, c: Layout.u16 });
    expect(struct.offsets).toEqual({ a: 0, b: 4, c: 8 });
    expect(struct.align).toBe(4);
    expect(struct.size).toBe(12);
  });

  it("packed struct has no padding", () => {
    const struct = Layout.struct({ a: Layout.u8, b: Layout.u32, c: Layout.u16 }, { packed: true });
    expect(struct.offsets).toEqual({ a: 0, b: 1, c: 5 });
    expect(struct.align).toBe(1);
    expect(struct.size).toBe(7);
  });

  it("nested structs and fixed arrays round-trip", () => {
    const Vec2 = Layout.struct({ x: Layout.f32, y: Layout.f32 });
    const struct = Layout.struct({
      position: Vec2,
      tags: Layout.array(Layout.u8, 3),
      id: Layout.u64,
    });
    expect(struct.offsets).toEqual({ position: 0, tags: 8, id: 16 });
    expect(struct.size).toBe(24);
    const view = new DataView(new ArrayBuffer(struct.size));
    const value = { position: { x: 1.5, y: -2 }, tags: [1, 2, 3], id: 42n };
    struct.write(view, 0, value);
    expect(struct.read(view, 0)).toEqual(value);
  });

  it("zero-length fixed arrays read as empty", () => {
    const fixedArray = Layout.array(Layout.u32, 0);
    expect(fixedArray.size).toBe(0);
    expect(fixedArray.read(new DataView(new ArrayBuffer(0)), 0)).toEqual([]);
  });

  it("fixed array rejects wrong lengths", () => {
    const fixedArray = Layout.array(Layout.u8, 2);
    expect(() => fixedArray.write(new DataView(new ArrayBuffer(2)), 0, [1])).toThrow(
      Panic.InvalidArgumentError,
    );
  });

  it("guards", () => {
    expect(Layout.isPrimitive(Layout.f32)).toBe(true);
    expect(Layout.isStruct(Layout.f32)).toBe(false);
    expect(Layout.isStruct(Layout.struct({}))).toBe(true);
    expect(Layout.isLayout({})).toBe(false);
  });

  describe("WGSL", () => {
    const vec2f = Layout.vector(Layout.f32, 2);
    const vec3f = Layout.vector(Layout.f32, 3);

    // The structure member layout example in the WGSL specification.
    const firstStruct = Layout.struct({ u: Layout.f32, v: Layout.f32, w: vec2f, x: Layout.f32 });
    const secondStruct = Layout.struct({
      a: vec2f,
      b: vec3f,
      c: Layout.f32,
      d: Layout.f32,
      e: firstStruct,
      f: vec3f,
      g: Layout.array(firstStruct, 3),
      h: Layout.i32,
    });

    it("lays structs out as the specification's example", () => {
      expect([firstStruct.offsets, firstStruct.align, firstStruct.size]).toEqual([
        { u: 0, v: 4, w: 8, x: 16 },
        8,
        24,
      ]);
      expect([secondStruct.offsets, secondStruct.align, secondStruct.size]).toEqual([
        { a: 0, b: 16, c: 28, d: 32, e: 40, f: 64, g: 80, h: 152 },
        16,
        160,
      ]);
      expect(Layout.wgslIssues(secondStruct, "storage")).toEqual([]);
    });

    it("pads vectors and matrix columns as WGSL does", () => {
      expect(sizes(vec2f)).toEqual([8, 8, 8]);
      expect(sizes(vec3f)).toEqual([16, 16, 12]);
      expect(sizes(Layout.vector(Layout.u32, 4))).toEqual([16, 16, 16]);
      expect(sizes(Layout.matrix(Layout.f32, 4, 4))).toEqual([64, 16, 64]);
      expect(sizes(Layout.matrix(Layout.f32, 3, 3))).toEqual([48, 16, 48]);
      expect(sizes(Layout.matrix(Layout.f32, 3, 2))).toEqual([24, 8, 24]);
      expect(Layout.array(vec3f, 2).size).toBe(32);
    });

    it("round-trips vectors and matrices, leaving the padding alone", () => {
      const view = new DataView(new ArrayBuffer(secondStruct.size));
      const value = {
        a: [1, 2],
        b: [3, 4, 5],
        c: 6,
        d: 7,
        e: { u: 8, v: 9, w: [10, 11], x: 12 },
        f: [13, 14, 15],
        g: [firstStruct, firstStruct, firstStruct].map((_, index) => ({
          u: index,
          v: index,
          w: [index, index],
          x: index,
        })),
        h: -1,
      };
      secondStruct.write(view, 0, value);
      expect(secondStruct.read(view, 0)).toEqual(value);
      const matrix = Layout.matrix(Layout.i32, 2, 3);
      const mv = new DataView(new ArrayBuffer(matrix.size));
      matrix.write(mv, 0, [1, 2, 3, 4, 5, 6]);
      expect([mv.getInt32(12, true), mv.getInt32(16, true)]).toEqual([0, 4]);
      expect(matrix.read(mv, 0)).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it("rejects vectors and matrices of the wrong length", () => {
      const view = new DataView(new ArrayBuffer(64));
      expect(() => vec3f.write(view, 0, [1, 2])).toThrow(Panic.InvalidArgumentError);
      expect(() => Layout.matrix(Layout.f32, 2, 2).write(view, 0, [1])).toThrow(
        Panic.InvalidArgumentError,
      );
    });

    it("reports what a uniform buffer does not allow", () => {
      const Inner = Layout.struct({ x: Layout.f32 });
      const Uniform = Layout.struct({
        a: Layout.f32,
        inner: Inner,
        b: Layout.f32,
        weights: Layout.array(Layout.f32, 2),
        rows: Layout.array(Layout.vector(Layout.f32, 4), 2),
      });
      expect(Layout.wgslIssues(Uniform, "storage")).toEqual([]);
      const Padded = Layout.struct({
        light: Layout.struct({ color: Layout.vector(Layout.f32, 4) }),
        after: Layout.f32,
      });
      expect(Layout.wgslIssues(Padded, "uniform")).toEqual([]);
      expect(Layout.wgslIssues(Uniform, "uniform")).toEqual([
        "$.inner: offset 4 must be a multiple of 16 in a uniform buffer",
        "$.b: must start at least 16 bytes after the struct inner in a uniform buffer",
        "$.weights: array stride 4 must be a multiple of 16 in a uniform buffer; use a vector or struct of 16 bytes",
        "$.weights: offset 12 must be a multiple of 16 in a uniform buffer",
      ]);
    });

    it("reports types WGSL has no name for", () => {
      const struct = Layout.struct({ flag: Layout.bool, wide: Layout.f64 });
      expect(Layout.wgslIssues(struct, "storage")).toEqual([
        "$.flag: bool has no WGSL type; use f32, i32 or u32",
        "$.wide: f64 has no WGSL type; use f32, i32 or u32",
      ]);
      expect(
        Layout.wgslIssues(Layout.struct({ a: Layout.u32 }, { packed: true }), "storage"),
      ).toEqual(["$: a packed struct has no WGSL layout"]);
      expect(Layout.wgslIssues(Layout.array(Layout.u8, 4), "storage")).toEqual([
        "$[]: u8 has no WGSL type; use f32, i32 or u32",
      ]);
    });
  });
});
