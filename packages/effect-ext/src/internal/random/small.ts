/** Small 32-bit generators kept for compatibility with existing seeded data. @internal */

/** mulberry32's output word for a state it has already advanced to. @internal */
export const mulberry32 = (state: number): number => {
  let currentState = state;
  currentState = Math.imul(currentState ^ (currentState >>> 15), currentState | 1);
  currentState ^= currentState + Math.imul(currentState ^ (currentState >>> 7), currentState | 61);
  return (currentState ^ (currentState >>> 14)) >>> 0;
};

/** mulberry32's state increment. @internal */
export const MULBERRY32_INCREMENT = 0x6d2b79f5;

/**
 * A stateless 32-bit hash of a seed and three keys. Its exact output is a
 * compatibility contract: changing it changes every result derived from it.
 * @internal
 */
export const mix = (seed: number, first: number, second: number, third: number): number => {
  let shifted = (seed ^ Math.imul(first + 0x9e3779b9, 0x85ebca6b)) >>> 0;
  shifted =
    Math.imul(shifted ^ (shifted >>> 16), 0x7feb352d) ^ Math.imul(second + 0x632be5ab, 0xc2b2ae35);
  shifted =
    Math.imul(shifted ^ (shifted >>> 15), 0x846ca68b) ^ Math.imul(third + 0x2545f491, 0x27d4eb2f);
  shifted = Math.imul(shifted ^ (shifted >>> 16), 0x7feb352d);
  shifted = Math.imul(shifted ^ (shifted >>> 15), 0x846ca68b);
  return (shifted ^ (shifted >>> 16)) >>> 0;
};

/** Fills `out[from, to)` with mulberry32 words from `state`, returning the final state. @internal */
export const mulberry32Fill = (
  state: number,
  out: Uint32Array,
  from: number,
  to: number,
): number => {
  let currentState = state;
  for (let index = from; index < to; index++) {
    currentState = (currentState + MULBERRY32_INCREMENT) >>> 0;
    out[index] = mulberry32(currentState);
  }
  return currentState;
};
