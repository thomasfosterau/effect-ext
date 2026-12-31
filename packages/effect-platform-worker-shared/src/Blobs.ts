/**
 * Blobs as scoped object URLs and byte streams. An object URL keeps its blob
 * in memory until it is revoked, so {@link objectUrl} revokes it when its
 * scope closes; {@link stream} and {@link fromStream} convert between a
 * `Blob` and a `Stream` of bytes.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { FileReadError } from "effect/ui/html/HtmlFiles";
import { unshared } from "./internal/bytes.ts";

/**
 * The slice of `URL` that makes and revokes object URLs.
 *
 * @since 0.15.0
 * @category models
 */
export interface ObjectUrlsLike {
  createObjectURL(source: Blob | MediaSource): string;
  revokeObjectURL(url: string): void;
}

/**
 * An object URL for `source`, revoked when the scope closes: keep the scope
 * open for as long as an `<img>`, a `<video>` or a download reads it. `urls`
 * replaces the ambient `URL`, for a test. A service worker has no object
 * URLs, so calling this there is a defect.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Blobs } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const program = Effect.scoped(
 *   Effect.map(Blobs.objectUrl(new Blob(["hi"])), (url) => url.startsWith("blob:")),
 * )
 * Effect.runPromise(program).then(console.log) // true
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const objectUrl = (
  source: Blob | MediaSource,
  urls: ObjectUrlsLike = URL,
): Effect.Effect<string, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => urls.createObjectURL(source)),
    (url) => Effect.sync(() => urls.revokeObjectURL(url)),
  );

const onError = (cause: unknown) => new FileReadError({ cause });

/**
 * How {@link stream} reads.
 *
 * - `chunkSize` — bytes in each chunk (the last may be shorter); the
 *   platform chooses when it is left out.
 *
 * @since 0.15.0
 * @category models
 */
export interface StreamOptions {
  readonly chunkSize?: number;
}

/**
 * A blob's bytes, read as they are pulled. Fails with `effect/ui/html`'s
 * `FileReadError`, as `HtmlFiles.readAsBytes` does, when a `File` was deleted
 * or changed after the user chose it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Blobs } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const chunks = Stream.runCollect(Blobs.stream(new Blob(["hello"]), { chunkSize: 2 }))
 * Effect.runPromise(chunks).then((all) => console.log(all.map((chunk) => chunk.length))) // [2, 2, 1]
 * ```
 *
 * @since 0.15.0
 * @category streams
 */
export const stream = (
  blob: Blob,
  options: StreamOptions = {},
): Stream.Stream<Uint8Array, FileReadError> => {
  if (options.chunkSize === undefined) {
    return Stream.fromReadableStream({ evaluate: () => blob.stream(), onError });
  }
  const size = Math.max(1, Math.trunc(options.chunkSize));
  return Stream.range(0, Math.ceil(blob.size / size) - 1).pipe(
    Stream.mapEffect((index) =>
      Effect.tryPromise({
        try: () => blob.slice(index * size, (index + 1) * size).arrayBuffer(),
        catch: onError,
      }),
    ),
    Stream.map((buffer) => new Uint8Array(buffer)),
  );
};

/**
 * Collects a byte stream into a `Blob` of media type `type` (none when left
 * out).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Blobs } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const blob = Blobs.fromStream(Stream.encodeText(Stream.make("a,b\n", "1,2\n")), "text/csv")
 * Effect.runPromise(blob).then(({ size, type }) => console.log(size, type)) // 8 text/csv
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const fromStream = <E, R>(
  self: Stream.Stream<Uint8Array, E, R>,
  type = "",
): Effect.Effect<Blob, E, R> =>
  Effect.map(Stream.runCollect(self), (chunks) => new Blob(Array.map(chunks, unshared), { type }));
