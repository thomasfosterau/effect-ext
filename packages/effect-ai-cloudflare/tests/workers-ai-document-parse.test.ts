/**
 * Workers AI's Markdown conversion as a `DocumentParseModel`, over a fake
 * `env.AI` and over a stubbed REST API.
 *
 * @module tests/workers-ai-document-parse
 */

import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import { FetchHttpClient } from "effect/http";
import { DocumentParseModel } from "@thomasfosterau/effect-ext";
import { WorkersAiDocumentParseModel } from "@thomasfosterau/effect-ai-cloudflare";
import { MediaType } from "@thomasfosterau/effect-ext/Mime";

type ToMarkdown = WorkersAiDocumentParseModel.MarkdownBinding["toMarkdown"];

const pdf = {
  data: new Uint8Array([1, 2, 3]),
  mediaType: MediaType.MediaType.make("application/pdf"),
};

const converted = {
  id: "1",
  name: "document.pdf",
  mimetype: "application/pdf",
  format: "markdown",
  tokens: 12,
  data: "# Title",
};

/** Parses `options` through a fake binding, which records what it is given. */
const viaBinding = (
  answer: () => ReturnType<ToMarkdown>,
  options: DocumentParseModel.ParseOptions = { document: pdf },
  conversion?: WorkersAiDocumentParseModel.ConversionOptions,
) => {
  const calls: Array<Parameters<ToMarkdown>> = [];
  const ai: WorkersAiDocumentParseModel.MarkdownBinding = {
    toMarkdown: (...args) => {
      calls.push(args);
      return answer();
    },
  };
  return DocumentParseModel.parse(options).pipe(
    Effect.provideServiceEffect(
      DocumentParseModel.DocumentParseModel,
      WorkersAiDocumentParseModel.make(conversion === undefined ? { ai } : { ai, conversion }),
    ),
    Effect.result,
    Effect.map((outcome) => ({ calls, outcome })),
  );
};

const REST = {
  accountId: "account",
  apiToken: Redacted.make("token"),
} satisfies WorkersAiDocumentParseModel.UrlOptions;

/** Parses the PDF through `layer`, over a `fetch` that records each request and answers `body`. */
const viaRest = <E>(
  layer: Layer.Layer<DocumentParseModel.DocumentParseModel, E, HttpClientOf>,
  body: Schema.Json,
  status = 200,
) => {
  const requests: Array<Request> = [];
  const forms: Array<FormData> = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    forms.push(await request.clone().formData());
    return Response.json(body, { status });
  };
  return Layer.build(layer.pipe(Layer.provide(FetchHttpClient.layer))).pipe(
    Effect.flatMap((context) =>
      Effect.provideContext(DocumentParseModel.parse({ document: pdf }), context),
    ),
    Effect.scoped,
    Effect.provideService(FetchHttpClient.Fetch, fetch),
    Effect.result,
    Effect.map((outcome) => ({ requests, forms, outcome })),
  );
};
type HttpClientOf = Layer.Success<typeof FetchHttpClient.layer>;

describe("WorkersAiDocumentParseModel over the binding", () => {
  it.effect("gives a converted document as one page", () =>
    Effect.gen(function* () {
      const { calls, outcome } = yield* viaBinding(() => Promise.resolve(converted));
      const response = yield* Effect.fromResult(outcome);
      const file = calls[0]?.[0];

      expect(file?.name).toBe("document.pdf");
      expect(file?.blob.type).toBe("application/pdf");
      expect(file?.blob.size).toBe(3);
      expect(calls[0]?.[1]).toEqual({});
      expect(response.pages).toEqual([
        new DocumentParseModel.ParsedPage({ index: 0, markdown: "# Title", images: [] }),
      ]);
      expect(response.usage.pages).toBeUndefined();
      expect(response.metadata).toEqual({ cloudflare: { tokens: 12 } });
    }),
  );

  it.effect("passes the document's name and the conversion options", () =>
    Effect.gen(function* () {
      const conversion = { pdf: { metadata: false } };
      const { calls } = yield* viaBinding(
        () => Promise.resolve(converted),
        { document: { ...pdf, name: "report.pdf" } },
        conversion,
      );

      expect(calls[0]?.[0].name).toBe("report.pdf");
      expect(calls[0]?.[1]).toEqual({ conversionOptions: conversion });
    }),
  );

  it.effect("fails with the reason a document could not be converted", () =>
    Effect.gen(function* () {
      const { outcome } = yield* viaBinding(() =>
        Promise.resolve({ ...converted, format: "error", error: "File is encrypted" }),
      );
      const error = yield* Effect.flip(Effect.fromResult(outcome));

      expect(error.reason._tag).toBe("InvalidRequestError");
      expect(error.message).toContain("File is encrypted");
    }),
  );

  it.effect("maps a rejected call and an unknown answer to AiError", () =>
    Effect.gen(function* () {
      const rejected = yield* viaBinding(() => Promise.reject(new TypeError("offline")));
      const unknown = yield* viaBinding(() => Promise.resolve({ format: "markdown" }));

      const network = yield* Effect.flip(Effect.fromResult(rejected.outcome));
      const output = yield* Effect.flip(Effect.fromResult(unknown.outcome));
      expect(network.reason._tag).toBe("NetworkError");
      expect(network.message).toContain("offline");
      expect(output.reason._tag).toBe("InvalidOutputError");
    }),
  );

  it.effect("refuses pages, URLs and other media types without a call", () =>
    Effect.forEach(
      [
        { document: pdf, pages: [0] },
        {
          document: {
            ...pdf,
            data: new URL("https://example.com/a.pdf"),
          },
        },
        { document: { ...pdf, mediaType: MediaType.MediaType.make("audio/mpeg") } },
      ] satisfies ReadonlyArray<DocumentParseModel.ParseOptions>,
      (options) =>
        Effect.gen(function* () {
          const { calls, outcome } = yield* viaBinding(() => Promise.resolve(converted), options);
          const error = yield* Effect.flip(Effect.fromResult(outcome));

          expect(error.reason._tag).toBe("InvalidUserInputError");
          expect(calls).toEqual([]);
        }),
      { concurrency: 1 },
    ),
  );
});

describe("WorkersAiDocumentParseModel over REST", () => {
  it.effect("uploads the document and its conversion options as a form", () =>
    Effect.gen(function* () {
      const { forms, outcome, requests } = yield* viaRest(
        WorkersAiDocumentParseModel.layerUrl({ ...REST, conversion: { pdf: { metadata: false } } }),
        { success: true, result: [converted] },
      );
      const response = yield* Effect.fromResult(outcome);
      const request = requests[0];
      const form = forms[0];

      expect(request?.url).toBe(
        "https://api.cloudflare.com/client/v4/accounts/account/ai/tomarkdown",
      );
      expect(request?.headers.get("authorization")).toBe("Bearer token");
      expect(form?.get("files")).toMatchObject({ name: "document.pdf", size: 3 });
      expect(form?.get("conversionOptions")).toBe('{"pdf":{"metadata":false}}');
      expect(response.pages[0]?.markdown).toBe("# Title");
    }),
  );

  it.effect("maps an HTTP failure and a malformed body to AiError", () =>
    Effect.gen(function* () {
      const model = WorkersAiDocumentParseModel.layerUrl(REST);
      const denied = yield* viaRest(model, { success: false, errors: [] }, 401);
      const malformed = yield* viaRest(model, { success: true, result: [] });

      const http = yield* Effect.flip(Effect.fromResult(denied.outcome));
      const decode = yield* Effect.flip(Effect.fromResult(malformed.outcome));
      expect(http.reason._tag).toBe("AuthenticationError");
      expect(decode.reason._tag).toBe("InvalidOutputError");
    }),
  );

  it.effect("reads the account and token from config, and fails without them", () =>
    Effect.gen(function* () {
      const model = WorkersAiDocumentParseModel.layerUrlConfig();
      const body = { success: true, result: [converted] };
      const { requests } = yield* viaRest(model, body).pipe(
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown({ CF_ACCOUNT_ID: "other", CF_API_TOKEN: "secret" }),
        ),
      );
      const missing = yield* viaRest(model, body).pipe(
        Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({})),
      );

      expect(requests[0]?.url).toContain("/accounts/other/");
      expect(requests[0]?.headers.get("authorization")).toBe("Bearer secret");
      expect((yield* Effect.flip(Effect.fromResult(missing.outcome)))._tag).toBe("ConfigError");
    }),
  );
});
