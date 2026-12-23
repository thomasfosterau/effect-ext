/**
 * `chunk` over an unshared buffer, as the platform's `BufferSource` wants it:
 * a view of the same memory, or a copy where that memory is a
 * `SharedArrayBuffer`.
 */
export const unshared = (chunk: Uint8Array): Uint8Array<ArrayBuffer> =>
  chunk.buffer instanceof ArrayBuffer
    ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    : new Uint8Array(chunk);
