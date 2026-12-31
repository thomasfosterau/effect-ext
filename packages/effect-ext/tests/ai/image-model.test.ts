/**
 * Unit tests for the `ImageModel` abstraction (`src/ImageModel.ts`). The
 * provider is stubbed at the `make` seam.
 *
 * @module tests/unit/image-model
 */

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { AiError } from "effect/ai";
import {
  ImagePart,
  make,
  type ProviderOptions,
  type ProviderResponse,
  type Service,
} from "@thomasfosterau/effect-ext/ImageModel";
import { expectFailureInstanceOf } from "./helpers/effect";
import { MediaType } from "@thomasfosterau/effect-ext/Mime";

const noUsage = { inputTokens: undefined } as const;

const expectAiError = <A, R>(program: Effect.Effect<A, AiError.AiError, R>) =>
  Effect.map(expectFailureInstanceOf(program, AiError.AiError), (failure) => failure.message);

const makeStub = (
  behaviour:
    | { readonly respond: (options: ProviderOptions) => ProviderResponse }
    | { readonly fail: true },
): Effect.Effect<{ readonly model: Service; readonly calls: ProviderOptions[] }> =>
  Effect.gen(function* () {
    const calls: ProviderOptions[] = [];
    const model = yield* make({
      generate: (options) =>
        Effect.gen(function* () {
          if ("fail" in behaviour) {
            return yield* AiError.make({
              module: "test",
              method: "generate",
              reason: new AiError.UnknownError({ description: "stubbed failure" }),
            });
          }

          calls.push(options);
          return behaviour.respond(options);
        }),
    });

    return { model, calls };
  });

describe("ImageModel", () => {
  it.effect("returns image parts (base64 and bytes) with usage; passes options through", () =>
    Effect.gen(function* () {
      const bytes = new Uint8Array([9, 9]);
      const { response, calls } = yield* Effect.gen(function* () {
        const { model, calls: stubCalls } = yield* makeStub({
          respond: () => ({
            images: [
              { data: "aGVsbG8=", mediaType: MediaType.MediaType.make("image/png") },
              { data: bytes, mediaType: MediaType.MediaType.make("image/jpeg") },
            ],
            usage: { inputTokens: 3 },
          }),
        });
        const result = yield* model.generate({ prompt: "a cat", size: "512x512", count: 2 });

        return { response: result, calls: stubCalls };
      });

      expect(response.images).toEqual([
        new ImagePart({ data: "aGVsbG8=", mediaType: MediaType.MediaType.make("image/png") }),
        new ImagePart({ data: bytes, mediaType: MediaType.MediaType.make("image/jpeg") }),
      ]);
      expect(response.usage.inputTokens).toStrictEqual(3);
      expect(calls).toEqual([{ prompt: "a cat", size: "512x512", count: 2 }]);
    }),
  );

  it.effect("fails with AiError when the provider returns no images", () =>
    Effect.gen(function* () {
      const message = yield* expectAiError(
        Effect.gen(function* () {
          const { model } = yield* makeStub({
            respond: () => ({ images: [], usage: noUsage }),
          });
          return yield* model.generate({ prompt: "empty" });
        }),
      );

      expect(message).toContain("no images");
    }),
  );

  it.effect("fails with AiError when the provider returns more images than requested", () =>
    Effect.gen(function* () {
      const message = yield* expectAiError(
        Effect.gen(function* () {
          const { model } = yield* makeStub({
            respond: () => ({
              images: [
                { data: "a", mediaType: MediaType.MediaType.make("image/png") },
                { data: "b", mediaType: MediaType.MediaType.make("image/png") },
              ],
              usage: noUsage,
            }),
          });
          return yield* model.generate({ prompt: "two", count: 1 });
        }),
      );

      expect(message).toContain("at most 1");
    }),
  );

  it.effect("propagates provider failures as AiError", () =>
    Effect.gen(function* () {
      const message = yield* expectAiError(
        Effect.gen(function* () {
          const { model } = yield* makeStub({ fail: true });
          return yield* model.generate({ prompt: "x" });
        }),
      );

      expect(message).toContain("stubbed failure");
    }),
  );
});
