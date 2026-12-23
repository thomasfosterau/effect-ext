/** `Compression` where the engine's own streams are missing, old or failing. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Compression from "@thomasfosterau/effect-platform-worker-shared/Compression";
import { installGlobals } from "./globals.ts";

/** An engine whose streams refuse `deflate-raw`, as Chromium's did before 103, and break on gzip. */
class OldCompressionStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(format: string) {
    if (format === "deflate-raw") throw new TypeError("Unsupported compression format");
    super({
      transform: (_, controller) =>
        controller.error(new DOMException("out of memory", "QuotaExceededError")),
    });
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

  it.effect("fails Failed for any other fault, with its cause", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Stream.runDrain(Compression.compress("gzip")(Stream.make(new Uint8Array([1])))),
      );
      expect([error.reason, error.message]).toStrictEqual(["Failed", "gzip: Failed"]);
      expect(error.cause).toMatchObject({ name: "QuotaExceededError" });
    }),
  );
});
