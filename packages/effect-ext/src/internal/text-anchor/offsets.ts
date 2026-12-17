/**
 * Conversions between Web Annotation offsets (Unicode code points) and
 * JavaScript string indices (UTF-16 code units).
 */

/** The UTF-16 index of code point `offset`, or `-1` past the end. */
export const indexOfCodePoint = (text: string, offset: number): number => {
  let index = 0;
  for (let n = 0; n < offset; n++) {
    if (index >= text.length) return -1;
    index += isHighSurrogateAt(text, index) ? 2 : 1;
  }
  return index <= text.length ? index : -1;
};

/** The code-point offset of UTF-16 index `index` (clamped to the text). */
export const codePointOfIndex = (text: string, index: number): number => {
  const stop = Math.min(index, text.length);
  let offset = 0;
  let i = 0;
  while (i < stop) {
    i += isHighSurrogateAt(text, i) ? 2 : 1;
    offset++;
  }
  return offset;
};

/** The number of code points in `text`. */
export const codePointLength = (text: string): number => codePointOfIndex(text, text.length);

/** `index` moved back off the low half of a surrogate pair. */
export const floorBoundary = (text: string, index: number): number =>
  index > 0 &&
  index < text.length &&
  isLowSurrogateAt(text, index) &&
  isHighSurrogateAt(text, index - 1)
    ? index - 1
    : index;

/** `index` moved forward off the low half of a surrogate pair. */
export const ceilBoundary = (text: string, index: number): number =>
  index > 0 &&
  index < text.length &&
  isLowSurrogateAt(text, index) &&
  isHighSurrogateAt(text, index - 1)
    ? index + 1
    : index;

const isHighSurrogateAt = (text: string, i: number): boolean => {
  const c = text.charCodeAt(i);
  if (c < 0xd800 || c > 0xdbff || i + 1 >= text.length) return false;
  const d = text.charCodeAt(i + 1);
  return d >= 0xdc00 && d <= 0xdfff;
};

const isLowSurrogateAt = (text: string, i: number): boolean => {
  const c = text.charCodeAt(i);
  return c >= 0xdc00 && c <= 0xdfff;
};
