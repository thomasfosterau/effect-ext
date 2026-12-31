/**
 * An image's pixel dimensions, read from its header alone, for the formats the
 * embedding APIs take. Not part of the public API.
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";

/** Width times height, or `None` when the header is cut short or not one of these formats. */
type ReadPixels = (view: DataView) => Option.Option<number>;

const ascii = (view: DataView, offset: number, text: string): boolean =>
  offset + text.length <= view.byteLength &&
  globalThis.Array.from(text).every(
    (character, index) => view.getUint8(offset + index) === character.charCodeAt(0),
  );

const area = (width: number, height: number): Option.Option<number> =>
  width > 0 && height > 0 ? Option.some(width * height) : Option.none();

const png: ReadPixels = (view) =>
  ascii(view, 1, "PNG\r\n") && ascii(view, 12, "IHDR") && view.byteLength >= 24
    ? area(view.getUint32(16), view.getUint32(20))
    : Option.none();

const gif: ReadPixels = (view) =>
  ascii(view, 0, "GIF8") && view.byteLength >= 10
    ? area(view.getUint16(6, true), view.getUint16(8, true))
    : Option.none();

const uint24 = (view: DataView, offset: number): number =>
  view.getUint16(offset, true) + view.getUint8(offset + 2) * 0x1_00_00;

/** The three kinds of first chunk: lossy, lossless and extended. */
const webp: ReadPixels = (view) => {
  if (!ascii(view, 0, "RIFF") || !ascii(view, 8, "WEBP") || view.byteLength < 30) {
    return Option.none();
  }
  if (ascii(view, 12, "VP8 ")) {
    return area(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
  }
  if (ascii(view, 12, "VP8L")) {
    const bits = view.getUint32(21, true);
    return area((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  return ascii(view, 12, "VP8X") ? area(uint24(view, 24) + 1, uint24(view, 27) + 1) : Option.none();
};

/** Whether a JPEG marker starts a frame: 0xC0 to 0xCF but for DHT, JPG and DAC. */
const isStartOfFrame = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/**
 * Walks the segments up to the first frame header. A repeated 0xFF is padding
 * before a marker; any other segment gives its own length.
 */
const jpeg: ReadPixels = (view) => {
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return Option.none();
  const segments = Array.unfold(2, (offset) => {
    if (offset + 9 > view.byteLength || view.getUint8(offset) !== 0xff) return Option.none();
    const marker = view.getUint8(offset + 1);
    return isStartOfFrame(marker)
      ? Option.some([
          area(view.getUint16(offset + 7), view.getUint16(offset + 5)),
          view.byteLength,
        ] as const)
      : Option.some([
          Option.none<number>(),
          offset + (marker === 0xff ? 1 : 2 + view.getUint16(offset + 2)),
        ] as const);
  });
  return Option.flatten(Array.last(segments));
};

/** How many pixels a PNG, JPEG, GIF or WebP image has. */
export const imagePixels = (bytes: Uint8Array): Option.Option<number> => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Option.firstSomeOf([png(view), jpeg(view), gif(view), webp(view)]);
};
