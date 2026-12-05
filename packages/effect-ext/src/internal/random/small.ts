/** Small 32-bit generators kept for compatibility with existing seeded data. @internal */

/** mulberry32's output word for a state it has already advanced to. @internal */
export const mulberry32 = (state: number): number => {
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
};

/** mulberry32's state increment. @internal */
export const MULBERRY32_INCREMENT = 0x6d2b79f5;

/**
 * A stateless 32-bit hash of a seed and three keys. Its exact output is a
 * compatibility contract: changing it changes every result derived from it.
 * @internal
 */
export const mix = (seed: number, a: number, b: number, c: number): number => {
  let h = (seed ^ Math.imul(a + 0x9e3779b9, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) ^ Math.imul(c + 0x2545f491, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
};

/** Fills `out[from, to)` with mulberry32 words from `state`, returning the final state. @internal */
export const mulberry32Fill = (
  state: number,
  out: Uint32Array,
  from: number,
  to: number,
): number => {
  let s = state;
  for (let i = from; i < to; i++) {
    s = (s + MULBERRY32_INCREMENT) >>> 0;
    out[i] = mulberry32(s);
  }
  return s;
};
