/**
 * Validity bitmaps in Arrow's layout: bit `i % 8` of byte `i >> 3`, least
 * significant first, set where element `i` is valid.
 */
import * as Option from "effect/Option";

/** The bytes a bitmap of `length` bits needs. */
export const bytes = (length: number): number => (length + 7) >> 3;

/** An all-zero (all-null) bitmap of `length` bits. */
export const make = (length: number): Uint8Array => new Uint8Array(bytes(length));

/** Whether bit `i` is set. */
export const get = (bitmap: Uint8Array, index: number): boolean =>
  ((bitmap[index >> 3] >> (index & 7)) & 1) === 1;

/** Sets bit `index`. */
export const set = (bitmap: Uint8Array, index: number): void => {
  bitmap[index >> 3] |= 1 << (index & 7);
};

/** An empty bitmap, standing in for "every element is valid" in a hot loop. */
const EMPTY: Uint8Array = /* @__PURE__ */ new Uint8Array(0);

/** A column's bitmap for a loop: the bits, and whether every element is valid. */
export const read = (
  validity: Option.Option<Uint8Array>,
): { readonly bits: Uint8Array; readonly all: boolean } =>
  Option.match(validity, {
    onNone: () => ({ bits: EMPTY, all: true }),
    onSome: (bits) => ({ bits, all: false }),
  });

/** Drops a bitmap whose every bit up to `length` is set. */
export const normalise = (bitmap: Uint8Array, length: number): Option.Option<Uint8Array> => {
  for (let index = 0; index < length; index++) if (!get(bitmap, index)) return Option.some(bitmap);
  return Option.none();
};

/** How many of the first `length` bits are clear. */
export const countNulls = (bitmap: Uint8Array, length: number): number => {
  let nulls = 0;
  for (let index = 0; index < length; index++) if (!get(bitmap, index)) nulls++;
  return nulls;
};
