/**
 * An HTML document as an Effect service: everything `Document` offers, plus
 * what only an HTML document has: `createElement` typed by tag name, the
 * `body` and `head`, and the title.
 *
 * {@link layer} provides this service and `Document` (the same object), so
 * code that needs only `Document` (`Element.make`, the queries) runs
 * unchanged in a page.
 *
 * @since 0.2.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  Document,
  type DocumentService,
  type DomError,
  domError,
  make as makeDocument,
  tryDom,
} from "./Document.ts";
import { ambientDocument } from "./internal/globals.ts";

/**
 * What the HTML document service offers, beyond {@link DocumentService}.
 *
 * - `createElement` — a new, detached HTML element, typed by its tag
 *   (`"input"` makes an `HTMLInputElement`; an unknown tag an
 *   `HTMLElement`, as the DOM does).
 * - `body` / `head` — `None` before the parser has made them.
 * - `title` / `setTitle` — the document's title.
 *
 * @since 0.2.0
 * @category models
 */
export interface HtmlDocumentService extends DocumentService {
  readonly createElement: {
    <K extends keyof HTMLElementTagNameMap>(
      tagName: K,
    ): Effect.Effect<HTMLElementTagNameMap[K], DomError>;
    (tagName: string): Effect.Effect<HTMLElement, DomError>;
  };
  readonly body: Effect.Effect<Option.Option<HTMLElement>>;
  readonly head: Effect.Effect<Option.Option<HTMLHeadElement>>;
  readonly title: Effect.Effect<string>;
  readonly setTitle: (title: string) => Effect.Effect<void, DomError>;
}

/**
 * The HTML document service. Provide {@link layer} in a page; it provides
 * `Document` too.
 *
 * @since 0.2.0
 * @category services
 */
export class HtmlDocument extends Context.Service<HtmlDocument, HtmlDocumentService>()(
  "@thomasfosterau/effect-platform-browser/HtmlDocument",
) {}

/**
 * Builds the {@link HtmlDocument} service over an HTML document;
 * `undefined` builds the service of an empty, loaded document, which
 * fails `Unsupported` for anything that would change it (omit the
 * argument). {@link layer} passes the ambient `document`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { HtmlDocument } from "@thomasfosterau/effect-platform-browser"
 *
 * const html = HtmlDocument.make() // no document: what a server render gets
 * Effect.runPromise(Effect.flip(html.createElement("input"))).then((error) => console.log(error.reason)) // "Unsupported"
 * ```
 *
 * @since 0.2.0
 * @category constructors
 */
export const make = (ambient?: globalThis.Document): HtmlDocumentService => {
  const base = makeDocument(ambient);
  if (ambient === undefined) {
    return {
      ...base,
      createElement: () => Effect.fail(domError("createElement", "Unsupported", undefined)),
      body: Effect.succeedNone,
      head: Effect.succeedNone,
      title: Effect.succeed(""),
      setTitle: () => Effect.fail(domError("setTitle", "Unsupported", undefined)),
    };
  }
  const document = ambient;
  function createElement<K extends keyof HTMLElementTagNameMap>(
    tagName: K,
  ): Effect.Effect<HTMLElementTagNameMap[K], DomError>;
  function createElement(tagName: string): Effect.Effect<HTMLElement, DomError>;
  function createElement(tagName: string): Effect.Effect<HTMLElement, DomError> {
    return tryDom("createElement", () => document.createElement(tagName), "InvalidName");
  }
  return {
    ...base,
    createElement,
    // The DOM lib types `body` as always present; before the parser reaches
    // it, it is `null`.
    body: Effect.sync(() => Option.fromNullishOr<HTMLElement>(document.body)),
    head: Effect.sync(() => Option.fromNullishOr<HTMLHeadElement>(document.head)),
    title: Effect.sync(() => document.title),
    setTitle: (title) =>
      Effect.sync(() => {
        document.title = title;
      }),
  };
};

/**
 * The {@link HtmlDocument} service over the ambient `document`, provided as
 * both `HtmlDocument` and `Document`; an empty, loaded document where
 * there is none.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { HtmlDocument } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.map(HtmlDocument.HtmlDocument, (html) => html.supported)
 * Effect.runPromise(Effect.provide(program, HtmlDocument.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.2.0
 * @category layers
 */
export const layer: Layer.Layer<HtmlDocument | Document> = Layer.syncContext(() => {
  const service = make(Option.getOrUndefined(ambientDocument()));
  return Context.make(HtmlDocument, service).pipe(Context.add(Document, service));
});

/**
 * The document's title, from the {@link HtmlDocument} service.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { HtmlDocument } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.provide(HtmlDocument.title, HtmlDocument.layer)).then(console.log) // "" under Node
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const title: Effect.Effect<string, never, HtmlDocument> = Effect.flatMap(
  HtmlDocument,
  (html) => html.title,
);

/**
 * Sets the document's title.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { HtmlDocument } from "@thomasfosterau/effect-platform-browser"
 *
 * const unread = (count: number) => HtmlDocument.setTitle(count === 0 ? "Inbox" : `(${count}) Inbox`)
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(unread(3), HtmlDocument.layer))
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const setTitle = (next: string): Effect.Effect<void, DomError, HtmlDocument> =>
  Effect.flatMap(HtmlDocument, (html) => html.setTitle(next));

/**
 * The document's `body`; `None` before the parser has made it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { HtmlDocument } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.provide(HtmlDocument.body, HtmlDocument.layer)).then((body) =>
 *   console.log(body._tag), // "None" under Node; "Some" in a page
 * )
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const body: Effect.Effect<Option.Option<HTMLElement>, never, HtmlDocument> = Effect.flatMap(
  HtmlDocument,
  (html) => html.body,
);

/**
 * The document's `head`; `None` before the parser has made it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { HtmlDocument } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.provide(HtmlDocument.head, HtmlDocument.layer)).then((head) =>
 *   console.log(head._tag), // "None" under Node; "Some" in a page
 * )
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const head: Effect.Effect<
  Option.Option<HTMLHeadElement>,
  never,
  HtmlDocument
> = Effect.flatMap(HtmlDocument, (html) => html.head);
