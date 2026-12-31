/**
 * The Compression Streams API as stream transforms: gzip and deflate over a
 * byte stream, in a window and every worker (and Node). Chunks go through
 * one at a time as the consumer pulls, so a large file is never held whole.
 *
 * @since 0.15.0
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { unshared } from "./internal/bytes.ts";
import { ambient, reasonOf } from "./PlatformAdapter.ts";

/**
 * A compression format: `"gzip"` (RFC 1952), `"deflate"` (zlib-wrapped, RFC
 * 1950, what HTTP calls `deflate`), or `"deflate-raw"` (RFC 1951, as in a zip
 * entry).
 *
 * @since 0.15.0
 * @category models
 */
export type Format = "gzip" | "deflate" | "deflate-raw";

/**
 * Why a compression or decompression failed.
 *
 * - `Unsupported` — the context has no Compression Streams, or not this
 *   format.
 * - `Corrupt` — the bytes to decompress are not in the format, are cut
 *   short, or go on after its end.
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type CompressionErrorReason = "Unsupported" | "Corrupt" | "Failed";

/**
 * A compression or decompression that failed: `format` is the one asked for.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Compression } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const program = Stream.make(new Uint8Array([1, 2, 3])).pipe(
 *   Compression.decompress("gzip"),
 *   Stream.runDrain,
 *   Effect.flip,
 * )
 * Effect.runPromise(program).then((error) => console.log(error.reason)) // "Corrupt"
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class CompressionError extends Schema.TaggedError<
  CompressionError,
  { readonly brand: unique symbol }
>()("CompressionError", {
  format: Schema.String,
  reason: Schema.Literals(["Unsupported", "Corrupt", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const failure =
  (format: Format) =>
  (reason: CompressionErrorReason, cause: unknown): CompressionError =>
    new CompressionError({ format, reason, cause, message: `${format}: ${reason}` });

/** The slice of a `CompressionStream` or `DecompressionStream` used here. */
interface TransformLike {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<BufferSource>;
}

/** Pulls `self` through the transform `open` makes when the stream starts. */
const through =
  (
    format: Format,
    open: () => TransformLike,
    typeError: CompressionErrorReason,
  ): (<E, R>(
    self: Stream.Stream<Uint8Array, E, R>,
  ) => Stream.Stream<Uint8Array, E | CompressionError, R>) =>
  (self) => {
    const fail = failure(format);
    const onError = (cause: unknown) =>
      fail(reasonOf(cause, { TypeError: typeError }, "Failed"), cause);
    return Stream.unwrap(
      Effect.gen(function* () {
        const transform = yield* Effect.try({
          try: open,
          catch: (cause) => fail("Unsupported", cause),
        });
        const writer = transform.writable.getWriter();
        // A call on a stream that has already failed rejects with a generic
        // `TypeError`; `closed` rejects with the fault itself.
        const attempt = (run: () => Promise<void>) =>
          Effect.tryPromise({ try: () => run().catch(() => writer.closed), catch: onError });
        yield* Effect.addFinalizer(() => Effect.ignore(attempt(() => writer.abort())));

        const feed = Effect.andThen(
          Stream.runForEach(self, (chunk) => attempt(() => writer.write(unshared(chunk)))),
          attempt(() => writer.close()),
        );
        return Stream.merge(
          Stream.fromReadableStream({ evaluate: () => transform.readable, onError }),
          Stream.fromEffectDrain(feed),
        );
      }),
    );
  };

/**
 * Compresses a byte stream. Fails `Unsupported`, before it pulls anything,
 * where the context lacks the format.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Compression } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const program = Stream.make("hello ", "hello ", "hello").pipe(
 *   Stream.encodeText,
 *   Compression.compress("gzip"),
 *   Compression.decompress("gzip"),
 *   Stream.decodeText(),
 *   Stream.mkString,
 * )
 * Effect.runPromise(program).then(console.log) // "hello hello hello"
 * ```
 *
 * @since 0.15.0
 * @category transforms
 */
export const compress = (
  format: Format,
): (<E, R>(
  self: Stream.Stream<Uint8Array, E, R>,
) => Stream.Stream<Uint8Array, E | CompressionError, R>) =>
  through(format, () => new CompressionStream(format), "Failed");

/**
 * Decompresses a byte stream. Bytes that are not in `format`, or that end
 * early, fail `Corrupt` after whatever came out before the fault. A gzip
 * stream is one member: bytes after it, such as the next record of a
 * `.warc.gz`, are `Corrupt` too, so split those first.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Compression } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const program = Stream.make(new Uint8Array([1, 2, 3])).pipe(
 *   Compression.compress("deflate"),
 *   Compression.decompress("deflate"),
 *   Stream.mkUint8Array,
 * )
 * Effect.runPromise(program).then(console.log) // Uint8Array [1, 2, 3]
 * ```
 *
 * @since 0.15.0
 * @category transforms
 */
export const decompress = (
  format: Format,
): (<E, R>(
  self: Stream.Stream<Uint8Array, E, R>,
) => Stream.Stream<Uint8Array, E | CompressionError, R>) =>
  through(format, () => new DecompressionStream(format), "Corrupt");

/**
 * Whether the context both compresses and decompresses `format`, which may
 * be one {@link Format} does not name yet (`"brotli"`).
 *
 * @example
 * ```ts
 * import { Compression } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * console.log(Compression.supported("gzip")) // true
 * console.log(Compression.supported("lzma")) // false
 * ```
 *
 * @since 0.15.0
 * @category guards
 */
export const supported = (format: string): boolean =>
  Option.isSome(
    ambient((global) => [
      Reflect.construct(global.CompressionStream, [format]),
      Reflect.construct(global.DecompressionStream, [format]),
    ]),
  );
