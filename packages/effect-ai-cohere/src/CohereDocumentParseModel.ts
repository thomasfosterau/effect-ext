/**
 * `CohereDocumentParseModel` — the Cohere implementation of
 * `@thomasfosterau/effect-ext`'s `DocumentParseModel` service, over
 * `/v2/parse` (via {@link CohereClient}).
 *
 * Cohere Parse reads images only: a page of a PDF has to be rendered first.
 * It describes the images on a page but does not return them, and does not
 * select pages.
 *
 * @module CohereDocumentParseModel
 *
 * @copyright Thomas Foster
 */

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  annotateCurrentSpan,
  fileToImageUrl,
  optionalField,
} from "@thomasfosterau/effect-ext/AiProvider";
import * as DocumentParseModel from "@thomasfosterau/effect-ext/DocumentParseModel";
import { MediaType } from "@thomasfosterau/effect-ext/Mime";
import { CohereClient } from "./CohereClient";

/** Cohere's document parsing model. A single constant so rotation is one edit. */
export const PARSE_MODEL = "parse-v5.1";

/** Configuration for constructing a {@link CohereDocumentParseModel}. */
export interface Options {
  /**
   * The parsing model id.
   *
   * @default "parse-v5.1"
   */
  readonly model?: string;
}

const MAX_BYTES = 20_000_000;

/**
 * Constructs a `DocumentParseModel` service backed by {@link CohereClient}.
 *
 * @see {@link layer} for providing the service as a `Layer`
 */
export const make = (
  options: Options = {},
): Effect.Effect<DocumentParseModel.Service, never, CohereClient> =>
  Effect.gen(function* () {
    const client = yield* CohereClient;
    const model = options.model ?? PARSE_MODEL;
    return yield* DocumentParseModel.make({
      accepts: {
        mediaTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"].map((type) =>
          MediaType.MediaType.make(type),
        ),
        acceptsUrls: true,
        selectsPages: false,
        returnsImages: false,
        maxBytes: MAX_BYTES,
      },
      parse: ({ document }) =>
        Effect.gen(function* () {
          yield* annotateCurrentSpan({
            provider: { name: "cohere" },
            operation: { name: "document_parsing" },
            request: { model },
          });
          const response = yield* client.parse({
            model,
            document: { type: "image_url", image_url: fileToImageUrl(document) },
            output_format: "markdown",
          });

          return {
            pages: response.pages.map(({ index, markdown }) => ({
              index,
              markdown: markdown.content,
              images: [],
            })),
            usage: { pages: response.meta?.billed_units?.pages ?? undefined },
            metadata: {
              cohere: {
                ...optionalField("id", Option.fromNullishOr(response.id)),
                // `MAX_TOKENS` when the page was too long to finish.
                ...optionalField(
                  "finishReason",
                  Option.fromNullishOr(response.meta?.finish_reason),
                ),
              },
            },
          };
        }),
    });
  });

/**
 * Provides {@link CohereDocumentParseModel} as a `DocumentParseModel` layer,
 * drawing {@link CohereClient} from another layer.
 */
export const layer = (
  options: Options = {},
): Layer.Layer<DocumentParseModel.DocumentParseModel, never, CohereClient> =>
  Layer.effect(DocumentParseModel.DocumentParseModel, make(options));
