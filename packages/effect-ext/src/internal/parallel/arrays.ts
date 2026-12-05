import * as SharedMemory from "effect/workers/SharedMemory";

/** A typed array over any buffer, shared or not. */
export type TypedArray = SharedMemory.TypedArray;

/** The constructor of a {@link TypedArray}. */
export type Constructor = SharedMemory.TypedArrayConstructor;

/** The array a constructor makes, over any buffer. */
export type ArrayOf<C extends Constructor> = C["prototype"];

const construct = (ctor: Constructor, source: number | ArrayBufferLike): TypedArray =>
  // SAFETY: every typed array constructor takes a length or a buffer.
  new (ctor as new (source: number | ArrayBufferLike) => TypedArray)(source);

/** Shared memory where the page allows it, otherwise an ordinary buffer. */
export const alloc = <C extends Constructor>(ctor: C, length: number): ArrayOf<C> =>
  SharedMemory.isAvailable()
    ? construct(ctor, new SharedArrayBuffer(length * ctor.BYTES_PER_ELEMENT))
    : construct(ctor, length);

/** A copy in a fresh, transferable `ArrayBuffer`. */
export const copy = (array: TypedArray): TypedArray => {
  // SAFETY: a typed array's `constructor` is its own constructor.
  const out = construct(array.constructor as Constructor, array.length);
  // SAFETY: `out` and `array` are of one kind, and `set` copies element-wise.
  (out as Float64Array).set(array as Float64Array);
  return out;
};

/** Elements `[from, to)` copied into a fresh, transferable `ArrayBuffer`. */
export const copyRange = (array: TypedArray, from: number, to: number): TypedArray =>
  // SAFETY: `subarray` keeps the kind of every typed array.
  copy((array as Float64Array).subarray(from, to));

/** Writes `source` into `target` from element `offset`. */
export const setAt = (target: TypedArray, source: TypedArray, offset: number): void =>
  // SAFETY: `source` is a slice of an array of `target`'s kind.
  (target as Float64Array).set(source as Float64Array, offset);

/** A task's arrays, by name. */
export type ArraysOf<Spec extends Readonly<Record<string, Constructor>>> = {
  readonly [K in keyof Spec]: ArrayOf<Spec[K]>;
};

/** The arrays a handler was sent, once each passed `instanceof` its constructor in `spec`. */
export const asArrays = <Spec extends Readonly<Record<string, Constructor>>>(
  _spec: Spec,
  given: Readonly<Record<string, TypedArray>>,
): ArraysOf<Spec> =>
  // SAFETY: the caller checked each of `spec`'s arrays is in `given`, of its kind.
  given as ArraysOf<Spec>;
