/** `Compression` where the engine's own streams are missing, old or failing. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Compression from "@thomasfosterau/effect-platform-worker-shared/Compression";
import { installGlobals } from "./globals.ts";

const outOfMemory = new DOMException("out of memory", "QuotaExceededError");

/** An engine whose streams refuse `deflate-raw`, as Chromium's did before 103, and break on gzip. */
class OldCompressionStream {
  readonly readable = new ReadableStream<Uint8Array>();
  readonly writable = new WritableStream<Uint8Array>({
    start: (controller) => controller.error(outOfMemory),
  });
  constructor(format: string) {
    if (format === "deflate-raw") throw new TypeError("Unsupported compression format");
  }
}

installGlobals({ CompressionStream: OldCompressionStream, DecompressionStream: undefined });

describe("Compression on an old engine", () => {
  it.effect("fails Unsupported before it pulls the input", () =>
    Effect.gen(function* () {
      const state = { pulled: false };
      const input = Stream.fromEffect(
        Effect.sync(() => {
          state.pulled = true;
          return new Uint8Array([1]);
        }),
      );
      const refused = yield* Effect.flip(
        Stream.runDrain(Compression.compress("deflate-raw")(input)),
      );
      const missing = yield* Effect.flip(Stream.runDrain(Compression.decompress("gzip")(input)));
      expect([refused.reason, missing.reason, state.pulled]).toStrictEqual([
        "Unsupported",
        "Unsupported",
        false,
      ]);
      expect(Compression.supported("gzip")).toBe(false);
    }),
  );

  it.live("fails Failed for any other fault, with its cause, also once the stream is dead", () =>
    Effect.gen(function* () {
      const late = Stream.fromEffectDrain(Effect.sleep("5 millis"));
      const error = yield* Effect.flip(Stream.runDrain(Compression.compress("gzip")(late)));
      expect([error.reason, error.message]).toStrictEqual(["Failed", "gzip: Failed"]);
      expect(error.cause).toBe(outOfMemory);
    }),
  );
});
