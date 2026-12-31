/** Compression over whole byte arrays, on the platform's streams, with a bound on what comes out. */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

/** Bytes that are not what their format says, or that grew past the bound. */
export class BytesError extends Schema.TaggedError<BytesError, { readonly brand: unique symbol }>()(
  "BytesError",
  { reason: Schema.Literals(["TooLarge", "MalformedFile"]), message: Schema.String },
) {}

export const concat = (parts: ReadonlyArray<Uint8Array>): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(Array.reduce(parts, 0, (size, part) => size + part.byteLength));
  Array.reduce(parts, 0, (at, part) => {
    out.set(part, at);
    return at + part.byteLength;
  });
  return out;
};

const pipe = (
  bytes: Uint8Array,
  transform: () => ReadableWritablePair<Uint8Array, Uint8Array<ArrayBuffer>>,
): Stream.Stream<Uint8Array, BytesError> =>
  Stream.fromReadableStream({
    evaluate: () => new Blob([Uint8Array.from(bytes)]).stream().pipeThrough(transform()),
    onError: () =>
      new BytesError({ reason: "MalformedFile", message: "The compressed data is corrupt" }),
  });

/** One gzip member. */
export const gzip = (bytes: Uint8Array): Effect.Effect<Uint8Array<ArrayBuffer>, BytesError> =>
  Effect.map(Stream.runCollect(pipe(bytes, () => new CompressionStream("gzip"))), concat);

/** Decompresses, reading no further once `limit` bytes have come out. */
export const decompress = (
  bytes: Uint8Array,
  format: "gzip" | "deflate-raw",
  limit: number,
): Effect.Effect<Uint8Array<ArrayBuffer>, BytesError> =>
  pipe(bytes, () => new DecompressionStream(format)).pipe(
    Stream.mapAccumEffect(
      () => 0,
      (size, chunk) =>
        size + chunk.byteLength > limit
          ? Effect.fail(
              new BytesError({
                reason: "TooLarge",
                message: `More than ${limit} bytes uncompressed`,
              }),
            )
          : Effect.succeed([size + chunk.byteLength, [chunk]] as const),
    ),
    Stream.runCollect,
    Effect.map(concat),
  );
