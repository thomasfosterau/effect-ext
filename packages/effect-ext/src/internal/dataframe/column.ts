/** Column operations below the public types: gathering and concatenating storage. */
import * as Option from "effect/Option";
import type * as Column from "../../Column.ts";
import type * as DType from "../../DType.ts";
import * as Bitmap from "./bitmap.ts";
import * as Kernels from "./kernels.ts";

/** A zeroed array of `length` elements of `dtype`. */
export const allocate = <N extends DType.Name>(
  dtype: DType.DType<N>,
  length: number,
): DType.ArrayOf<N> => new dtype.TypedArray(new ArrayBuffer(length * dtype.size), 0, length);

const storage = (self: Column.Column): Kernels.Values =>
  self._tag === "Categorical" ? self.codes : self.values;

const withStorage = <C extends Column.Column>(
  self: C,
  values: Kernels.Values,
  length: number,
  validity: Option.Option<Uint8Array>,
): C =>
  self._tag === "Categorical"
    ? { ...self, codes: values, length, validity }
    : { ...self, values, length, validity };

const empty = (self: Column.Column, length: number): Kernels.Values =>
  self._tag === "Categorical" ? new Int32Array(length) : allocate(self.dtype, length);

/** The elements at `indices` (checked by the caller); `-1` gathers a null. */
export const take = <C extends Column.Column>(self: C, indices: Int32Array): C => {
  const { bits, all } = Bitmap.read(self.validity);
  const out = empty(self, indices.length);
  const validity = Kernels.gather(storage(self), bits, all, indices, out);
  return withStorage(self, out, indices.length, Option.fromUndefinedOr(validity));
};

/**
 * `self` then `that`, of one kind (checked by the caller); a categorical
 * `that`'s codes are first mapped through `remap`.
 */
export const concat = <C extends Column.Column>(
  self: C,
  that: Column.Column,
  remap: Int32Array,
): C => {
  const length = self.length + that.length;
  const out = empty(self, length);
  out.set(storage(self));
  const tail = storage(that);
  if (self._tag === "Categorical") {
    for (let index = 0; index < that.length; index++)
      out[self.length + index] = remap[tail[index]] ?? 0;
  } else out.set(tail, self.length);
  if (Option.isNone(self.validity) && Option.isNone(that.validity)) {
    return withStorage(self, out, length, Option.none());
  }
  const firstReadResult = Bitmap.read(self.validity);
  const secondReadResult = Bitmap.read(that.validity);
  const validity = Bitmap.make(length);
  for (let index = 0; index < self.length; index++)
    if (firstReadResult.all || Bitmap.get(firstReadResult.bits, index)) Bitmap.set(validity, index);
  for (let index = 0; index < that.length; index++) {
    if (secondReadResult.all || Bitmap.get(secondReadResult.bits, index))
      Bitmap.set(validity, self.length + index);
  }
  return withStorage(self, out, length, Bitmap.normalise(validity, length));
};

/** A numeric column's values converted to `dtype`, which must hold them all. */
export const cast = <N extends DType.Name>(
  self: Column.Numeric,
  dtype: DType.DType<N>,
): Column.Numeric<N> => {
  const values = allocate(dtype, self.length);
  for (let index = 0; index < self.length; index++) values[index] = self.values[index];
  return { ...self, dtype, values };
};
