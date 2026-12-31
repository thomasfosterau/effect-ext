/** PCG32 (pcg32_random_r, XSH RR 64/32), with the 64-bit state kept as two 32-bit words. @internal */
import { mulhi32 } from "./words.ts";

const MUL_HI = 0x5851f42d;
const MUL_LO = 0x4c957f2d;

/** PCG32's mutable state: `[stateHi, stateLo, incHi, incLo]`. @internal */
export type Pcg32State = Uint32Array;

/** `state = state * MUL + inc (mod 2^64)`. @internal */
export const pcg32Step = (source: Pcg32State): void => {
  const hi = source[0];
  const lo = source[1];
  const pLo = Math.imul(lo, MUL_LO) >>> 0;
  const pHi = (mulhi32(lo, MUL_LO) + Math.imul(hi, MUL_LO) + Math.imul(lo, MUL_HI)) >>> 0;
  const sumLo = pLo + source[3];
  source[1] = sumLo >>> 0;
  source[0] = (pHi + source[2] + (sumLo > 0xffffffff ? 1 : 0)) >>> 0;
};

/** The next output word: XSH RR on the current state, then one step. @internal */
export const pcg32Next = (source: Pcg32State): number => {
  const hi = source[0];
  const lo = source[1];
  pcg32Step(source);
  const xHi = (hi >>> 18) ^ hi;
  const xLo = ((lo >>> 18) | (hi << 14)) ^ lo;
  const xorshifted = ((xLo >>> 27) | (xHi << 5)) >>> 0;
  const rot = hi >>> 27;
  return ((xorshifted >>> rot) | (xorshifted << ((32 - rot) & 31))) >>> 0;
};

/** pcg32_srandom_r: seeds the state from a 64-bit initial state and a 64-bit stream selector. @internal */
export const pcg32Seed = (
  seedHi: number,
  seedLo: number,
  streamHi: number,
  streamLo: number,
): Pcg32State => {
  const source = new Uint32Array(4);
  source[2] = ((streamHi << 1) | (streamLo >>> 31)) >>> 0;
  source[3] = ((streamLo << 1) | 1) >>> 0;
  pcg32Step(source);
  const lo = source[1] + (seedLo >>> 0);
  source[1] = lo >>> 0;
  source[0] = (source[0] + (seedHi >>> 0) + (lo > 0xffffffff ? 1 : 0)) >>> 0;
  pcg32Step(source);
  return source;
};

/** Fills `out[from, to)` with output words. @internal */
export const pcg32Fill = (source: Pcg32State, out: Uint32Array, from: number, to: number): void => {
  for (let index = from; index < to; index++) out[index] = pcg32Next(source);
};
