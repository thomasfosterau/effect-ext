/**
 * Binary layouts describe how a value is laid out in memory: its size, its
 * alignment, and how to read and write it through a `DataView`.
 *
 * Layouts are the building blocks for every ArrayBuffer-backed data structure
 * in this package (`BufferStruct`, `Vec`, `StructOfArrays`). All multi-byte
 * values are stored little-endian, regardless of the host platform.
 *
 * @since 0.1.0
 */
import * as Panic from "./Panic.ts";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { pipeArguments, type Pipeable } from "effect/Pipeable";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Kernel from "./internal/record.ts";

/**
 * @since 0.1.0
 * @category type ids
 */
export const TypeId = "~effect-ext/Layout" as const;

/**
 * @since 0.1.0
 * @category type ids
 */
export type TypeId = typeof TypeId;

/**
 * A description of how values of type `A` are stored in memory.
 *
 * Invariants:
 * - `align` is a power of two.
 * - `size` is a multiple of `align`, so consecutive values can be stored at a
 *   stride of `size` bytes.
 *
 * @since 0.1.0
 * @category models
 */
export interface Layout<A> extends Pipeable {
  readonly [TypeId]: TypeId;
  readonly _tag: string;
  /** The size of a value in bytes. */
  readonly size: number;
  /** The required alignment of a value in bytes. */
  readonly align: number;
  /** Reads a value at `byteOffset` (relative to the start of `view`). */
  read(view: DataView, byteOffset: number): A;
  /** Writes `value` at `byteOffset` (relative to the start of `view`). */
  write(view: DataView, byteOffset: number, value: A): void;
}

/**
 * Any layout.
 *
 * @since 0.1.0
 * @category models
 */
export type Any = Layout<any>;

/**
 * Extracts the value type of a layout.
 *
 * @since 0.1.0
 * @category type-level
 */
export type Type<L> = L extends Layout<infer A> ? A : never;

/**
 * The typed array constructors that primitive layouts map onto.
 *
 * @since 0.1.0
 * @category models
 */
export interface TypedArrayConstructor<T> {
  new (buffer: ArrayBufferLike, byteOffset: number, length: number): T;
  readonly BYTES_PER_ELEMENT: number;
}

/**
 * A layout for a single number, bigint or boolean that maps directly onto a
 * typed array, which allows contiguous runs of it to be viewed as one.
 *
 * @since 0.1.0
 * @category models
 */
export interface Primitive<A, Tag extends string, T> extends Layout<A> {
  readonly _tag: Tag;
  readonly TypedArray: TypedArrayConstructor<T>;
}

/**
 * @since 0.1.0
 * @category models
 */
export type AnyPrimitive = Primitive<any, string, any>;

/**
 * Extracts the typed array type a primitive layout maps onto.
 *
 * @since 0.1.0
 * @category type-level
 */
export type TypedArrayOf<L> = L extends Primitive<any, string, infer T> ? T : never;

const Proto: Pipeable = {
  pipe() {
    return pipeArguments(this, arguments);
  },
};

const primitive = <A, Tag extends string, T>(
  tag: Tag,
  TypedArray: TypedArrayConstructor<T>,
  read: (view: DataView, byteOffset: number) => A,
  write: (view: DataView, byteOffset: number, value: A) => void,
): Primitive<A, Tag, T> => {
  const self = Object.create(Proto);
  self[TypeId] = TypeId;
  self._tag = tag;
  self.size = TypedArray.BYTES_PER_ELEMENT;
  self.align = TypedArray.BYTES_PER_ELEMENT;
  self.TypedArray = TypedArray;
  self.read = read;
  self.write = write;
  return self;
};

/**
 * @since 0.1.0
 * @category primitives
 */
export const u8: Primitive<number, "u8", Uint8Array> = primitive(
  "u8",
  Uint8Array,
  (view, offset) => view.getUint8(offset),
  (view, offset, value) => view.setUint8(offset, value),
);

/**
 * @since 0.1.0
 * @category primitives
 */
export const i8: Primitive<number, "i8", Int8Array> = primitive(
  "i8",
  Int8Array,
  (view, offset) => view.getInt8(offset),
  (view, offset, value) => view.setInt8(offset, value),
);

/**
 * @since 0.1.0
 * @category primitives
 */
export const u16: Primitive<number, "u16", Uint16Array> = primitive(
  "u16",
  Uint16Array,
  (view, offset) => view.getUint16(offset, true),
  (view, offset, value) => view.setUint16(offset, value, true),
);

/**
 * @since 0.1.0
 * @category primitives
 */
export const i16: Primitive<number, "i16", Int16Array> = primitive(
  "i16",
  Int16Array,
  (view, offset) => view.getInt16(offset, true),
  (view, offset, value) => view.setInt16(offset, value, true),
);

/**
 * @since 0.1.0
 * @category primitives
 */
export const u32: Primitive<number, "u32", Uint32Array> = primitive(
  "u32",
  Uint32Array,
  (view, offset) => view.getUint32(offset, true),
  (view, offset, value) => view.setUint32(offset, value, true),
);

/**
 * @since 0.1.0
 * @category primitives
 */
export const i32: Primitive<number, "i32", Int32Array> = primitive(
  "i32",
  Int32Array,
  (view, offset) => view.getInt32(offset, true),
  (view, offset, value) => view.setInt32(offset, value, true),
);

/**
 * @since 0.1.0
 * @category primitives
 */
export const u64: Primitive<bigint, "u64", BigUint64Array> = primitive(
  "u64",
  BigUint64Array,
  (view, offset) => view.getBigUint64(offset, true),
  (view, offset, value) => view.setBigUint64(offset, value, true),
);

/**
 * @since 0.1.0
 * @category primitives
 */
export const i64: Primitive<bigint, "i64", BigInt64Array> = primitive(
  "i64",
  BigInt64Array,
  (view, offset) => view.getBigInt64(offset, true),
  (view, offset, value) => view.setBigInt64(offset, value, true),
);

/**
 * @since 0.1.0
 * @category primitives
 */
export const f32: Primitive<number, "f32", Float32Array> = primitive(
  "f32",
  Float32Array,
  (view, offset) => view.getFloat32(offset, true),
  (view, offset, value) => view.setFloat32(offset, value, true),
);

/**
 * @since 0.1.0
 * @category primitives
 */
export const f64: Primitive<number, "f64", Float64Array> = primitive(
  "f64",
  Float64Array,
  (view, offset) => view.getFloat64(offset, true),
  (view, offset, value) => view.setFloat64(offset, value, true),
);

/**
 * A boolean stored as a single byte (`0` or `1`). When viewed as a typed
 * array it appears as a `Uint8Array`.
 *
 * @since 0.1.0
 * @category primitives
 */
export const bool: Primitive<boolean, "bool", Uint8Array> = primitive(
  "bool",
  Uint8Array,
  (view, offset) => view.getUint8(offset) !== 0,
  (view, offset, value) => view.setUint8(offset, value ? 1 : 0),
);

/**
 * The fields of a struct layout.
 *
 * @since 0.1.0
 * @category models
 */
export type Fields = { readonly [key: string]: Any };

/**
 * The plain object type described by a set of fields.
 *
 * @since 0.1.0
 * @category type-level
 */
export type StructType<F extends Fields> = { -readonly [K in keyof F & string]: Type<F[K]> };

/**
 * A C-like struct layout. Fields are stored in declaration order, each at an
 * offset aligned to its own alignment, and the total size is padded to a
 * multiple of the struct's alignment (the largest field alignment). A field
 * that follows a three-element {@link vector} may sit in the vector's padding,
 * as in WGSL, so a struct of 32-bit primitives, vectors, matrices and arrays
 * of them has WGSL's host-shareable layout.
 *
 * @since 0.1.0
 * @category models
 */
export interface Struct<F extends Fields> extends Layout<StructType<F>> {
  readonly _tag: "Struct";
  readonly fields: F;
  readonly offsets: { readonly [K in keyof F]: number };
  readonly packed: boolean;
}

/**
 * @since 0.1.0
 * @category models
 */
export type AnyStruct = Struct<any>;

/**
 * Rounds `n` up to the next multiple of `align` (which must be a power of two).
 *
 * @example
 * ```ts
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 *
 * console.log(Layout.alignUp(13, 8), Layout.alignUp(16, 8), Layout.alignUp(0, 4))
 * // → 16 16 0
 * console.log(Layout.alignUp(2 ** 32 + 1, 8))
 * // → 4294967304
 * ```
 *
 * @since 0.1.0
 * @category utils
 */
export const alignUp = (count: number, align: number): number =>
  // Arithmetic, not `& ~(align - 1)`: bitwise operators truncate to 32 bits,
  // so `alignUp(2 ** 31, 8)` was negative.
  Math.ceil(count / align) * align;

/**
 * Defines a struct layout.
 *
 * Pass `{ packed: true }` to remove all padding (every field is then aligned
 * to 1 byte). Packed structs use less memory but their fields can never be
 * viewed through typed arrays.
 *
 * @example
 * ```ts
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 *
 * const Particle = Layout.struct({
 *   position: Layout.struct({ x: Layout.f32, y: Layout.f32 }),
 *   mass: Layout.f64,
 *   alive: Layout.bool,
 * })
 *
 * console.log(Particle.size, Particle.align, Particle.offsets.mass, Particle.offsets.alive)
 * // → 24 8 8 16
 *
 * const Packed = Layout.struct({ tag: Layout.u8, value: Layout.u32 }, { packed: true })
 * console.log(Packed.size, Packed.offsets.value)
 * // → 5 1
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const struct = <const F extends Fields>(
  fields: F,
  options?: { readonly packed?: boolean },
): Struct<F> => {
  const packed = options?.packed ?? false;
  const keys = Record.keys(fields);
  const fieldAlign = (field: Any) => (packed ? 1 : field.align);
  const placed = keys.reduce(
    (acc, key) => {
      const field = fields[key];
      const offset = alignUp(acc.end, fieldAlign(field));
      acc.offsets[key] = offset;
      return {
        offsets: acc.offsets,
        end: offset + extent(field),
        align: Math.max(acc.align, fieldAlign(field)),
      };
    },
    { offsets: Record.empty<string, number>(), end: 0, align: 1 },
  );
  const offsets = placed.offsets;
  const self = Object.create(Proto);
  self[TypeId] = TypeId;
  self._tag = "Struct";
  self.fields = fields;
  self.offsets = offsets;
  self.packed = packed;
  self.align = placed.align;
  self.size = alignUp(placed.end, placed.align);
  const slots: ReadonlyArray<Kernel.Slot<F>> = keys.map((key) => ({
    key,
    layout: fields[key],
    stride: 0,
    offset: offsets[key],
  }));
  self.read = (view: DataView, byteOffset: number): StructType<F> =>
    Kernel.read(view, slots, byteOffset, 0);
  self.write = (view: DataView, byteOffset: number, value: StructType<F>) =>
    Kernel.write(view, slots, byteOffset, 0, value);
  return self;
};

/**
 * A fixed-length array layout, like `[T; N]` in Rust.
 *
 * @since 0.1.0
 * @category models
 */
export interface FixedArray<L extends Any, N extends number> extends Layout<Array<Type<L>>> {
  readonly _tag: "FixedArray";
  readonly element: L;
  readonly length: N;
}

/**
 * Defines a fixed-length array layout of `length` consecutive `element`s.
 *
 * Reading produces a fresh JavaScript array; writing requires an array of
 * exactly `length` elements.
 *
 * @example
 * ```ts
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 *
 * const Vec3 = Layout.array(Layout.f32, 3)
 * const view = new DataView(new ArrayBuffer(Vec3.size))
 * Vec3.write(view, 0, [1, 2, 3])
 * console.log(Vec3.size, Vec3.align, Vec3.read(view, 0))
 * // → 12 4 [ 1, 2, 3 ]
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const array = <L extends Any, const N extends number>(
  element: L,
  length: N,
): FixedArray<L, N> => {
  if (!Number.isSafeInteger(length) || length < 0) {
    throw new Panic.InvalidArgumentError({
      operation: "Layout.array",
      reason: `invalid length ${length}`,
    });
  }
  const stride = element.size;
  const self = Object.create(Proto);
  self[TypeId] = TypeId;
  self._tag = "FixedArray";
  self.element = element;
  self.length = length;
  self.align = element.align;
  self.size = stride * length;
  self.read = (view: DataView, byteOffset: number): Array<Type<L>> =>
    globalThis.Array.from({ length }, (_, index) =>
      element.read(view, byteOffset + index * stride),
    );
  self.write = (view: DataView, byteOffset: number, value: ReadonlyArray<Type<L>>) => {
    if (value.length !== length) {
      throw new Panic.InvalidArgumentError({
        operation: "Layout.array",
        reason: `expected ${length} elements, received ${value.length}`,
      });
    }
    value.forEach((item, index) => element.write(view, byteOffset + index * stride, item));
  };
  return self;
};

/**
 * The primitives a GPU vector or matrix can hold: 32-bit numbers.
 *
 * @since 0.6.0
 * @category models
 */
export type Scalar32 = typeof f32 | typeof i32 | typeof u32;

/**
 * A WGSL vector (`vec2f`, `vec3u`, …): `length` numbers aligned as WGSL
 * aligns them, 8 bytes for two and 16 for three or four. A three-element
 * vector's `size` is 16, its stride in an array, but it occupies only 12
 * bytes (its {@link extent}), so a struct can place the next field in the
 * last 4.
 *
 * @since 0.6.0
 * @category models
 */
export interface Vector<L extends Scalar32, N extends 2 | 3 | 4> extends Layout<Array<number>> {
  readonly _tag: "Vector";
  readonly element: L;
  readonly length: N;
  /** The bytes a value occupies: `length * 4`. */
  readonly extent: number;
}

/**
 * A WGSL vector of `length` 32-bit numbers.
 *
 * @example
 * ```ts
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 *
 * const vec3f = Layout.vector(Layout.f32, 3)
 * console.log(vec3f.size, vec3f.align, vec3f.extent)
 * // → 16 16 12
 *
 * // WGSL places `intensity` in the vector's last four bytes.
 * const Light = Layout.struct({ direction: vec3f, intensity: Layout.f32 })
 * console.log(Light.offsets.intensity, Light.size)
 * // → 12 16
 * ```
 *
 * @since 0.6.0
 * @category constructors
 */
export const vector = <L extends Scalar32, const N extends 2 | 3 | 4>(
  element: L,
  length: N,
): Vector<L, N> => {
  const width = element.size;
  const self = Object.create(Proto);
  self[TypeId] = TypeId;
  self._tag = "Vector";
  self.element = element;
  self.length = length;
  self.align = length === 2 ? 2 * width : 4 * width;
  self.size = alignUp(length * width, self.align);
  self.extent = length * width;
  self.read = (view: DataView, byteOffset: number): Array<number> =>
    globalThis.Array.from({ length }, (_, index) => element.read(view, byteOffset + index * width));
  self.write = (view: DataView, byteOffset: number, value: ReadonlyArray<number>) => {
    if (value.length !== length) {
      throw new Panic.InvalidArgumentError({
        operation: "Layout.vector",
        reason: `expected ${length} elements, received ${value.length}`,
      });
    }
    value.forEach((xValue, index) => element.write(view, byteOffset + index * width, xValue));
  };
  return self;
};

/**
 * A WGSL matrix (`mat4x4f`, `mat3x3f`, …): `columns` column vectors of `rows`
 * numbers. Its value is the elements in column-major order, as three.js's
 * `Matrix4.elements` and effect-physics store them; each column is padded as
 * its vector is, so a `mat3x3f` is 48 bytes.
 *
 * @since 0.6.0
 * @category models
 */
export interface Matrix<
  L extends Scalar32,
  C extends 2 | 3 | 4,
  R extends 2 | 3 | 4,
> extends Layout<Array<number>> {
  readonly _tag: "Matrix";
  readonly column: Vector<L, R>;
  readonly columns: C;
}

/**
 * A WGSL matrix of `columns` columns and `rows` rows.
 *
 * @example
 * ```ts
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 *
 * const mat3x3f = Layout.matrix(Layout.f32, 3, 3)
 * const view = new DataView(new ArrayBuffer(mat3x3f.size))
 * mat3x3f.write(view, 0, [1, 2, 3, 4, 5, 6, 7, 8, 9])
 * console.log(mat3x3f.size, view.getFloat32(16, true), mat3x3f.read(view, 0).length)
 * // → 48 4 9
 * ```
 *
 * @since 0.6.0
 * @category constructors
 */
export const matrix = <L extends Scalar32, const C extends 2 | 3 | 4, const R extends 2 | 3 | 4>(
  element: L,
  columns: C,
  rows: R,
): Matrix<L, C, R> => {
  const column = vector(element, rows);
  const stride = column.size;
  const self = Object.create(Proto);
  self[TypeId] = TypeId;
  self._tag = "Matrix";
  self.column = column;
  self.columns = columns;
  self.align = column.align;
  self.size = stride * columns;
  self.read = (view: DataView, byteOffset: number): Array<number> =>
    globalThis.Array.from({ length: columns }, (_, index) =>
      column.read(view, byteOffset + index * stride),
    ).flat();
  self.write = (view: DataView, byteOffset: number, value: ReadonlyArray<number>) => {
    if (value.length !== columns * rows) {
      throw new Panic.InvalidArgumentError({
        operation: "Layout.matrix",
        reason: `expected ${columns * rows} elements, received ${value.length}`,
      });
    }
    globalThis.Array.from({ length: columns }, (_, index) =>
      column.write(
        view,
        byteOffset + index * stride,
        value.slice(index * rows, (index + 1) * rows),
      ),
    );
  };
  return self;
};

/**
 * The bytes a value of `layout` occupies, where the next struct field may
 * start: its `size`, except a three-element {@link vector}'s 12.
 *
 * @example
 * ```ts
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 *
 * console.log(Layout.extent(Layout.vector(Layout.u32, 3)), Layout.extent(Layout.f64))
 * // → 12 8
 * ```
 *
 * @since 0.6.0
 * @category getters
 */
export const extent = (layout: Any): number =>
  Predicate.hasProperty(layout, "extent") && Predicate.isNumber(layout.extent)
    ? layout.extent
    : layout.size;

type AddressSpace = "storage" | "uniform";

const isFixedArray = (layout: Any): layout is FixedArray<Any, number> =>
  Predicate.isTagged(layout, "FixedArray");
const isStructLayout = (layout: Any): layout is AnyStruct => Predicate.isTagged(layout, "Struct");
const isWgslScalar = (layout: Any): boolean =>
  Predicate.isTagged(layout, "f32") ||
  Predicate.isTagged(layout, "i32") ||
  Predicate.isTagged(layout, "u32");

const UNIFORM = "in a uniform buffer";

/** The uniform address space's extra rules for the struct member `key`. */
const uniformMemberIssues = (
  owner: AnyStruct,
  key: string,
  next: Option.Option<string>,
): Array<string> => {
  const field: Any = owner.fields[key];
  const offset = owner.offsets[key];
  const required = Math.max(16, field.align);
  const misaligned =
    (isStructLayout(field) || isFixedArray(field)) && offset % required !== 0
      ? [`.${key}: offset ${offset} must be a multiple of ${required} ${UNIFORM}`]
      : [];
  const room = alignUp(field.size, 16);
  const crowded = Option.match(
    Option.filter(next, () => isStructLayout(field)),
    {
      onNone: () => [],
      onSome: (name) =>
        owner.offsets[name] - offset < room
          ? [`.${name}: must start at least ${room} bytes after the struct ${key} ${UNIFORM}`]
          : [],
    },
  );
  return Array.appendAll(misaligned, crowded);
};

const structIssues = (layout: AnyStruct, path: string, space: AddressSpace): Array<string> => {
  if (layout.packed) return [`${path}: a packed struct has no WGSL layout`];
  const keys = Record.keys(layout.fields);
  return Array.flatMap(keys, (key, index) =>
    Array.appendAll(
      wgslIssuesAt(layout.fields[key], `${path}.${key}`, space),
      space === "uniform"
        ? Array.map(
            uniformMemberIssues(layout, key, Array.get(keys, index + 1)),
            (issue) => `${path}${issue}`,
          )
        : [],
    ),
  );
};

const wgslIssuesAt = (layout: Any, path: string, space: AddressSpace): Array<string> => {
  if (
    Predicate.isTagged(layout, "Vector") ||
    Predicate.isTagged(layout, "Matrix") ||
    isWgslScalar(layout)
  ) {
    return [];
  }
  if (isStructLayout(layout)) return structIssues(layout, path, space);
  if (isFixedArray(layout)) {
    const stride = layout.element.size;
    return Array.appendAll(
      wgslIssuesAt(layout.element, `${path}[]`, space),
      space === "uniform" && stride % 16 !== 0
        ? [
            `${path}: array stride ${stride} must be a multiple of 16 ${UNIFORM}; use a vector or struct of 16 bytes`,
          ]
        : [],
    );
  }
  return [`${path}: ${layout._tag} has no WGSL type; use f32, i32 or u32`];
};

/**
 * What stops `layout` describing a WGSL buffer in `addressSpace`, as
 * messages naming the field; empty when it fits. Every primitive must be
 * `f32`, `i32` or `u32` (vectors and matrices hold those too), and a uniform
 * buffer also needs arrays with a 16-byte stride and nested structs and
 * arrays at 16-byte offsets, as WGSL's address-space layout constraints say.
 *
 * @example
 * ```ts
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 *
 * const Weights = Layout.struct({ count: Layout.u32, values: Layout.array(Layout.f32, 4) })
 * console.log(Layout.wgslIssues(Weights, "storage"))
 * // → []
 * console.log(Layout.wgslIssues(Weights, "uniform").length)
 * // → 2
 * ```
 *
 * @since 0.6.0
 * @category guards
 */
export const wgslIssues = (layout: Any, addressSpace: AddressSpace): ReadonlyArray<string> =>
  wgslIssuesAt(layout, "$", addressSpace);

/**
 * @example
 * ```ts
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 *
 * console.log(Layout.isLayout(Layout.f64), Layout.isLayout({ size: 8, align: 8 }))
 * // → true false
 * ```
 *
 * @since 0.1.0
 * @category guards
 */
export const isLayout = (input: unknown): input is Any => Predicate.hasProperty(input, TypeId);

/**
 * @example
 * ```ts
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 *
 * console.log(Layout.isPrimitive(Layout.u16), Layout.isPrimitive(Layout.array(Layout.u16, 2)))
 * // → true false
 * ```
 *
 * @since 0.1.0
 * @category guards
 */
export const isPrimitive = (input: unknown): input is AnyPrimitive =>
  isLayout(input) &&
  Predicate.hasProperty(input, "TypedArray") &&
  Predicate.isFunction(input.TypedArray);

/**
 * @example
 * ```ts
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 *
 * const Point = Layout.struct({ x: Layout.f64, y: Layout.f64 })
 * console.log(Layout.isStruct(Point), Layout.isStruct(Layout.f64))
 * // → true false
 * ```
 *
 * @since 0.1.0
 * @category guards
 */
export const isStruct = (input: unknown): input is AnyStruct =>
  isLayout(input) && Predicate.isTagged(input, "Struct");
