import { describe, expect, it } from "vite-plus/test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Column from "@thomasfosterau/effect-ext/Column";
import * as DType from "@thomasfosterau/effect-ext/DType";

const some = Option.some;
const is = (column: Column.Column) => Schema.is(Column.schema(column));
const none = Option.none();

describe("Column", () => {
  it("keeps a validity bitmap only while something is null", () => {
    const full = Column.fromArray(DType.f64, Float64Array.of(1, 2), {
      validity: Uint8Array.of(0b11),
    });
    const holed = Column.fromOptions(DType.i32, [some(1), none, some(3)]);
    expect(Option.isNone(full.validity)).toBe(true);
    expect(holed.validity).toEqual(some(Uint8Array.of(0b101)));
    expect(Column.nullCount(holed)).toBe(1);
    expect(Column.toArray(holed)).toEqual([some(1), none, some(3)]);
  });

  it("rejects a bitmap too short for its array", () => {
    expect(() =>
      Column.fromArray(DType.u8, new Uint8Array(9), { validity: Uint8Array.of(0xff) }),
    ).toThrow("Column.fromArray: a validity bitmap for 9 elements needs 2 bytes");
  });

  it("reads bool columns as booleans", () => {
    const flags = Column.fromIterable(DType.bool, [true, false]);
    expect(Column.toArray(flags)).toEqual([some(true), some(false)]);
    expect(() => Column.get(flags, 2)).toThrow("Column.get: index 2 is outside 0 to 1");
  });

  it("encodes categories in code-point order, or in the order given", () => {
    const sorted = Column.categorical(["b", some("a"), none, "b"]);
    expect(sorted.categories).toEqual(["a", "b"]);
    expect(Column.toArray(sorted)).toEqual([some("b"), some("a"), none, some("b")]);
    const given = Column.categorical(["x", "y"], { categories: ["y"] });
    expect(Column.toArray(given)).toEqual([none, some("y")]);
    expect(() => Column.categorical([], { categories: ["a", "a"] })).toThrow(
      "Column.categorical: categories must be distinct",
    );
    expect(() => Column.fromCodes(["a"], Int32Array.of(0, 1))).toThrow(
      "Column.fromCodes: code 1 at 1 has no category",
    );
  });

  it("takes rows by index, -1 giving a null", () => {
    const xs = Column.fromOptions(DType.f32, [some(1), none, some(3)]);
    expect(Column.toArray(Column.take(xs, Int32Array.of(2, 1, -1, 0)))).toEqual([
      some(3),
      none,
      none,
      some(1),
    ]);
    expect(Column.toArray(Column.take(Column.categorical(["a", "b"]), Int32Array.of(1)))).toEqual([
      some("b"),
    ]);
    expect(() => Column.take(xs, Int32Array.of(3))).toThrow(
      "Column.take: index 3 is outside -1 to 2",
    );
  });

  it("concatenates, merging categories and validity", () => {
    const options = Column.fromOptions(DType.i32, [some(1), none]);
    const iterable = Column.fromIterable(DType.i32, [3]);
    expect(Column.toArray(Column.concat(options, iterable))).toEqual([some(1), none, some(3)]);
    expect(Option.isNone(Column.concat(iterable, iterable).validity)).toBe(true);
    const cats = Column.concat(Column.categorical(["b"]), Column.categorical([none, "c", "b"]));
    expect(cats.categories).toEqual(["b", "c"]);
    expect(Column.toArray(cats)).toEqual([some("b"), none, some("c"), some("b")]);
    expect(() => Column.concat(options, Column.fromIterable(DType.f64, [1]))).toThrow(
      "Column.concat: a i32 column needs another",
    );
    expect(() => Column.concat(Column.categorical([]), options)).toThrow(
      "Column.concat: a categorical column needs a categorical one",
    );
  });

  it("has a Schema for its elements", () => {
    expect(is(Column.fromIterable(DType.i32, []))(some(1.5))).toBe(false);
    expect(is(Column.fromIterable(DType.f64, []))(some(1.5))).toBe(true);
    expect(is(Column.fromIterable(DType.bool, []))(some(true))).toBe(true);
    expect(is(Column.categorical(["a"]))(some("a"))).toBe(true);
    expect(is(Column.categorical([]))(some("a"))).toBe(false);
    expect(is(Column.categorical([]))(none)).toBe(true);
  });
});
