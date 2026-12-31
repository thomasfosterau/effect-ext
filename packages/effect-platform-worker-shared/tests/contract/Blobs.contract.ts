/** What `Blobs` promises over the platform's `Blob` and `URL`: under Node, and in each browser. */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Blobs from "@thomasfosterau/effect-platform-worker-shared/Blobs";

const fetchText = (url: string) =>
  HttpClient.get(url).pipe(
    Effect.flatMap((response) => response.text),
    Effect.provide(FetchHttpClient.layer),
    Effect.mapError(() => "unreachable" as const),
  );

/** Registers the `Blobs` contract cases. */
export const blobsContract = (label: string): void => {
  describe(`Blobs contract (${label})`, () => {
    it.live("an object URL reads the blob until its scope closes", () =>
      Effect.gen(function* () {
        const url = yield* Effect.scoped(
          Effect.gen(function* () {
            const open = yield* Blobs.objectUrl(new Blob(["hello"]));
            expect(yield* fetchText(open)).toBe("hello");

            return open;
          }),
        );
        expect(yield* Effect.flip(fetchText(url))).toBe("unreachable");
      }),
    );

    it.live("streams a blob's bytes, in chunks of a size when asked", () =>
      Effect.gen(function* () {
        const blob = new Blob(["héllo"]);
        const sizes = yield* Stream.runCollect(Blobs.stream(blob, { chunkSize: 4 }));
        expect(Array.map(sizes, (chunk) => chunk.length)).toStrictEqual([4, 2]);
        expect(yield* Blobs.stream(blob).pipe(Stream.decodeText(), Stream.mkString)).toBe("héllo");
        expect(yield* Stream.runCollect(Blobs.stream(new Blob([]), { chunkSize: 4 }))).toHaveLength(
          0,
        );
      }),
    );

    it.live("collects a stream into a typed blob", () =>
      Effect.gen(function* () {
        const blob = yield* Blobs.fromStream(
          Stream.encodeText(Stream.make("a,b\n", "1,2\n")),
          "text/csv",
        );
        expect([blob.type, blob.size]).toStrictEqual(["text/csv", 8]);
        expect(yield* Blobs.stream(blob).pipe(Stream.decodeText(), Stream.mkString)).toBe(
          "a,b\n1,2\n",
        );
      }),
    );
  });
};
