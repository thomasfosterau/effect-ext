import * as Predicate from "effect/Predicate";

/** Unsigned 32-bit arithmetic the generators share. @internal */

/** The high 32 bits of the 64-bit product of two unsigned 32-bit words. @internal */
export const mulhi32 = (left: number, right: number): number => {
  const a0 = left & 0xffff;
  const a1 = left >>> 16;
  const b0 = right & 0xffff;
  const b1 = right >>> 16;
  const mid1 = a1 * b0;
  const mid2 = a0 * b1;
  const carry = (((a0 * b0) >>> 16) + (mid1 & 0xffff) + (mid2 & 0xffff)) >>> 16;
  return (a1 * b1 + (mid1 >>> 16) + (mid2 >>> 16) + carry) >>> 0;
};

/** A double in `[0, 1)` from two 32-bit words, with all 53 bits of the mantissa. @internal */
export const toDouble53 = (hi: number, lo: number): number =>
  ((hi >>> 5) * 67108864 + (lo >>> 6)) / 9007199254740992;

/** A double in `[0, 1)` from one 32-bit word. @internal */
export const toDouble32 = (word: number): number => (word >>> 0) / 4294967296;

const fmix = (h0: number): number => {
  let currentH0 = h0;
  currentH0 = Math.imul(currentH0 ^ (currentH0 >>> 16), 0x85ebca6b);
  currentH0 = Math.imul(currentH0 ^ (currentH0 >>> 13), 0xc2b2ae35);
  return (currentH0 ^ (currentH0 >>> 16)) >>> 0;
};

/**
 * Two independent 32-bit MurmurHash3 lanes over a string's UTF-16 code
 * units (each lane seeded differently), giving 64 bits for a seed or stream
 * name. @internal
 */
export const hashString64 = (
  text: string,
  seed0: number,
  seed1: number,
): readonly [number, number] => {
  let h0 = seed0 >>> 0;
  let h1 = (seed1 ^ 0x9e3779b9) >>> 0;
  for (let index = 0; index < text.length; index++) {
    let product = Math.imul(text.charCodeAt(index), 0xcc9e2d51);
    product = Math.imul((product << 15) | (product >>> 17), 0x1b873593);
    h0 ^= product;
    h0 = (Math.imul((h0 << 13) | (h0 >>> 19), 5) + 0xe6546b64) >>> 0;
    h1 ^= product;
    h1 = (Math.imul((h1 << 17) | (h1 >>> 15), 5) + 0x52dce729) >>> 0;
  }
  return [fmix(h0 ^ text.length), fmix(h1 ^ text.length)];
};

/** Splits a non-negative safe integer into its high and low 32-bit words. @internal */
export const splitSafeInteger = (count: number): readonly [number, number] => [
  Math.floor(count / 4294967296) >>> 0,
  count >>> 0,
];

/**
 * 64 bits of a seed or stream name: a safe integer's two words, or a hash of
 * a string. @internal
 */
export const words64 = (value: number | string): readonly [number, number] =>
  Predicate.isString(value) ? hashString64(value, 0x243f6a88, 0x85a308d3) : splitSafeInteger(value);

/** A child stream's 64 bits from its parent's and a name, so siblings never share a stream. @internal */
export const childWords = (
  hi: number,
  lo: number,
  name: number | string,
): readonly [number, number] => {
  const [nHi, nLo] = words64(name);
  return [fmix(hi ^ fmix(nHi + 0x3c6ef372)), fmix(lo ^ fmix(nLo + 0xa54ff53a) ^ hi)];
};
