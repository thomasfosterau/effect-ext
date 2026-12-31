/**
 * Indexed loops over bytes for the hot paths of `Str` and `String`: a
 * callback per byte costs far more than the comparison it makes.
 *
 * @internal
 */

export const bytesEqual = (left: Uint8Array, right: Uint8Array): boolean => {
  if (left === right) return true;
  const byteLength = left.byteLength;
  if (byteLength !== right.byteLength) return false;
  for (let index = 0; index < byteLength; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
};

export const compareBytes = (left: Uint8Array, right: Uint8Array): -1 | 0 | 1 => {
  const smallest = Math.min(left.byteLength, right.byteLength);
  for (let index = 0; index < smallest; index++) {
    const xValue = left[index];
    const yValue = right[index];
    if (xValue !== yValue) return xValue < yValue ? -1 : 1;
  }
  return left.byteLength < right.byteLength ? -1 : left.byteLength > right.byteLength ? 1 : 0;
};

/**
 * The longest input {@link decodeWith} decodes without the decoder. Measured on V8,
 * `TextDecoder#decode` costs about the same at every short length, while
 * `String.fromCharCode` with one argument per byte grows with the length
 * and stops winning past about a dozen bytes.
 */
const SHORT_ASCII_MAX = 12;

const fromCharCode = globalThis.String.fromCharCode;

/**
 * `decoder.decode(b)`, without the decoder when `bytes` is at most
 * {@link SHORT_ASCII_MAX} bytes of ASCII (every byte below 0x80), which
 * every UTF-8 decoder maps byte for byte to the same code units.
 */
export const decodeWith = (bytes: Uint8Array, decoder: TextDecoder): string => {
  const byteLength = bytes.byteLength;
  if (byteLength > SHORT_ASCII_MAX) return decoder.decode(bytes);
  let any = 0;
  for (let index = 0; index < byteLength; index++) any |= bytes[index];
  if (any >= 0x80) return decoder.decode(bytes);
  // One call with an argument per byte: building the string a character at a
  // time, or `apply` over the array, costs more than the decoder does.
  switch (byteLength) {
    case 0:
      return "";
    case 1:
      return fromCharCode(bytes[0]);
    case 2:
      return fromCharCode(bytes[0], bytes[1]);
    case 3:
      return fromCharCode(bytes[0], bytes[1], bytes[2]);
    case 4:
      return fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    case 5:
      return fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
    case 6:
      return fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    case 7:
      return fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6]);
    case 8:
      return fromCharCode(
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
      );
    case 9:
      return fromCharCode(
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
      );
    case 10:
      return fromCharCode(
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
        bytes[9],
      );
    case 11:
      return fromCharCode(
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
        bytes[9],
        bytes[10],
      );
    default:
      return fromCharCode(
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
        bytes[9],
        bytes[10],
        bytes[11],
      );
  }
};
