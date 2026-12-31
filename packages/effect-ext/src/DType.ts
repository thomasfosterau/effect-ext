/**
 * The element types of an `NdArray`: `f64`, `f32`, the 8-, 16- and 32-bit
 * integers and `bool`, each stored in its typed array. `promote` gives the
 * type two arrays combine into, following NumPy's rules (without 64-bit
 * integers: where NumPy would reach for `int64`, this reaches for `f64`).
 *
 * @example
 * ```ts
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * DType.f32.size // 4
 * DType.f32.wgsl // true: usable as-is in a WGSL storage buffer
 * DType.promote(DType.u8, DType.i8).name // "i16"
 * DType.promote(DType.i32, DType.f32).name // "f64"
 * ```
 *
 * @since 0.6.0
 */
import * as Record from "effect/Record";
import { promoteIn, type promotionTable, toFloatIn } from "./internal/ndarray/dtype.ts";
import * as Layout from "./Layout.ts";

/**
 * The name of an element type.
 *
 * @category models
 * @since 0.6.0
 */
export type Name = "f64" | "f32" | "i32" | "u32" | "i16" | "u16" | "i8" | "u8" | "bool";

/**
 * The typed array each element type is stored in. `bool` is a `Uint8Array`
 * of zeros and ones.
 *
 * @category models
 * @since 0.6.0
 */
export interface TypedArrays {
  readonly f64: Float64Array;
  readonly f32: Float32Array;
  readonly i32: Int32Array;
  readonly u32: Uint32Array;
  readonly i16: Int16Array;
  readonly u16: Uint16Array;
  readonly i8: Int8Array;
  readonly u8: Uint8Array;
  readonly bool: Uint8Array;
}

/**
 * The typed array of an element type.
 *
 * @category type-level
 * @since 0.6.0
 */
export type ArrayOf<N extends Name> = TypedArrays[N];

/**
 * Any typed array an `NdArray` can hold.
 *
 * @category models
 * @since 0.6.0
 */
export type AnyTypedArray = TypedArrays[Name];

/**
 * The JavaScript value of one element: a `boolean` for `bool`, a `number`
 * otherwise.
 *
 * @category type-level
 * @since 0.6.0
 */
export type Value<N extends Name> = N extends "bool" ? boolean : number;

/**
 * What kind of number an element type holds.
 *
 * @category models
 * @since 0.6.0
 */
export type Kind = "float" | "signed" | "unsigned" | "bool";

/**
 * An element type.
 *
 * @category models
 * @since 0.6.0
 */
export interface DType<N extends Name = Name> {
  readonly name: N;
  readonly kind: Kind;
  /** Bytes per element. */
  readonly size: number;
  /** Whether WGSL has this scalar type (`f32`, `i32`, `u32`), so a buffer of it can go to a GPU as-is. */
  readonly wgsl: boolean;
  /** The typed array constructor. */
  readonly TypedArray: Layout.TypedArrayConstructor<ArrayOf<N>>;
  /** The `Layout` primitive of one element, for `Vec`, `StructOfArrays` and `BufferStruct`. */
  readonly layout: Layout.Primitive<Value<N>, string, ArrayOf<N>>;
}

const make = <N extends Name>(
  name: N,
  kind: Kind,
  layout: Layout.Primitive<Value<N>, string, ArrayOf<N>>,
): DType<N> => ({
  name,
  kind,
  size: layout.size,
  wgsl: name === "f32" || name === "i32" || name === "u32",
  TypedArray: layout.TypedArray,
  layout,
});

/**
 * 64-bit float, the default for statistics on the CPU.
 *
 * @category element types
 * @since 0.6.0
 */
export const f64: DType<"f64"> = /* @__PURE__ */ make("f64", "float", Layout.f64);

/**
 * 32-bit float, the GPU's float.
 *
 * @category element types
 * @since 0.6.0
 */
export const f32: DType<"f32"> = /* @__PURE__ */ make("f32", "float", Layout.f32);

/**
 * @category element types
 * @since 0.6.0
 */
export const i32: DType<"i32"> = /* @__PURE__ */ make("i32", "signed", Layout.i32);

/**
 * @category element types
 * @since 0.6.0
 */
export const u32: DType<"u32"> = /* @__PURE__ */ make("u32", "unsigned", Layout.u32);

/**
 * @category element types
 * @since 0.6.0
 */
export const i16: DType<"i16"> = /* @__PURE__ */ make("i16", "signed", Layout.i16);

/**
 * @category element types
 * @since 0.6.0
 */
export const u16: DType<"u16"> = /* @__PURE__ */ make("u16", "unsigned", Layout.u16);

/**
 * @category element types
 * @since 0.6.0
 */
export const i8: DType<"i8"> = /* @__PURE__ */ make("i8", "signed", Layout.i8);

/**
 * @category element types
 * @since 0.6.0
 */
export const u8: DType<"u8"> = /* @__PURE__ */ make("u8", "unsigned", Layout.u8);

/**
 * Booleans, one byte each (`0` or `1`), as comparisons return.
 *
 * @category element types
 * @since 0.6.0
 */
export const bool: DType<"bool"> = /* @__PURE__ */ make("bool", "bool", Layout.bool);

/**
 * The element types, keyed by name.
 *
 * @category models
 * @since 0.6.0
 */
export type ByName = { readonly [N in Name]: DType<N> };

/**
 * Every element type by name.
 *
 * @category element types
 * @since 0.6.0
 */
export const all: ByName = { f64, f32, i32, u32, i16, u16, i8, u8, bool };

/**
 * The element type of a name.
 *
 * @example
 * ```ts
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * DType.fromName("u16").size // 2
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const fromName = <N extends Name>(name: N): DType<N> => all[name];

/**
 * The element type a typed array holds. A `Uint8Array` is `u8`; wrap one as
 * `bool` explicitly.
 *
 * @example
 * ```ts
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * DType.fromTypedArray(new Float32Array(4)).name // "f32"
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const fromTypedArray = (array: AnyTypedArray): DType => {
  if (array instanceof Float64Array) return f64;
  if (array instanceof Float32Array) return f32;
  if (array instanceof Int32Array) return i32;
  if (array instanceof Uint32Array) return u32;
  if (array instanceof Int16Array) return i16;
  if (array instanceof Uint16Array) return u16;
  if (array instanceof Int8Array) return i8;
  return u8;
};

/**
 * Whether a value is one of this module's element types.
 *
 * @example
 * ```ts
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * DType.isDType(DType.f64) // true
 * DType.isDType("f64") // false
 * ```
 *
 * @category guards
 * @since 0.6.0
 */
export const isDType = (input: unknown): input is DType =>
  Record.values(all).some((dtype) => dtype === input);

/**
 * The element type two element types combine into: the smallest that holds
 * every value of both. A signed and an unsigned 32-bit integer, which NumPy
 * would widen to `int64`, combine into `f64`.
 *
 * @category type-level
 * @since 0.6.0
 */
export type Promote<A extends Name, B extends Name> = (typeof promotionTable)[A][B];

/**
 * The smallest element type that holds every value of both, as in
 * {@link Promote}.
 *
 * @example
 * ```ts
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * DType.promote(DType.f32, DType.i16).name // "f32"
 * DType.promote(DType.u32, DType.i8).name // "f64"
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const promote = <A extends Name, B extends Name>(
  firstDType: DType<A>,
  secondDType: DType<B>,
): DType<Promote<A, B>> => promoteIn(all, firstDType, secondDType);

/**
 * The float type a value of this type is computed in: `f32` stays `f32`,
 * everything else is `f64`.
 *
 * @category type-level
 * @since 0.6.0
 */
export type ToFloat<N extends Name> = N extends "f32" ? "f32" : "f64";

/**
 * The float type values of this type are computed in by `exp`, `divide` and
 * the other float operations: `f32` stays `f32`, everything else is `f64`.
 *
 * @example
 * ```ts
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * DType.toFloat(DType.i16).name // "f64"
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const toFloat = <N extends Name>(dtype: DType<N>): DType<ToFloat<N>> =>
  toFloatIn(all, dtype);

/**
 * The type arithmetic on values of this type yields: `bool` counts as `u8`.
 *
 * @category type-level
 * @since 0.6.0
 */
export type Arithmetic<N extends Name> = N extends "bool" ? "u8" : N;

/**
 * Whether an element type holds integers (or booleans).
 *
 * @example
 * ```ts
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 *
 * DType.isIntegral(DType.u8) // true
 * DType.isIntegral(DType.f32) // false
 * ```
 *
 * @category guards
 * @since 0.6.0
 */
export const isIntegral = (dtype: DType): boolean => dtype.kind !== "float";
