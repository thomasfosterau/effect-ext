/**
 * Defines the provider-neutral service for turning a document or an image of
 * one into Markdown.
 *
 * `effect/ai` can hand a file to a language model, but has no service for OCR
 * and document conversion. A `DocumentParseModel` takes a PDF, an office
 * document or an image, and gives its pages as Markdown.
 *
 * The shape mirrors `EmbeddingModel`: providers supply one `parse` function
 * and what they accept through {@link make}, a document is checked against
 * that before the provider is called, and every failure is an `AiError`.
 *
 * **Gotchas**
 *
 * - Pages are counted from 0.
 * - A provider that converts a document as a whole gives it as one page.
 *
 * @since 0.15.0
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { AiError, Response } from "effect/ai";
import { DataUrl } from "./Mime.ts";
import * as MediaType from "./mime/media-type.ts";

/**
 * Brand carried by every `DocumentParseModel` service built with {@link make}.
 *
 * @category type IDs
 *
 * @since 0.15.0
 */
export const TypeId = "~@thomasfosterau/effect-ext/DocumentParseModel";

/**
 * The type of {@link TypeId}.
 *
 * @category type IDs
 *
 * @since 0.15.0
 */
export type TypeId = typeof TypeId;

/**
 * Service tag for document parsing operations.
 *
 * @see {@link make} for constructing the service from a provider
 *
 * @category services
 *
 * @since 0.15.0
 */
export class DocumentParseModel extends Context.Service<DocumentParseModel, Service>()(
  "@thomasfosterau/effect-ext/DocumentParseModel",
) {}

/**
 * What a parse operation used. `pages` is how many pages the provider
 * processed, `undefined` when it does not say.
 *
 * @category models
 *
 * @since 0.15.0
 */
export class ParseUsage extends Schema.Class<ParseUsage, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/DocumentParseModel/ParseUsage",
)({
  pages: Schema.optional(Schema.Finite),
}) {}

/**
 * An image found on a page. The page's Markdown refers to it by `id`.
 *
 * @category models
 *
 * @since 0.15.0
 */
export class ParsedImage extends Schema.Class<ParsedImage, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/DocumentParseModel/ParsedImage",
)({
  id: Schema.String,
  data: Schema.Uint8Array,
  /** IANA media type of the image (e.g. `image/png`). */
  mediaType: MediaType.MediaType,
}) {}

/**
 * A rectangle on a page, in fractions of the page's width and height from its
 * top left corner, so it fits the page at any size.
 *
 * @category models
 *
 * @since 0.19.0
 */
export class PageBox extends Schema.Class<PageBox, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/DocumentParseModel/PageBox",
)({
  left: Schema.Finite,
  top: Schema.Finite,
  right: Schema.Finite,
  bottom: Schema.Finite,
}) {}

/**
 * A part of a page set apart in its layout, such as a paragraph, a heading or
 * a table, and where it is.
 *
 * @category models
 *
 * @since 0.19.0
 */
export class LayoutBlock extends Schema.Class<LayoutBlock, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/DocumentParseModel/LayoutBlock",
)({
  /** The provider's name for the kind of block, such as `title` or `table`. */
  kind: Schema.String,
  markdown: Schema.String,
  box: PageBox,
}) {}

/**
 * A word the provider read, and how sure it is of it.
 *
 * @category models
 *
 * @since 0.19.0
 */
export class LayoutWord extends Schema.Class<LayoutWord, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/DocumentParseModel/LayoutWord",
)({
  text: Schema.String,
  /** From 0 to 1. */
  confidence: Schema.Finite,
}) {}

/**
 * Where the text of a page is, and how well it was read.
 *
 * @category models
 *
 * @since 0.19.0
 */
export class PageLayout extends Schema.Class<PageLayout, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/DocumentParseModel/PageLayout",
)({
  /** In reading order. */
  blocks: Schema.Array(LayoutBlock),
  /** In the order of the page's Markdown. Empty when the provider does not score words. */
  words: Schema.Array(LayoutWord),
}) {}

/**
 * One page of a document.
 *
 * @category models
 *
 * @since 0.15.0
 */
export class ParsedPage extends Schema.Class<ParsedPage, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/DocumentParseModel/ParsedPage",
)({
  /** The page's position in the document, from 0. */
  index: Schema.Int,
  markdown: Schema.String,
  /** Empty unless the call asked for images. */
  images: Schema.Array(ParsedImage),
  /**
   * Only when the call asked for the layout, and the provider could place the
   * page's text: a page it was given as text has no positions.
   */
  layout: Schema.optional(PageLayout),
}) {}

/**
 * Response for a parse request, its pages in document order.
 *
 * @category models
 *
 * @since 0.15.0
 */
export class ParseResponse extends Schema.Class<ParseResponse, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/DocumentParseModel/ParseResponse",
)({
  pages: Schema.Array(ParsedPage),
  usage: ParseUsage,
  /** Provider-specific response metadata (request ids and the like), keyed by provider. */
  metadata: Schema.optional(Response.ProviderMetadata),
}) {}

/**
 * The document to parse: its bytes, or a URL. An `http(s)` URL is for the
 * provider to fetch, and a `data:` URL is read here.
 *
 * @category options
 *
 * @since 0.15.0
 */
export interface Document {
  readonly data: Uint8Array | URL;
  /** The IANA media type, such as `application/pdf`. */
  readonly mediaType: MediaType.MediaType;
  /** The file's name, for a provider that uses one. */
  readonly name?: string;
}

/**
 * Caller-facing input options for a parse request.
 *
 * @category options
 *
 * @since 0.15.0
 */
export interface ParseOptions {
  readonly document: Document;
  /** The pages to parse, counted from 0. Every page when omitted. */
  readonly pages?: ReadonlyArray<number>;
  /** Whether to return the images found on each page. Off by default. */
  readonly includeImages?: boolean;
  /** Whether to return where the text is on each page. Off by default. */
  readonly includeLayout?: boolean;
}

/**
 * Provider input options for parse requests: within what the provider
 * {@link Accepts}, with the media type without parameters.
 * A `URL` is always `http(s)`, and `pages` is sorted without repeats.
 *
 * @category options
 *
 * @since 0.15.0
 */
export interface ProviderOptions {
  readonly document: Document;
  readonly pages?: Array.NonEmptyReadonlyArray<number>;
  readonly includeImages: boolean;
  readonly includeLayout: boolean;
}

/**
 * Provider response contract consumed by {@link make}.
 *
 * @category models
 *
 * @since 0.15.0
 */
export interface ProviderResponse {
  readonly pages: ReadonlyArray<{
    readonly index: number;
    readonly markdown: string;
    readonly images: ReadonlyArray<{
      readonly id: string;
      readonly data: Uint8Array;
      readonly mediaType: MediaType.MediaType;
    }>;
    /** Left out when the page has none, or the call did not ask for it. */
    readonly layout?: {
      readonly blocks: ReadonlyArray<{
        readonly kind: string;
        readonly markdown: string;
        /** In fractions of the page, from its top left corner. */
        readonly box: {
          readonly left: number;
          readonly top: number;
          readonly right: number;
          readonly bottom: number;
        };
      }>;
      readonly words: ReadonlyArray<{ readonly text: string; readonly confidence: number }>;
    };
  }>;
  readonly usage: { readonly pages: number | undefined };
  readonly metadata?: Response.ProviderMetadata | undefined;
}

/**
 * What a provider accepts. A call outside it fails before the provider is
 * called.
 *
 * @category options
 *
 * @since 0.15.0
 */
export interface Accepts {
  /** Accepted media types, without parameters. */
  readonly mediaTypes: ReadonlyArray<MediaType.MediaType>;
  /** Whether the provider fetches `http(s)` URLs itself. */
  readonly acceptsUrls: boolean;
  /** Whether the provider can parse chosen pages only. */
  readonly selectsPages: boolean;
  /** Whether the provider can return the images on a page. */
  readonly returnsImages: boolean;
  /** Whether the provider can return where the text is on a page. It can't when omitted. */
  readonly returnsLayout?: boolean;
  /** The largest document, checked when it is given as bytes. */
  readonly maxBytes?: number;
}

/**
 * Defines the service interface for document parsing operations.
 *
 * @category models
 *
 * @since 0.15.0
 */
export interface Service {
  readonly [TypeId]: TypeId;
  readonly parse: (options: ParseOptions) => Effect.Effect<ParseResponse, AiError.AiError>;
}

const failure = (reason: AiError.AiErrorReason): AiError.AiError =>
  AiError.make({ module: "DocumentParseModel", method: "parse", reason });

const invalidInput = (description: string): AiError.AiError =>
  failure(new AiError.InvalidUserInputError({ description }));

/** A `data:` URL's bytes; any other data as it is. */
const inlineData = (data: Document["data"]): Option.Option<Document["data"]> =>
  data instanceof URL && data.protocol === "data:"
    ? Option.map(DataUrl.process(data), (decoded) => decoded.body)
    : Option.some(data);

const checkDocument = (
  document: Document,
  accepts: Accepts,
): Effect.Effect<Document, AiError.AiError> =>
  Effect.gen(function* () {
    const mediaType = yield* Option.liftPredicate(MediaType.essence(document.mediaType), (found) =>
      accepts.mediaTypes.includes(found),
    ).pipe(
      Effect.fromOption,
      Effect.mapError(() =>
        invalidInput(`This model does not accept ${document.mediaType} documents`),
      ),
    );
    const data = yield* Effect.fromOption(inlineData(document.data)).pipe(
      Effect.mapError(() => invalidInput("The document's data: URL could not be read")),
    );
    if (data instanceof URL) {
      if (!accepts.acceptsUrls) {
        return yield* invalidInput("This model does not fetch URLs; pass the document's bytes");
      }
      if (data.protocol !== "https:" && data.protocol !== "http:") {
        return yield* invalidInput(`A ${data.protocol} URL is not one to fetch`);
      }
    } else if (Predicate.isNotUndefined(accepts.maxBytes) && data.byteLength > accepts.maxBytes) {
      return yield* invalidInput(
        `The document is ${data.byteLength} bytes, over this model's ${accepts.maxBytes}`,
      );
    }

    return { ...document, data, mediaType };
  });

const isPageIndex = (page: number): boolean => Number.isInteger(page) && page >= 0;

const checkPages = (
  pages: ReadonlyArray<number>,
  accepts: Accepts,
): Effect.Effect<Array.NonEmptyReadonlyArray<number>, AiError.AiError> => {
  if (!accepts.selectsPages) {
    return Effect.fail(invalidInput("This model cannot select pages; it parses whole documents"));
  }
  const selected = Array.sort(Array.dedupe(pages), Order.Number);
  if (!Array.isReadonlyArrayNonEmpty(selected)) {
    return Effect.fail(invalidInput("No pages were selected; omit `pages` to parse them all"));
  }
  return selected.every(isPageIndex)
    ? Effect.succeed(selected)
    : Effect.fail(invalidInput("Pages are whole numbers from 0"));
};

const normalise = (
  options: ParseOptions,
  accepts: Accepts,
): Effect.Effect<ProviderOptions, AiError.AiError> =>
  Effect.gen(function* () {
    const includeImages = options.includeImages ?? false;
    if (includeImages && !accepts.returnsImages) {
      return yield* invalidInput("This model does not return the images on a page");
    }
    const includeLayout = options.includeLayout ?? false;
    if (includeLayout && accepts.returnsLayout !== true) {
      return yield* invalidInput("This model does not return where the text is on a page");
    }
    const document = yield* checkDocument(options.document, accepts);
    const request = { document, includeImages, includeLayout };

    return Predicate.isUndefined(options.pages)
      ? request
      : { ...request, pages: yield* checkPages(options.pages, accepts) };
  });

type ProviderLayout = NonNullable<ProviderResponse["pages"][number]["layout"]>;

const isFraction = (value: number): boolean => value >= 0 && value <= 1;

const isLayout = ({ blocks, words }: ProviderLayout): boolean =>
  blocks.every(
    ({ box }) =>
      [box.left, box.top, box.right, box.bottom].every(isFraction) &&
      box.left <= box.right &&
      box.top <= box.bottom,
  ) && words.every(({ confidence }) => isFraction(confidence));

const toLayout = ({ blocks, words }: ProviderLayout): PageLayout =>
  new PageLayout({
    blocks: blocks.map(
      ({ box, kind, markdown }) => new LayoutBlock({ kind, markdown, box: new PageBox(box) }),
    ),
    words: words.map((word) => new LayoutWord(word)),
  });

const mapProviderResponse = (
  { pages }: ProviderOptions,
  response: ProviderResponse,
): Effect.Effect<ParseResponse, AiError.AiError> => {
  const indices = response.pages.map(({ index }) => index);
  const unexpected = Array.findFirst(
    indices,
    (index) => !isPageIndex(index) || (Predicate.isNotUndefined(pages) && !pages.includes(index)),
  );
  if (Option.isSome(unexpected) || Array.dedupe(indices).length !== indices.length) {
    return Effect.fail(
      failure(
        new AiError.InvalidOutputError({
          description: `Provider returned pages ${indices.join(", ")}, which are not distinct pages of the request`,
        }),
      ),
    );
  }
  if (!response.pages.every(({ layout }) => Predicate.isUndefined(layout) || isLayout(layout))) {
    return Effect.fail(
      failure(
        new AiError.InvalidOutputError({
          description: "Provider returned a position off the page, or a confidence outside 0 to 1",
        }),
      ),
    );
  }
  return Effect.succeed(
    new ParseResponse({
      pages: Array.sort(
        response.pages.map(
          ({ images, index, layout, markdown }) =>
            new ParsedPage({
              index,
              markdown,
              images: images.map((image) => new ParsedImage(image)),
              layout: Predicate.isUndefined(layout) ? undefined : toLayout(layout),
            }),
        ),
        Order.mapInput(Order.Number, (page: ParsedPage) => page.index),
      ),
      usage: new ParseUsage({ pages: response.usage.pages }),
      metadata: response.metadata,
    }),
  );
};

/**
 * Creates a `DocumentParseModel` service from a provider parse implementation
 * — the analogue of `EmbeddingModel.make`.
 *
 * **Details**
 *
 * A call outside `accepts` fails with `AiError.InvalidUserInputError` before
 * the provider is called. The provider's pages must be distinct and among
 * those asked for, with every position on the page and every confidence from 0
 * to 1, or the call fails with `AiError.InvalidOutputError`.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import * as Effect from "effect/Effect";
 * import { DocumentParseModel, Mime } from "@thomasfosterau/effect-ext";
 *
 * const model = DocumentParseModel.make({
 *   accepts: {
 *     mediaTypes: [Mime.MediaType.MediaType.make("text/plain")],
 *     acceptsUrls: false,
 *     selectsPages: false,
 *     returnsImages: false,
 *   },
 *   parse: () =>
 *     Effect.succeed({
 *       pages: [{ index: 0, markdown: "# Title", images: [] }],
 *       usage: { pages: undefined },
 *     }),
 * });
 *
 * const refused = Effect.runSync(
 *   DocumentParseModel.parse({
 *     document: { data: new Uint8Array(), mediaType: Mime.MediaType.MediaType.make("application/pdf") },
 *   }).pipe(Effect.provideServiceEffect(DocumentParseModel.DocumentParseModel, model), Effect.flip),
 * );
 * assert.strictEqual(refused.reason._tag, "InvalidUserInputError");
 * ```
 *
 * @category constructors
 *
 * @since 0.15.0
 */
export const make = (params: {
  /** What the provider accepts, checked before `parse` is called. */
  readonly accepts: Accepts;
  readonly parse: (options: ProviderOptions) => Effect.Effect<ProviderResponse, AiError.AiError>;
}): Effect.Effect<Service> =>
  Effect.sync(() =>
    DocumentParseModel.of({
      [TypeId]: TypeId,
      parse: (options) =>
        Effect.gen(function* () {
          const request = yield* normalise(options, params.accepts);
          return yield* mapProviderResponse(request, yield* params.parse(request));
        }).pipe((effect) =>
          Effect.withSpan(effect, "DocumentParseModel.parse", {
            attributes: { "gen_ai.operation.name": "document_parsing" },
            captureStackTrace: false,
          }),
        ),
    }),
  );

/**
 * Whether `input` is a `DocumentParseModel` service built with {@link make}.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import { DocumentParseModel } from "@thomasfosterau/effect-ext";
 *
 * assert.ok(!DocumentParseModel.isDocumentParseModel({}));
 * ```
 *
 * @category guards
 *
 * @since 0.15.0
 */
export const isDocumentParseModel = (input: unknown): input is Service =>
  Predicate.hasProperty(input, TypeId);

/**
 * Parses a document with the current `DocumentParseModel` service.
 *
 * @example
 * ```ts
 * import { DocumentParseModel, Mime } from "@thomasfosterau/effect-ext";
 *
 * // Provide a `DocumentParseModel` layer (a provider package's) to run it.
 * const program = DocumentParseModel.parse({
 *   document: { data: new URL("https://example.com/report.pdf"), mediaType: Mime.MediaType.MediaType.make("application/pdf") },
 *   pages: [0, 1],
 * });
 * ```
 *
 * @category accessors
 *
 * @since 0.15.0
 */
export const parse = (
  options: ParseOptions,
): Effect.Effect<ParseResponse, AiError.AiError, DocumentParseModel> =>
  Effect.flatMap(DocumentParseModel, (model) => model.parse(options));
