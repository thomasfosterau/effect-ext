/** `Blobs` over doubles: revocation, a file that cannot be read, and shared memory. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Blobs from "@thomasfosterau/effect-platform-worker-shared/Blobs";

/** A `File` deleted after the user chose it. */
class DeletedFile extends Blob {
  readonly fault = new DOMException("gone", "NotFoundError");
  override slice(): Blob {
    return this;
  }
  override arrayBuffer(): Promise<ArrayBuffer> {
    return Promise.reject(this.fault);
  }
  override stream(): ReadableStream<Uint8Array<ArrayBuffer>> {
    return new ReadableStream({ start: (controller) => controller.error(this.fault) });
  }
}

describe("Blobs", () => {
  it.effect("objectUrl revokes the URL when the scope closes, even on failure", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const urls = {
        createObjectURL: (blob: Blob) => `blob:${blob.type}`,
        revokeObjectURL: (url: string) => void calls.push(url),
      };
      const error = yield* Effect.flip(
        Effect.scoped(
          Effect.andThen(
            Blobs.objectUrl(new Blob([], { type: "image/png" }), urls),
            Effect.failSync(() => [...calls]),
          ),
        ),
      );
      expect([error, calls]).toStrictEqual([[], ["blob:image/png"]]);
    }),
  );

  it.effect("stream fails FileReadError for a file that cannot be read", () =>
    Effect.gen(function* () {
      const file = new DeletedFile(["hello"]);
      const whole = yield* Effect.flip(Stream.runDrain(Blobs.stream(file)));
      const chunked = yield* Effect.flip(Stream.runDrain(Blobs.stream(file, { chunkSize: 2 })));
      expect([whole.cause, chunked.cause]).toStrictEqual([file.fault, file.fault]);
    }),
  );

  it.effect("fromStream takes chunks over shared memory, and views into a larger buffer", () =>
    Effect.gen(function* () {
      const shared = new Uint8Array(new SharedArrayBuffer(2));
      shared.set([1, 2]);
      const view = new Uint8Array([0, 3, 4, 0]).subarray(1, 3);
      const blob = yield* Blobs.fromStream(Stream.make(shared, view));
      expect(yield* Stream.mkUint8Array(Blobs.stream(blob))).toStrictEqual(
        new Uint8Array([1, 2, 3, 4]),
      );
    }),
  );
});
