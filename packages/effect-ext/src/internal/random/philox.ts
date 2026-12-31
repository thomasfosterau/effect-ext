/** Philox4x32-10 (Salmon et al., "Parallel random numbers: as easy as 1, 2, 3", SC 2011). @internal */
import { mulhi32 } from "./words.ts";

const M0 = 0xd2511f53;
const M1 = 0xcd9e8d57;
const W0 = 0x9e3779b9;
const W1 = 0xbb67ae85;

/**
 * Encrypts the 128-bit counter `(c0, c1, c2, c3)` under the 64-bit key
 * `(k0, k1)` with ten Philox rounds, writing the four output words to `out`
 * from `offset`. @internal
 */
export const philoxBlock = (
  k0In: number,
  k1In: number,
  c0In: number,
  c1In: number,
  c2In: number,
  c3In: number,
  out: Uint32Array,
  offset: number,
): void => {
  let k0 = k0In >>> 0;
  let k1 = k1In >>> 0;
  let c0 = c0In >>> 0;
  let c1 = c1In >>> 0;
  let c2 = c2In >>> 0;
  let c3 = c3In >>> 0;
  for (let round = 0; round < 10; round++) {
    if (round > 0) {
      k0 = (k0 + W0) >>> 0;
      k1 = (k1 + W1) >>> 0;
    }
    const hi0 = mulhi32(M0, c0);
    const lo0 = Math.imul(M0, c0) >>> 0;
    const hi1 = mulhi32(M1, c2);
    const lo1 = Math.imul(M1, c2) >>> 0;
    c0 = (hi1 ^ c1 ^ k0) >>> 0;
    c1 = lo1;
    c2 = (hi0 ^ c3 ^ k1) >>> 0;
    c3 = lo0;
  }
  out[offset] = c0;
  out[offset + 1] = c1;
  out[offset + 2] = c2;
  out[offset + 3] = c3;
};

/**
 * Fills `out[from, to)`, a whole number of blocks, with consecutive Philox
 * blocks for counters `(lo, hi, s0, s1)`, `lo` counting up from `startLo`
 * (carrying into `hi`). Returns the counter after the last block, as
 * `[lo, hi]`. @internal
 */
export const philoxFill = (
  k0: number,
  k1: number,
  startLo: number,
  startHi: number,
  s0: number,
  s1: number,
  out: Uint32Array,
  from: number,
  to: number,
): readonly [number, number] => {
  let lo = startLo >>> 0;
  let hi = startHi >>> 0;
  for (let index = from; index < to; index += 4) {
    philoxBlock(k0, k1, lo, hi, s0, s1, out, index);
    lo = (lo + 1) >>> 0;
    hi = (hi + (lo === 0 ? 1 : 0)) >>> 0;
  }
  return [lo, hi];
};

/** The first word of one Philox block: a keyed draw. @internal */
export const philoxKeyed = (
  k0: number,
  k1: number,
  first: number,
  second: number,
  third: number,
  stream: number,
  scratch: Uint32Array,
): number => {
  philoxBlock(k0, k1, first, second, third, stream, scratch, 0);
  return scratch[0];
};
