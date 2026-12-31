/**
 * Workers AI Markdown conversion as a `DocumentParseModel`
 * (`@thomasfosterau/effect-ext`): through the Worker's `AI` binding
 * (`env.AI.toMarkdown`, {@link layer}), or Cloudflare's REST API for callers
 * with no binding ({@link layerUrl}, {@link layerUrlConfig}).
 *
 * It converts PDFs, office documents, HTML and images, each as a whole: the
 * result is one page, it selects no pages and it returns no images. It
 * fetches no URLs, so pass the document's bytes. A document it cannot convert
 * fails with an `AiError.InvalidRequestError`.
 *
 * Neither transport goes through an AI Gateway.
 *
 * @module WorkersAiDocumentParseModel
 *
 * @copyright Thomas Foster
 */

import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AiError } from "effect/ai";
import {
  HttpBody,
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import {
  annotateCurrentSpan,
  makeErrorMappers,
  optionalField,
} from "@thomasfosterau/effect-ext/AiProvider";
import * as DocumentParseModel from "@thomasfosterau/effect-ext/DocumentParseModel";
import { MediaType } from "@thomasfosterau/effect-ext/Mime";
import { fields } from "@thomasfosterau/effect-ext/OptionalKey";

/** How a document is converted. Workers AI's own defaults apply to what is omitted. */
export interface ConversionOptions {
  readonly html?: {
    /** The page's absolute URL, to resolve its relative links. */
    readonly hostname?: string;
    /** Keeps only the elements this CSS selector matches. */
    readonly cssSelector?: string;
  };
  readonly image?: {
    /** The language of an image's description, as far as the model manages. */
    readonly descriptionLanguage?: "en" | "it" | "de" | "es" | "fr" | "pt";
  };
  readonly pdf?: {
    /** Whether to start with the PDF's metadata. */
    readonly metadata?: boolean;
  };
}

/** A file as {@link MarkdownBinding} takes it. */
export interface MarkdownFile {
  readonly name: string;
  readonly blob: Blob;
}

/** What {@link MarkdownBinding} answers, decoded here before use. */
export interface MarkdownResult {
  /** `markdown` or `text`, or `error` for a document it could not convert. */
  readonly format: string;
}

/**
 * The slice of the Worker's `AI` binding (`env.AI`) this module calls. A
 * binding typed `Ai` by `@cloudflare/workers-types` is assignable to it.
 */
export interface MarkdownBinding {
  readonly toMarkdown: (
    file: MarkdownFile,
    options?: { readonly conversionOptions?: ConversionOptions },
  ) => Promise<MarkdownResult>;
}

/** Options every constructor takes. */
export interface Options {
  readonly conversion?: ConversionOptions;
}

/** Options for {@link make} and {@link layer}. */
export interface BindingOptions extends Options {
  /** The Worker's `AI` binding, `env.AI`. */
  readonly ai: MarkdownBinding;
}

/** Options for {@link layerUrl}. */
export interface UrlOptions extends Options {
  readonly accountId: string;
  /** A Cloudflare API token with Workers AI access. */
  readonly apiToken: Redacted.Redacted;
  /**
   * The base URL for Cloudflare's API.
   *
   * @default "https://api.cloudflare.com/client/v4"
   */
  readonly apiUrl?: string;
}

/** Config for {@link layerUrlConfig}. */
export interface UrlConfigOptions extends Options {
  /** Defaults to `Config.String("CF_ACCOUNT_ID")`. */
  readonly accountId?: Config.Config<string>;
  /** Defaults to `Config.Redacted("CF_API_TOKEN")`. */
  readonly apiToken?: Config.Config<Redacted.Redacted>;
  readonly apiUrl?: Config.Config<string>;
}

/** The accepted media types, each with the extension a file without a name is given. */
const EXTENSIONS: Record.ReadonlyRecord<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "text/html": "html",
  "application/xml": "xml",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-excel.sheet.macroenabled.12": "xlsm",
  "application/vnd.ms-excel.sheet.binary.macroenabled.12": "xlsb",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.oasis.opendocument.spreadsheet": "ods",
  "application/vnd.oasis.opendocument.text": "odt",
  "text/csv": "csv",
  "application/vnd.apple.numbers": "numbers",
};

/** A name for a document without one, as `document.pdf`. */
const defaultName = (mediaType: string): string =>
  Array.join(["document", ...Option.toArray(Record.get(EXTENSIONS, mediaType))], ".");

const ConversionResult = Schema.Union([
  Schema.Struct({ format: Schema.tag("error"), error: Schema.String }),
  Schema.Struct({
    format: Schema.String,
    data: Schema.String,
    tokens: Schema.optional(Schema.NullOr(Schema.Finite)),
  }),
]);
type ConversionResult = typeof ConversionResult.Type;

const Envelope = Schema.Struct({ result: Schema.NonEmptyArray(ConversionResult) });

const ORIGIN = { module: "WorkersAiDocumentParseModel", method: "parse" } as const;

const failure = (reason: AiError.AiErrorReason): AiError.AiError =>
  AiError.make({ ...ORIGIN, reason });

const Errors = makeErrorMappers({ module: ORIGIN.module, provider: "Workers AI" });

/** The document's bytes, which `make` has checked it has. */
const bytesOf = ({ data }: DocumentParseModel.Document): Array<Uint8Array<ArrayBuffer>> =>
  Option.toArray(Option.liftPredicate(data, Predicate.isUint8Array)).map(
    (bytes) => new Uint8Array(bytes),
  );

type Convert = (file: MarkdownFile) => Effect.Effect<ConversionResult, AiError.AiError>;

const makeWith = (convert: Convert): Effect.Effect<DocumentParseModel.Service> =>
  DocumentParseModel.make({
    accepts: {
      mediaTypes: Record.keys(EXTENSIONS).map((type) => MediaType.MediaType.make(type)),
      acceptsUrls: false,
      selectsPages: false,
      returnsImages: false,
    },
    parse: ({ document }) =>
      Effect.gen(function* () {
        yield* annotateCurrentSpan({
          provider: { name: "cloudflare" },
          operation: { name: "document_parsing" },
        });
        const result = yield* convert({
          name: document.name ?? defaultName(document.mediaType),
          blob: new Blob(bytesOf(document), { type: document.mediaType }),
        });
        if (Predicate.hasProperty(result, "error")) {
          return yield* failure(new AiError.InvalidRequestError({ description: result.error }));
        }

        return {
          pages: [{ index: 0, markdown: result.data, images: [] }],
          usage: { pages: undefined },
          metadata: {
            cloudflare: { ...optionalField("tokens", Option.fromNullishOr(result.tokens)) },
          },
        };
      }),
  });

const viaBinding =
  ({ ai, conversion }: BindingOptions): Convert =>
  (file) =>
    Effect.tryPromise({
      try: () => ai.toMarkdown(file, fields({ conversionOptions: conversion })),
      catch: (cause) =>
        failure(
          new AiError.NetworkError({
            reason: "TransportError",
            method: "POST",
            url: "workers-ai://tomarkdown",
            description: `Workers AI could not be called: ${String(cause)}`,
            cause,
          }),
        ),
    }).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(ConversionResult)),
      Effect.catchTag("SchemaError", (error) =>
        Effect.fail(failure(AiError.InvalidOutputError.fromSchemaError(error))),
      ),
    );

const encodeConversion = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const formOf = (file: MarkdownFile, conversion: Option.Option<ConversionOptions>): FormData => {
  const form = new FormData();
  form.append("files", file.blob, file.name);
  Option.map(conversion, (options) => form.append("conversionOptions", encodeConversion(options)));
  return form;
};

const viaUrl =
  (httpClient: HttpClient.HttpClient, options: UrlOptions): Convert =>
  (file) => {
    const base = options.apiUrl ?? "https://api.cloudflare.com/client/v4";
    return HttpClientRequest.post(
      `${base}/accounts/${encodeURIComponent(options.accountId)}/ai/tomarkdown`,
      { body: HttpBody.formData(formOf(file, Option.fromUndefinedOr(options.conversion))) },
    ).pipe(
      HttpClientRequest.bearerToken(Redacted.value(options.apiToken)),
      HttpClientRequest.acceptJson,
      HttpClient.filterStatusOk(httpClient).execute,
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Envelope)),
      Effect.map(({ result }) => Array.headNonEmpty(result)),
      Effect.catchTags({
        HttpClientError: (error: HttpClientError.HttpClientError) =>
          Errors.mapHttpClientError(error, ORIGIN.method),
        SchemaError: (error) => Effect.fail(Errors.mapSchemaError(error, ORIGIN.method)),
      }),
    );
  };

/**
 * Constructs a `DocumentParseModel` service over the Worker's `AI` binding.
 *
 * @see {@link layer} for providing the service as a `Layer`
 */
export const make = (options: BindingOptions): Effect.Effect<DocumentParseModel.Service> =>
  makeWith(viaBinding(options));

/** Provides a `DocumentParseModel` over the Worker's `AI` binding. */
export const layer = (
  options: BindingOptions,
): Layer.Layer<DocumentParseModel.DocumentParseModel> =>
  Layer.effect(DocumentParseModel.DocumentParseModel, make(options));

/** Provides a `DocumentParseModel` over Cloudflare's REST API. Requires an `HttpClient`. */
export const layerUrl = (
  options: UrlOptions,
): Layer.Layer<DocumentParseModel.DocumentParseModel, never, HttpClient.HttpClient> =>
  Layer.effect(
    DocumentParseModel.DocumentParseModel,
    Effect.flatMap(HttpClient.HttpClient, (httpClient) => makeWith(viaUrl(httpClient, options))),
  );

/**
 * Provides a `DocumentParseModel` over Cloudflare's REST API, loading the
 * account id and API token through `Config`. Requires an `HttpClient`.
 */
export const layerUrlConfig = (
  options: UrlConfigOptions = {},
): Layer.Layer<
  DocumentParseModel.DocumentParseModel,
  Config.ConfigError,
  HttpClient.HttpClient
> => {
  const { accountId, apiToken, apiUrl, conversion } = options;
  return Layer.unwrap(
    Effect.gen(function* () {
      const settings = yield* Config.all({
        accountId: accountId ?? Config.String("CF_ACCOUNT_ID"),
        apiToken: apiToken ?? Config.Redacted("CF_API_TOKEN"),
        ...fields({ apiUrl }),
      });

      return layerUrl({ ...settings, ...fields({ conversion }) });
    }),
  );
};
