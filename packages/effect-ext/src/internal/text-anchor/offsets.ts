/**
 * Conversions between Web Annotation offsets (Unicode code points) and
 * JavaScript string indices (UTF-16 code units).
 */

/** The UTF-16 index of code point `offset`, or `-1` past the end. */
export const indexOfCodePoint = (text: string, offset: number): number => {
  let index = 0;
  for (let count = 0; count < offset; count++) {
    if (index >= text.length) return -1;
    index += isHighSurrogateAt(text, index) ? 2 : 1;
  }
  return index <= text.length ? index : -1;
};

/** The code-point offset of UTF-16 index `index` (clamped to the text). */
export const codePointOfIndex = (text: string, index: number): number => {
  const stop = Math.min(index, text.length);
  let offset = 0;
  let position = 0;
  while (position < stop) {
    position += isHighSurrogateAt(text, position) ? 2 : 1;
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

const isHighSurrogateAt = (text: string, index: number): boolean => {
  const firstCode = text.charCodeAt(index);
  if (firstCode < 0xd800 || firstCode > 0xdbff || index + 1 >= text.length) return false;
  const secondCode = text.charCodeAt(index + 1);
  return secondCode >= 0xdc00 && secondCode <= 0xdfff;
};

const isLowSurrogateAt = (text: string, index: number): boolean => {
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff;
};
