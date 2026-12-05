import * as P from "effect/Predicate";

/** Unsigned 32-bit arithmetic the generators share. @internal */

/** The high 32 bits of the 64-bit product of two unsigned 32-bit words. @internal */
export const mulhi32 = (a: number, b: number): number => {
  const a0 = a & 0xffff;
  const a1 = a >>> 16;
  const b0 = b & 0xffff;
  const b1 = b >>> 16;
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
  let h = h0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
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
  for (let i = 0; i < text.length; i++) {
    let k = Math.imul(text.charCodeAt(i), 0xcc9e2d51);
    k = Math.imul((k << 15) | (k >>> 17), 0x1b873593);
    h0 ^= k;
    h0 = (Math.imul((h0 << 13) | (h0 >>> 19), 5) + 0xe6546b64) >>> 0;
    h1 ^= k;
    h1 = (Math.imul((h1 << 17) | (h1 >>> 15), 5) + 0x52dce729) >>> 0;
  }
  return [fmix(h0 ^ text.length), fmix(h1 ^ text.length)];
};

/** Splits a non-negative safe integer into its high and low 32-bit words. @internal */
export const splitSafeInteger = (n: number): readonly [number, number] => [
  Math.floor(n / 4294967296) >>> 0,
  n >>> 0,
];

/**
 * 64 bits of a seed or stream name: a safe integer's two words, or a hash of
 * a string. @internal
 */
export const words64 = (value: number | string): readonly [number, number] =>
  P.isString(value) ? hashString64(value, 0x243f6a88, 0x85a308d3) : splitSafeInteger(value);

/** A child stream's 64 bits from its parent's and a name, so siblings never share a stream. @internal */
export const childWords = (
  hi: number,
  lo: number,
  name: number | string,
): readonly [number, number] => {
  const [nHi, nLo] = words64(name);
  return [fmix(hi ^ fmix(nHi + 0x3c6ef372)), fmix(lo ^ fmix(nLo + 0xa54ff53a) ^ hi)];
};
