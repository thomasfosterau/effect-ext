/**
 * What `DocumentParseModel.make` checks before and after the provider is
 * called, and what it hands the provider.
 *
 * @module tests/ai/document-parse-model
 */

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as DocumentParseModel from "@thomasfosterau/effect-ext/DocumentParseModel";
import { MediaType } from "@thomasfosterau/effect-ext/Mime";

const everything: DocumentParseModel.Accepts = {
  mediaTypes: [MediaType.MediaType.make("application/pdf")],
  acceptsUrls: true,
  selectsPages: true,
  returnsImages: true,
  returnsLayout: true,
  maxBytes: 4,
};

const page = (index: number) => ({ index, markdown: `Page ${index}`, images: [] });

const block = (box: Partial<DocumentParseModel.PageBox> = {}) => ({
  kind: "text",
  markdown: "a",
  box: { left: 0.1, top: 0.1, right: 0.5, bottom: 0.2, ...box },
});

const pdf: DocumentParseModel.Document = {
  data: new Uint8Array([1, 2]),
  mediaType: MediaType.MediaType.make("application/pdf"),
};

/** Parses with a provider that records what it is given and answers `pages`. */
const run = (
  options: DocumentParseModel.ParseOptions,
  accepts: Partial<DocumentParseModel.Accepts> = {},
  pages: DocumentParseModel.ProviderResponse["pages"] = [page(0)],
) => {
  const calls: Array<DocumentParseModel.ProviderOptions> = [];
  return Effect.gen(function* () {
    const model = yield* DocumentParseModel.make({
      accepts: { ...everything, ...accepts },
      parse: (request) =>
        Effect.sync(() => {
          calls.push(request);
          return { pages, usage: { pages: pages.length } };
        }),
    });

    return { calls, outcome: yield* Effect.result(model.parse(options)) };
  });
};

const REFUSED: ReadonlyArray<
  readonly [
    message: string,
    options: Partial<DocumentParseModel.ParseOptions>,
    accepts?: Partial<DocumentParseModel.Accepts>,
  ]
> = [
  [
    "does not accept text/plain",
    { document: { ...pdf, mediaType: MediaType.MediaType.make("text/plain") } },
  ],
  ["5 bytes, over", { document: { ...pdf, data: new Uint8Array(5) } }],
  ["could not be read", { document: { ...pdf, data: new URL("data:application/pdf") } }],
  ["A file: URL", { document: { ...pdf, data: new URL("file:///a.pdf") } }],
  [
    "does not fetch URLs",
    { document: { ...pdf, data: new URL("https://example.com/a.pdf") } },
    { acceptsUrls: false },
  ],
  ["cannot select pages", { pages: [0] }, { selectsPages: false }],
  ["No pages were selected", { pages: [] }],
  ["whole numbers from 0", { pages: [0, -1] }],
  ["whole numbers from 0", { pages: [0.5] }],
  ["does not return the images", { includeImages: true }, { returnsImages: false }],
  ["does not return where the text is", { includeLayout: true }, { returnsLayout: false }],
];

describe("DocumentParseModel", () => {
  it.effect("gives the pages in document order, and the usage", () =>
    Effect.gen(function* () {
      const { outcome } = yield* run({ document: pdf }, {}, [page(2), page(0), page(1)]);
      const response = yield* Effect.fromResult(outcome);

      expect(response.pages.map(({ index }) => index)).toEqual([0, 1, 2]);
      expect(response.usage.pages).toBe(3);
    }),
  );

  it.effect("keeps each image with its page when the pages are sorted", () =>
    Effect.gen(function* () {
      const figure = {
        id: "figure.png",
        data: new Uint8Array([1]),
        mediaType: MediaType.MediaType.make("image/png"),
      };
      const { outcome } = yield* run({ document: pdf, includeImages: true }, {}, [
        { ...page(1), images: [figure] },
        page(0),
      ]);
      const response = yield* Effect.fromResult(outcome);

      expect(response.pages.map(({ images }) => images.length)).toEqual([0, 1]);
      expect(response.pages[1]?.images[0]).toMatchObject(figure);
    }),
  );

  it.effect("normalises the document and the page selection", () =>
    Effect.gen(function* () {
      const { calls } = yield* run({
        document: {
          data: new URL("data:application/pdf;base64,AQID"),
          mediaType: MediaType.MediaType.make("application/pdf;version=2"),
          name: "a.pdf",
        },
        pages: [2, 0, 2],
      });

      expect(calls).toEqual([
        {
          document: {
            data: new Uint8Array([1, 2, 3]),
            mediaType: MediaType.MediaType.make("application/pdf"),
            name: "a.pdf",
          },
          pages: [0, 2],
          includeImages: false,
          includeLayout: false,
        },
      ]);
    }),
  );

  it.effect("refuses what the provider does not accept before calling it", () =>
    Effect.forEach(
      REFUSED,
      ([message, options, accepts]) =>
        Effect.gen(function* () {
          const { calls, outcome } = yield* run({ document: pdf, ...options }, accepts);
          const error = yield* Effect.flip(Effect.fromResult(outcome));

          expect(error.reason._tag).toBe("InvalidUserInputError");
          expect(error.message).toContain(message);
          expect(calls).toEqual([]);
        }),
      { concurrency: 1 },
    ),
  );

  it.effect("keeps each layout with its page when the pages are sorted", () =>
    Effect.gen(function* () {
      const layout = { blocks: [block()], words: [{ text: "a", confidence: 0.9 }] };
      const { outcome } = yield* run({ document: pdf, includeLayout: true }, {}, [
        { ...page(1), layout },
        page(0),
      ]);
      const response = yield* Effect.fromResult(outcome);

      expect(response.pages.map(({ layout: placed }) => placed?.blocks.length)).toEqual([
        undefined,
        1,
      ]);
      expect(response.pages[1]?.layout).toMatchObject(layout);
    }),
  );

  it.effect("fails on a position off the page and a score outside 0 to 1", () =>
    Effect.forEach(
      [
        { blocks: [block({ right: 1.5 })], words: [] },
        { blocks: [block({ left: 0.9 })], words: [] },
        { blocks: [block({ top: Number.NaN })], words: [] },
        { blocks: [block()], words: [{ text: "a", confidence: 97 }] },
      ],
      (layout) =>
        Effect.gen(function* () {
          const { outcome } = yield* run({ document: pdf, includeLayout: true }, {}, [
            { ...page(0), layout },
          ]);
          const error = yield* Effect.flip(Effect.fromResult(outcome));

          expect(error.reason._tag).toBe("InvalidOutputError");
        }),
      { concurrency: 1 },
    ),
  );

  it.effect("fails on repeated, negative and unrequested pages", () =>
    Effect.forEach(
      [[page(0), page(0)], [page(-1)], [page(0), page(3)]],
      (pages) =>
        Effect.gen(function* () {
          const { outcome } = yield* run({ document: pdf, pages: [0, 1] }, {}, pages);
          const error = yield* Effect.flip(Effect.fromResult(outcome));

          expect(error.reason._tag).toBe("InvalidOutputError");
        }),
      { concurrency: 1 },
    ),
  );
});
