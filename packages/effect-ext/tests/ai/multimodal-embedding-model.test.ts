/**
 * What `MultimodalEmbeddingModel.make` checks before the provider is called,
 * and what it hands the provider.
 *
 * @module tests/ai/multimodal-embedding-model
 */

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as MultimodalEmbeddingModel from "@thomasfosterau/effect-ext/MultimodalEmbeddingModel";
import { MediaType } from "@thomasfosterau/effect-ext/Mime";

const { image, text, video } = MultimodalEmbeddingModel;

const limits: MultimodalEmbeddingModel.Accepts = {
  image: {
    mediaTypes: [
      MediaType.MediaType.make("image/png"),
      MediaType.MediaType.make("image/jpeg"),
      MediaType.MediaType.make("image/gif"),
      MediaType.MediaType.make("image/webp"),
    ],
    acceptsUrls: true,
    maxBytes: 64,
    maxPixels: 100,
  },
};

const bytes = (binary: string): Uint8Array => Uint8Array.from(binary, (byte) => byte.charCodeAt(0));

const png = (width: number, height: number) =>
  bytes(
    `\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0${String.fromCharCode(width)}\0\0\0${String.fromCharCode(height)}`,
  );

/** Embeds with a provider that records what it is given, and answers one vector an input. */
const run = (
  options: MultimodalEmbeddingModel.EmbedOptions,
  accepts: MultimodalEmbeddingModel.Accepts = limits,
  results: (count: number) => ReadonlyArray<ReadonlyArray<number>> = (count) =>
    Array.makeBy(count, (index) => [index]),
) => {
  const calls: Array<MultimodalEmbeddingModel.ProviderOptions> = [];
  return Effect.gen(function* () {
    const model = yield* MultimodalEmbeddingModel.make({
      accepts,
      embed: (request) =>
        Effect.sync(() => {
          calls.push(request);
          return { results: results(request.inputs.length), usage: { inputTokens: 7 } };
        }),
    });
    const outcome = yield* Effect.result(model.embed(options));

    return { calls, outcome };
  });
};

const pixelsOf = (data: Uint8Array, mediaType: MediaType.MediaType) =>
  Effect.map(
    run(
      { inputs: [[image(data, mediaType)]] },
      { image: { mediaTypes: [mediaType], acceptsUrls: false } },
    ),
    ({ calls }) =>
      Option.flatMap(Array.head(calls[0]?.inputs[0] ?? []), (part) =>
        Predicate.isTagged(part, "Image") ? part.pixels : Option.none(),
      ),
  );

const REFUSED: ReadonlyArray<
  readonly [parts: ReadonlyArray<MultimodalEmbeddingModel.ContentPart>, message: string]
> = [
  [[], "Input 1 has no parts"],
  [[video(png(1, 1), MediaType.MediaType.make("video/mp4"))], "does not accept videos"],
  [[image(png(1, 1), MediaType.MediaType.make("image/tiff"))], "does not accept image/tiff images"],
  [[image(new Uint8Array(65), MediaType.MediaType.make("image/png"))], "65 bytes, over"],
  [
    [image(png(11, 10), MediaType.MediaType.make("image/png"))],
    "more than this model's 100 pixels",
  ],
  [[image(new URL("data:image/png"), MediaType.MediaType.make("image/png"))], "could not be read"],
  [[image(new URL("file:///a.png"), MediaType.MediaType.make("image/png"))], "file: URL"],
];

/** Headers of 2 by 3 pixel images. */
const HEADERS: ReadonlyArray<
  readonly [format: string, mediaType: MediaType.MediaType, data: Uint8Array]
> = [
  ["PNG", MediaType.MediaType.make("image/png"), png(2, 3)],
  ["GIF", MediaType.MediaType.make("image/gif"), bytes("GIF89a\x02\0\x03\0")],
  [
    "JPEG, past padding and other segments",
    MediaType.MediaType.make("image/jpeg"),
    bytes("\xff\xd8\xff\xe0\0\x04\0\0\xff\xff\xc2\0\x11\x08\0\x03\0\x02\0\0"),
  ],
  [
    "lossy WebP",
    MediaType.MediaType.make("image/webp"),
    bytes("RIFF\0\0\0\0WEBPVP8 \0\0\0\0\0\0\0\x9d\x01\x2a\x02\0\x03\0"),
  ],
  [
    "lossless WebP",
    MediaType.MediaType.make("image/webp"),
    // 14 bits of width less one, then 14 of height less one.
    bytes("RIFF\0\0\0\0WEBPVP8L\0\0\0\0\x2f\x01\x80\0\0\0\0\0\0\0"),
  ],
  [
    "extended WebP",
    MediaType.MediaType.make("image/webp"),
    bytes("RIFF\0\0\0\0WEBPVP8X\0\0\0\0\0\0\0\0\x01\0\0\x02\0\0"),
  ],
];

describe("MultimodalEmbeddingModel", () => {
  it.effect("gives one vector per input, in order, and the usage", () =>
    Effect.gen(function* () {
      const { calls, outcome } = yield* run({
        inputs: [[text("a")], [text("b"), image(png(2, 3), MediaType.MediaType.make("image/png"))]],
        inputType: "query",
      });
      const response = yield* Effect.fromResult(outcome);

      expect(response.embeddings.map(({ vector }) => vector)).toEqual([[0], [1]]);
      expect(response.usage.inputTokens).toBe(7);
      expect(calls[0]?.inputType).toBe("query");
    }),
  );

  it.effect("does not call the provider without inputs", () =>
    Effect.gen(function* () {
      const { calls, outcome } = yield* run({ inputs: [] });
      const response = yield* Effect.fromResult(outcome);

      expect(response.embeddings).toEqual([]);
      expect(calls).toEqual([]);
    }),
  );

  it.effect("normalises the media type and reads a data: URL", () =>
    Effect.gen(function* () {
      const file = png(2, 3);
      const url = new URL(`data:image/png;base64,${Base64.encode(file)}`);
      const { calls } = yield* run({
        inputs: [[image(url, MediaType.MediaType.make("image/png;q=1"))]],
      });

      expect(calls[0]?.inputs).toEqual([
        [{ _tag: "Image", data: file, mediaType: "image/png", pixels: Option.some(6) }],
      ]);
    }),
  );

  it.effect("gives the provider a video's bytes and media type, with no pixel count", () =>
    Effect.gen(function* () {
      const data = new Uint8Array([1, 2, 3]);
      const { calls } = yield* run(
        { inputs: [[video(data, MediaType.MediaType.make("video/mp4;codecs=avc1"))]] },
        {
          ...limits,
          video: { mediaTypes: [MediaType.MediaType.make("video/mp4")], acceptsUrls: false },
        },
      );

      expect(calls[0]?.inputs).toEqual([[{ _tag: "Video", data, mediaType: "video/mp4" }]]);
    }),
  );

  it.effect("refuses what it cannot embed before the provider is called", () =>
    Effect.forEach(
      REFUSED,
      ([parts, message]) =>
        Effect.gen(function* () {
          const { calls, outcome } = yield* run({ inputs: [[text("fine")], parts] });
          const error = yield* Effect.flip(Effect.fromResult(outcome));

          expect(error.reason._tag).toBe("InvalidUserInputError");
          expect(error.message).toContain(`Input 1`);
          expect(error.message).toContain(message);
          expect(calls).toEqual([]);
        }),
      { concurrency: 1 },
    ),
  );

  it.effect("refuses a URL when the provider fetches none", () =>
    Effect.gen(function* () {
      const { calls, outcome } = yield* run(
        {
          inputs: [
            [image(new URL("https://example.com/a.png"), MediaType.MediaType.make("image/png"))],
          ],
        },
        { image: { mediaTypes: [MediaType.MediaType.make("image/png")], acceptsUrls: false } },
      );
      const error = yield* Effect.flip(Effect.fromResult(outcome));

      expect(error.message).toContain("pass the image's bytes");
      expect(calls).toEqual([]);
    }),
  );

  it.effect("fails when the provider returns another number of vectors", () =>
    Effect.gen(function* () {
      const { outcome } = yield* run({ inputs: [[text("a")]] }, limits, () => []);
      const error = yield* Effect.flip(Effect.fromResult(outcome));

      expect(error.reason._tag).toBe("InvalidOutputError");
    }),
  );

  it.effect("counts an image's pixels from its header", () =>
    Effect.forEach(
      HEADERS,
      ([format, mediaType, data]) =>
        Effect.map(pixelsOf(data, mediaType), (pixels) =>
          expect(pixels, format).toEqual(Option.some(6)),
        ),
      { concurrency: 1 },
    ),
  );

  it.effect("leaves the pixels of an unreadable image unknown", () =>
    Effect.gen(function* () {
      expect(
        yield* pixelsOf(
          bytes("\xff\xd8\xff\xe0\0\x04\0\0"),
          MediaType.MediaType.make("image/jpeg"),
        ),
      ).toEqual(Option.none());
    }),
  );
});
