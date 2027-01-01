/**
 * `MistralDocumentParseModel` — the Mistral implementation of
 * `@thomasfosterau/effect-ext`'s `DocumentParseModel` service, over
 * `/v1/ocr` (via {@link MistralClient}).
 *
 * It parses PDFs, office documents and images page by page, takes a selection
 * of pages, and can return the images on each, and where its text is: a
 * position for each block and a confidence for each word. Mistral's 50 MB
 * limit is checked before the request.
 *
 * @module MistralDocumentParseModel
 *
 * @copyright Thomas Foster
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Number from "effect/Number";
import * as Option from "effect/Option";
import * as AiError from "effect/ai/AiError";
import {
  annotateCurrentSpan,
  fileToImageUrl,
  optionalField,
} from "@thomasfosterau/effect-ext/AiProvider";
import * as DocumentParseModel from "@thomasfosterau/effect-ext/DocumentParseModel";
import { DataUrl, MediaType } from "@thomasfosterau/effect-ext/Mime";
import { MistralClient } from "./MistralClient";
import type * as Wire from "./internal/wire";

/** The model used when none is given: Mistral's alias for its current OCR model. */
export const DEFAULT_MODEL = "mistral-ocr-latest";

/** Configuration for constructing a {@link MistralDocumentParseModel}. */
export interface Options {
  /**
   * The OCR model id.
   *
   * @default "mistral-ocr-latest"
   */
  readonly model?: string;
}

const MAX_BYTES = 50 * 1024 * 1024;

const OPEN_XML = "application/vnd.openxmlformats-officedocument";

/** The file types Mistral lists. It returns the text formats as they are. */
const MEDIA_TYPES = [
  "image/jpeg",
  "image/png",
  "image/avif",
  "image/tiff",
  "image/gif",
  "image/heif",
  "image/heic",
  "image/bmp",
  "image/webp",
  "application/pdf",
  `${OPEN_XML}.wordprocessingml.document`,
  "application/msword",
  "application/vnd.oasis.opendocument.text",
  `${OPEN_XML}.presentationml.presentation`,
  "application/vnd.ms-powerpoint",
  `${OPEN_XML}.spreadsheetml.sheet`,
  "text/csv",
  "application/epub+zip",
  "message/rfc822",
  "text/plain",
  "text/markdown",
  "text/html",
  "application/json",
  "application/yaml",
];

const toWireDocument = (document: DocumentParseModel.Document): Wire.OcrDocument => {
  const url = fileToImageUrl(document);
  return document.mediaType.startsWith("image/")
    ? { type: "image_url", image_url: url }
    : {
        type: "document_url",
        document_url: url,
        ...optionalField("document_name", Option.fromUndefinedOr(document.name)),
      };
};

type WireImage = Wire.OcrResponse["pages"][number]["images"][number];

/** An image's bytes. Mistral sends a `data:` URL, and `None` stands for an image it sent no data for. */
const toImage = (image: WireImage) =>
  Option.match(Option.fromNullishOr(image.image_base64), {
    onNone: () => Effect.succeedNone,
    onSome: (url) =>
      Effect.fromOption(DataUrl.process(url)).pipe(
        Effect.map(({ body, mimeType }) =>
          Option.some({
            id: image.id,
            data: body,
            mediaType: MediaType.essence(MediaType.fromMimeType(mimeType)),
          }),
        ),
        Effect.mapError(() =>
          AiError.make({
            module: "MistralDocumentParseModel",
            method: "parse",
            reason: new AiError.InvalidOutputError({
              description: `Mistral returned image ${image.id} in a form that could not be read`,
            }),
          }),
        ),
      ),
  });

type WirePage = Wire.OcrResponse["pages"][number];

/** `pixels` as a fraction of `size`, kept on the page: a block may run a pixel over its edge. */
const fraction = (pixels: number, size: number): number =>
  Number.clamp(pixels / size, { minimum: 0, maximum: 1 });

/** Where a page's text is, or `None` for a page Mistral gives no size for, such as plain text. */
const toLayout = ({ blocks, confidence_scores, dimensions }: WirePage) =>
  Option.fromNullishOr(dimensions).pipe(
    Option.filter(({ height, width }) => height > 0 && width > 0),
    Option.map(({ height, width }) => ({
      blocks: (blocks ?? []).map((block) => ({
        kind: block.type,
        markdown: block.content ?? "",
        box: {
          left: fraction(block.top_left_x, width),
          top: fraction(block.top_left_y, height),
          right: fraction(block.bottom_right_x, width),
          bottom: fraction(block.bottom_right_y, height),
        },
      })),
      words: confidence_scores?.word_confidence_scores ?? [],
    })),
  );

/**
 * Constructs a `DocumentParseModel` service backed by {@link MistralClient}.
 *
 * @see {@link layer} for providing the service as a `Layer`
 */
export const make = (
  options: Options = {},
): Effect.Effect<DocumentParseModel.Service, never, MistralClient> =>
  Effect.gen(function* () {
    const client = yield* MistralClient;
    const model = options.model ?? DEFAULT_MODEL;
    return yield* DocumentParseModel.make({
      accepts: {
        mediaTypes: MEDIA_TYPES.map((type) => MediaType.MediaType.make(type)),
        acceptsUrls: true,
        selectsPages: true,
        returnsImages: true,
        returnsLayout: true,
        maxBytes: MAX_BYTES,
      },
      parse: ({ document, includeImages, includeLayout, pages }) =>
        Effect.gen(function* () {
          yield* annotateCurrentSpan({
            provider: { name: "mistral_ai" },
            operation: { name: "document_parsing" },
            request: { model },
          });
          const response = yield* client.createOcr({
            model,
            document: toWireDocument(document),
            include_image_base64: includeImages,
            ...(includeLayout && {
              include_blocks: true,
              confidence_scores_granularity: "word" as const,
            }),
            ...optionalField("pages", Option.fromUndefinedOr(pages)),
          });
          const parsed = yield* Effect.forEach(
            response.pages,
            (page) =>
              Effect.map(Effect.forEach(page.images, toImage, { concurrency: 1 }), (found) => ({
                index: page.index,
                markdown: page.markdown,
                images: Array.getSomes(found),
                ...optionalField("layout", includeLayout ? toLayout(page) : Option.none()),
              })),
            { concurrency: 1 },
          );

          return {
            pages: parsed,
            usage: { pages: response.usage_info?.pages_processed ?? undefined },
            metadata: {
              mistral: { ...optionalField("model", Option.fromNullishOr(response.model)) },
            },
          };
        }),
    });
  });

/**
 * Provides {@link MistralDocumentParseModel} as a `DocumentParseModel` layer,
 * drawing {@link MistralClient} from another layer.
 */
export const layer = (
  options: Options = {},
): Layer.Layer<DocumentParseModel.DocumentParseModel, never, MistralClient> =>
  Layer.effect(DocumentParseModel.DocumentParseModel, make(options));
