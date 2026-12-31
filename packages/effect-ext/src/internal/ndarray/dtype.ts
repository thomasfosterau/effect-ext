/** NumPy's promotion table over the element types, and the typed lookup into the element types by name. @internal */
import type { DType, Name, Promote, ToFloat } from "../../DType.ts";

/** @internal */
export const promotionTable = {
  f64: {
    f64: "f64",
    f32: "f64",
    i32: "f64",
    u32: "f64",
    i16: "f64",
    u16: "f64",
    i8: "f64",
    u8: "f64",
    bool: "f64",
  },
  f32: {
    f64: "f64",
    f32: "f32",
    i32: "f64",
    u32: "f64",
    i16: "f32",
    u16: "f32",
    i8: "f32",
    u8: "f32",
    bool: "f32",
  },
  i32: {
    f64: "f64",
    f32: "f64",
    i32: "i32",
    u32: "f64",
    i16: "i32",
    u16: "i32",
    i8: "i32",
    u8: "i32",
    bool: "i32",
  },
  u32: {
    f64: "f64",
    f32: "f64",
    i32: "f64",
    u32: "u32",
    i16: "f64",
    u16: "u32",
    i8: "f64",
    u8: "u32",
    bool: "u32",
  },
  i16: {
    f64: "f64",
    f32: "f32",
    i32: "i32",
    u32: "f64",
    i16: "i16",
    u16: "i32",
    i8: "i16",
    u8: "i16",
    bool: "i16",
  },
  u16: {
    f64: "f64",
    f32: "f32",
    i32: "i32",
    u32: "u32",
    i16: "i32",
    u16: "u16",
    i8: "i32",
    u8: "u16",
    bool: "u16",
  },
  i8: {
    f64: "f64",
    f32: "f32",
    i32: "i32",
    u32: "f64",
    i16: "i16",
    u16: "i32",
    i8: "i8",
    u8: "i16",
    bool: "i8",
  },
  u8: {
    f64: "f64",
    f32: "f32",
    i32: "i32",
    u32: "u32",
    i16: "i16",
    u16: "u16",
    i8: "i16",
    u8: "u8",
    bool: "u8",
  },
  bool: {
    f64: "f64",
    f32: "f32",
    i32: "i32",
    u32: "u32",
    i16: "i16",
    u16: "u16",
    i8: "i8",
    u8: "u8",
    bool: "bool",
  },
} as const satisfies { readonly [A in Name]: { readonly [B in Name]: Name } };

type Table = { readonly [N in Name]: DType<N> };

/** `promote`'s lookup: the table's entry is the type `Promote` computes. @internal */
export const promoteIn = <A extends Name, B extends Name>(
  all: Table,
  firstDType: DType<A>,
  secondDType: DType<B>,
): DType<Promote<A, B>> =>
  all[promotionTable[firstDType.name][secondDType.name]] as DType<Promote<A, B>>;

/** `toFloat`'s lookup. @internal */
export const toFloatIn = <N extends Name>(all: Table, dtype: DType<N>): DType<ToFloat<N>> =>
  (dtype.name === "f32" ? all.f32 : all.f64) as DType<ToFloat<N>>;
