/**
 * What `Compression` promises over the platform's Compression Streams: under
 * Node, and in each browser.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Compression from "@thomasfosterau/effect-platform-worker-shared/Compression";

const formats: ReadonlyArray<readonly [Compression.Format]> = [
  ["gzip"],
  ["deflate"],
  ["deflate-raw"],
];

/** Compressible, but long enough to come out in several chunks. */
const PAYLOAD = Uint8Array.from({ length: 200_000 }, (_, index) => (index * index) % 251);

const compressed = (format: Compression.Format) =>
  Stream.mkUint8Array(Compression.compress(format)(Stream.make(PAYLOAD)));

const reasonOf = <E>(self: Stream.Stream<Uint8Array, E>) => Effect.flip(Stream.runDrain(self));

/** Registers the `Compression` contract cases. */
export const compressionContract = (label: string): void => {
  describe(`Compression contract (${label})`, () => {
    it.live.each(formats)("round-trips a long %s stream, smaller in between", ([format]) =>
      Effect.gen(function* () {
        const bytes = yield* compressed(format);
        expect(bytes.length).toBeLessThan(PAYLOAD.length);
        const back = yield* Stream.make(bytes).pipe(
          Compression.decompress(format),
          Stream.mkUint8Array,
        );
        expect(back).toStrictEqual(PAYLOAD);
      }),
    );

    it.live.prop(
      "round-trips any chunking",
      { chunks: Schema.Array(Schema.Uint8Array) },
      ({ chunks }) =>
        Effect.gen(function* () {
          const back = yield* Stream.fromIterable(chunks).pipe(
            Compression.compress("gzip"),
            Compression.decompress("gzip"),
            Stream.mkUint8Array,
          );
          expect(Array.fromIterable(back)).toStrictEqual(Array.flatMap(chunks, Array.fromIterable));
        }),
      { arbitrary: { runs: 25 } },
    );

    it.live("a truncated, foreign or overlong stream fails Corrupt", () =>
      Effect.gen(function* () {
        const bytes = yield* compressed("gzip");
        const inputs = [
          [bytes.slice(0, -6)],
          [new Uint8Array([1, 2, 3, 4])],
          [bytes, new Uint8Array([1, 2, 3])],
        ];
        const errors = yield* Effect.forEach(
          inputs,
          (chunks) => reasonOf(Compression.decompress("gzip")(Stream.fromIterable(chunks))),
          { concurrency: 1 },
        );
        expect(Array.map(errors, (error) => error.reason)).toStrictEqual([
          "Corrupt",
          "Corrupt",
          "Corrupt",
        ]);
      }),
    );

    it.live("fails with the input's own error", () =>
      Effect.gen(function* () {
        const input = Stream.concat(Stream.make(PAYLOAD), Stream.fail("upstream" as const));
        expect(yield* reasonOf(Compression.compress("gzip")(input))).toBe("upstream");
      }),
    );

    it.live("releases the input when the consumer stops early", () =>
      Effect.gen(function* () {
        const state = { released: false };
        const input = Stream.ensuring(
          Stream.forever(Stream.make(PAYLOAD)),
          Effect.sync(() => {
            state.released = true;
          }),
        );
        yield* Stream.runHead(Compression.compress("deflate")(input));
        expect(state.released).toBe(true);
      }),
    );

    it.live("supported knows the three formats and refuses others", () =>
      Effect.sync(() => {
        expect(Array.map(formats, ([format]) => Compression.supported(format))).toStrictEqual([
          true,
          true,
          true,
        ]);
        expect(Compression.supported("lzma")).toBe(false);
      }),
    );
  });
};
