/**
 * A DOM document as an Effect service: creating elements, the ready state
 * and the wait for it, the focused element, element queries that read
 * `Option` where the DOM reads `null`, and the document's events as a
 * stream. {@link DomError} is the failure of every DOM call in this package.
 *
 * `Document` is any document, HTML or XML. A page provides it through
 * `HtmlDocument.layer`, whose service extends this one with what only an
 * HTML document has; `Element.make` needs only this one.
 *
 * A context with no `document` (a worker, a server render) reads as an
 * empty document that has finished loading: queries find nothing, a wait
 * for the ready state completes at once, and creating an element fails
 * `Unsupported`.
 *
 * @since 0.2.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { constTrue } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as DomEvents from "./DomEvents.ts";
import { reasonOf, watch } from "./internal/dom.ts";
import { listen } from "./internal/events.ts";
import { ambientDocument } from "./internal/globals.ts";

/**
 * Why a DOM call failed.
 *
 * - `Unsupported` — the context has no `document`.
 * - `InvalidSelector` — a selector that does not parse (`SyntaxError`).
 * - `InvalidName` — an element, attribute or custom element name the DOM
 *   refuses (`InvalidCharacterError`, `NamespaceError`, `SyntaxError` from
 *   `customElements.define`).
 * - `HierarchyRequest` — an insertion the tree forbids: a node into itself
 *   or its own descendant (`HierarchyRequestError`).
 * - `NotSupported` — a name already defined, or a constructor already used
 *   (`NotSupportedError`).
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.2.0
 * @category errors
 */
export type DomErrorReason =
  | "Unsupported"
  | "InvalidSelector"
  | "InvalidName"
  | "HierarchyRequest"
  | "NotSupported"
  | "Failed";

/**
 * A DOM call that failed: `operation` names it (`"createElement"`,
 * `"querySelector"`, …), and `cause` carries the platform's exception,
 * where there was one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.flip(Document.make().createElement("p"))).then((error) =>
 *   console.log(error.operation, error.reason), // "createElement" "Unsupported"
 * )
 * ```
 *
 * @since 0.2.0
 * @category errors
 */
export class DomError extends Schema.TaggedError<DomError, { readonly brand: unique symbol }>()(
  "DomError",
  {
    operation: Schema.String,
    reason: Schema.Literals([
      "Unsupported",
      "InvalidSelector",
      "InvalidName",
      "HierarchyRequest",
      "NotSupported",
      "Failed",
    ]),
    message: Schema.String,
    cause: Schema.Unknown,
  },
) {}

/**
 * The {@link DomError} for `operation` failing with `reason`.
 *
 * @example
 * ```ts
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(Document.domError("append", "HierarchyRequest", undefined).message)
 * // "append: HierarchyRequest"
 * ```
 *
 * @since 0.2.0
 * @category constructors
 */
export const domError = (operation: string, reason: DomErrorReason, cause: unknown): DomError =>
  new DomError({ operation, reason, cause, message: `${operation}: ${reason}` });

const EXCEPTION_REASONS = {
  InvalidCharacterError: "InvalidName",
  NamespaceError: "InvalidName",
  HierarchyRequestError: "HierarchyRequest",
  NotSupportedError: "NotSupported",
} satisfies Readonly<Record<string, DomErrorReason>>;

/**
 * Runs a synchronous DOM call, mapping what it throws onto a
 * {@link DomError} by the exception's name. A `SyntaxError` is
 * `syntaxError`: a bad selector for a query, a bad name for a definition.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * const call = Document.tryDom("parse", () => JSON.parse("{"))
 * Effect.runPromise(Effect.flip(call)).then((error) => console.log(error.reason)) // "InvalidSelector"
 * ```
 *
 * @since 0.2.0
 * @category constructors
 */
export const tryDom = <A>(
  operation: string,
  run: () => A,
  syntaxError: DomErrorReason = "InvalidSelector",
): Effect.Effect<A, DomError> =>
  Effect.try({
    try: run,
    catch: (cause) =>
      domError(
        operation,
        reasonOf(cause, { ...EXCEPTION_REASONS, SyntaxError: syntaxError }, "Failed"),
        cause,
      ),
  });

/**
 * A document's ready state: `"loading"`, `"interactive"` (parsed; the
 * moment of `DOMContentLoaded`) or `"complete"` (loaded; the moment of
 * `load`).
 *
 * @since 0.2.0
 * @category models
 */
export type ReadyState = DocumentReadyState;

/**
 * What every document service offers. `HtmlDocument`'s service extends it.
 *
 * - `supported` — whether the context has a `document`.
 * - `document` — the platform document; `None` where there is none.
 * - `createElement` / `createElementNS` — a new, detached element.
 * - `readyState`; `readyStateChanges` — it now, then each change.
 * - `activeElement` — the focused element; `None` when focus is on nothing
 *   (the DOM reports the body then). `focusChanges` — it now, then each
 *   change.
 * - `querySelector`, `querySelectorAll`, `getElementById` — element queries.
 * - `events` — every `type` event the document fires, as `DomEvents.events`
 *   gives them.
 *
 * @since 0.2.0
 * @category models
 */
export interface DocumentService {
  readonly supported: boolean;
  readonly document: Option.Option<globalThis.Document>;
  readonly createElement: (localName: string) => Effect.Effect<Element, DomError>;
  readonly createElementNS: (
    namespace: string,
    qualifiedName: string,
  ) => Effect.Effect<Element, DomError>;
  readonly readyState: Effect.Effect<ReadyState>;
  readonly readyStateChanges: Stream.Stream<ReadyState>;
  readonly activeElement: Effect.Effect<Option.Option<Element>>;
  readonly focusChanges: Stream.Stream<Option.Option<Element>>;
  readonly querySelector: (selector: string) => Effect.Effect<Option.Option<Element>, DomError>;
  readonly querySelectorAll: (selector: string) => Effect.Effect<ReadonlyArray<Element>, DomError>;
  readonly getElementById: (id: string) => Effect.Effect<Option.Option<Element>>;
  readonly events: <K extends DomEvents.EventTypeOf<globalThis.Document>>(
    type: K,
    options?: DomEvents.EventOptions<DomEvents.EventOf<globalThis.Document, K>>,
  ) => Stream.Stream<DomEvents.EventOf<globalThis.Document, K>>;
}

/**
 * The document service. Provide `HtmlDocument.layer` in a page (it provides
 * this service too), or {@link layer} where only `Document` is needed.
 *
 * @since 0.2.0
 * @category services
 */
export class Document extends Context.Service<Document, DocumentService>()(
  "@thomasfosterau/effect-platform-browser/Document",
) {}

const unsupported = (): DocumentService => ({
  supported: false,
  document: Option.none(),
  createElement: () => Effect.fail(domError("createElement", "Unsupported", undefined)),
  createElementNS: () => Effect.fail(domError("createElementNS", "Unsupported", undefined)),
  readyState: Effect.succeed("complete"),
  readyStateChanges: Stream.make("complete"),
  activeElement: Effect.succeedNone,
  focusChanges: Stream.make(Option.none()),
  querySelector: () => Effect.succeedNone,
  querySelectorAll: () => Effect.succeed([]),
  getElementById: () => Effect.succeedNone,
  events: () => Stream.empty,
});

/**
 * Builds the {@link Document} service over a document; `undefined` builds
 * the service of an empty, loaded document (omit the argument). {@link layer}
 * passes the ambient `document`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * const document = Document.make()
 * console.log(document.supported) // false
 * Effect.runPromise(document.readyState).then(console.log) // "complete"
 * ```
 *
 * @since 0.2.0
 * @category constructors
 */
export const make = (document?: globalThis.Document): DocumentService => {
  if (document === undefined) return unsupported();
  const readActive = () =>
    Option.filter(
      Option.fromNullOr(document.activeElement),
      (element) => element !== document.body,
    );
  return {
    supported: true,
    document: Option.some(document),
    createElement: (localName) =>
      tryDom("createElement", () => document.createElement(localName), "InvalidName"),
    createElementNS: (namespace, qualifiedName) =>
      tryDom(
        "createElementNS",
        () => document.createElementNS(namespace, qualifiedName),
        "InvalidName",
      ),
    readyState: Effect.sync(() => document.readyState),
    readyStateChanges: watch(document, ["readystatechange"], () => document.readyState),
    activeElement: Effect.sync(readActive),
    focusChanges: watch(
      document,
      ["focusin", "focusout"],
      readActive,
      Option.makeEquivalence(Object.is),
    ),
    querySelector: (selector) =>
      tryDom("querySelector", () => Option.fromNullOr(document.querySelector(selector))),
    querySelectorAll: (selector) =>
      tryDom("querySelectorAll", () => Array.fromIterable(document.querySelectorAll(selector))),
    getElementById: (id) => Effect.sync(() => Option.fromNullOr(document.getElementById(id))),
    events: (type, options) =>
      listen<DomEvents.EventOf<globalThis.Document, typeof type> & Event>(document, type, options),
  };
};

/**
 * The {@link Document} service alone over the ambient `document`; an empty,
 * loaded document where there is none. A page usually provides
 * `HtmlDocument.layer` instead, which provides this service too.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.map(Document.Document, (document) => document.supported)
 * Effect.runPromise(Effect.provide(program, Document.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.2.0
 * @category layers
 */
export const layer: Layer.Layer<Document> = Layer.sync(Document, () =>
  make(Option.getOrUndefined(ambientDocument())),
);

/**
 * A refinement from `Element` to instances of a DOM class
 * (`HTMLInputElement`, `SVGSVGElement`, a custom element's class), for
 * {@link querySelector}, {@link querySelectorAll} and {@link getElementById}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document, HtmlDocument } from "@thomasfosterau/effect-platform-browser"
 *
 * // `HTMLCanvasElement` is a page global, so it is read when the effect runs.
 * const canvas = Effect.suspend(() =>
 *   Document.getElementById("chart", Document.instanceOf(HTMLCanvasElement)),
 * )
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(canvas, HtmlDocument.layer)).then(console.log)
 * ```
 *
 * @since 0.2.0
 * @category refinements
 */
export const instanceOf =
  <A extends Element>(constructor: abstract new (...args: never) => A) =>
  (element: Element): element is A =>
    element instanceof constructor;

const ready = Effect.flatMap(Document, (document) => document.readyState);

/**
 * The document's ready state now, from the {@link Document} service.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.provide(Document.readyState, Document.layer)).then(console.log)
 * // "complete" (no document under Node)
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const readyState: Effect.Effect<ReadyState, never, Document> = ready;

/**
 * The document's ready state now, then each change (`readystatechange`).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Stream.runCollect(Stream.take(Document.readyStateChanges, 1))
 * Effect.runPromise(Effect.provide(program, Document.layer)).then(console.log) // ["complete"]
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const readyStateChanges: Stream.Stream<ReadyState, never, Document> = Stream.unwrap(
  Effect.map(Document, (document) => document.readyStateChanges),
);

const READY_STATE_ORDER: Readonly<Record<ReadyState, number>> = {
  loading: 0,
  interactive: 1,
  complete: 2,
};

/**
 * Completes once the document has reached `state` (default
 * `"interactive"`, the moment of `DOMContentLoaded`): at once if it already
 * has, otherwise at the `readystatechange` that reaches it. `"complete"`
 * waits for the page's subresources too (the moment of `load`).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.andThen(Document.awaitReadyState("complete"), Effect.succeed("loaded"))
 * Effect.runPromise(Effect.provide(program, Document.layer)).then(console.log) // "loaded"
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const awaitReadyState = (
  state: Exclude<ReadyState, "loading"> = "interactive",
): Effect.Effect<void, never, Document> =>
  Effect.flatMap(Document, (document) =>
    Stream.runHead(
      Stream.filter(
        document.readyStateChanges,
        (now) => READY_STATE_ORDER[now] >= READY_STATE_ORDER[state],
      ),
    ).pipe(Effect.asVoid),
  );

/**
 * The focused element; `None` when focus is on nothing.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.provide(Document.activeElement, Document.layer)).then((active) =>
 *   console.log(active._tag), // "None"
 * )
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const activeElement: Effect.Effect<Option.Option<Element>, never, Document> = Effect.flatMap(
  Document,
  (document) => document.activeElement,
);

/**
 * The focused element now, then each change (`focusin` / `focusout`).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Stream.runCollect(Stream.take(Document.focusChanges, 1))
 * Effect.runPromise(Effect.provide(program, Document.layer)).then(console.log)
 * // [{ _id: "Option", _tag: "None" }]
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const focusChanges: Stream.Stream<Option.Option<Element>, never, Document> = Stream.unwrap(
  Effect.map(Document, (document) => document.focusChanges),
);

/**
 * The first element matching `selector`, in document order; `None` when
 * none does. With a `refinement` (such as {@link instanceOf} or
 * `HtmlElement.is`), `None` too when the first match is not one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * // `Option<HTMLInputElement>`: `None` if `#email` is missing, or is not an input.
 * const email = Document.querySelector("#email", HtmlElement.is("input"))
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(email, HtmlDocument.layer)).then(console.log)
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export function querySelector(
  selector: string,
): Effect.Effect<Option.Option<Element>, DomError, Document>;
export function querySelector<A extends Element>(
  selector: string,
  refinement: Predicate.Refinement<Element, A>,
): Effect.Effect<Option.Option<A>, DomError, Document>;
export function querySelector(
  selector: string,
  predicate: Predicate.Predicate<Element> = constTrue,
): Effect.Effect<Option.Option<Element>, DomError, Document> {
  return Effect.flatMap(Document, (document) =>
    Effect.map(document.querySelector(selector), Option.filter(predicate)),
  );
}

/**
 * Every element matching `selector`, in document order. With a
 * `refinement`, only the matches that are one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document, HtmlDocument } from "@thomasfosterau/effect-platform-browser"
 *
 * const count = Effect.map(Document.querySelectorAll("li"), (items) => items.length)
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(count, HtmlDocument.layer)).then(console.log)
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export function querySelectorAll(
  selector: string,
): Effect.Effect<ReadonlyArray<Element>, DomError, Document>;
export function querySelectorAll<A extends Element>(
  selector: string,
  refinement: Predicate.Refinement<Element, A>,
): Effect.Effect<ReadonlyArray<A>, DomError, Document>;
export function querySelectorAll(
  selector: string,
  predicate: Predicate.Predicate<Element> = constTrue,
): Effect.Effect<ReadonlyArray<Element>, DomError, Document> {
  return Effect.flatMap(Document, (document) =>
    Effect.map(document.querySelectorAll(selector), Array.filter(predicate)),
  );
}

/**
 * The element whose `id` is `id`; `None` when there is none. With a
 * `refinement`, `None` too when it is not one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document, HtmlDocument } from "@thomasfosterau/effect-platform-browser"
 *
 * const app = Document.getElementById("app")
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(app, HtmlDocument.layer)).then(console.log)
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export function getElementById(id: string): Effect.Effect<Option.Option<Element>, never, Document>;
export function getElementById<A extends Element>(
  id: string,
  refinement: Predicate.Refinement<Element, A>,
): Effect.Effect<Option.Option<A>, never, Document>;
export function getElementById(
  id: string,
  predicate: Predicate.Predicate<Element> = constTrue,
): Effect.Effect<Option.Option<Element>, never, Document> {
  return Effect.flatMap(Document, (document) =>
    Effect.map(document.getElementById(id), Option.filter(predicate)),
  );
}

/**
 * Every `type` event the document fires, typed by the DOM lib's
 * `DocumentEventMap` (`"keydown"` is a stream of `KeyboardEvent`). See
 * `DomEvents.events` for the options; with no `document`, an empty stream.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Stream.runCollect(Document.events("keydown"))
 * Effect.runPromise(Effect.provide(program, Document.layer)).then(console.log) // [] (no document under Node)
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const events = <K extends DomEvents.EventTypeOf<globalThis.Document>>(
  type: K,
  options?: DomEvents.EventOptions<DomEvents.EventOf<globalThis.Document, K>>,
): Stream.Stream<DomEvents.EventOf<globalThis.Document, K>, never, Document> =>
  Stream.unwrap(Effect.map(Document, (document) => document.events(type, options)));

/** The document's `FontFaceSet` and its realm's `FontFace`, where it has both. */
const fontsOf = (
  service: DocumentService,
): Option.Option<{ readonly fonts: FontFaceSet; readonly FontFace: typeof globalThis.FontFace }> =>
  Option.flatMap(service.document, (document) =>
    Option.zipWith(
      Option.fromNullishOr(document.fonts),
      Option.flatMapNullishOr(Option.fromNullOr(document.defaultView), (view) => view.FontFace),
      (fonts, FontFace) => ({ fonts, FontFace }),
    ),
  );

const withFonts = <A, E, R>(
  operation: string,
  use: (fonts: FontFaceSet, FontFace: typeof globalThis.FontFace) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | DomError, R | Document> =>
  Effect.flatMap(Document, (service) =>
    Option.match(fontsOf(service), {
      onNone: (): Effect.Effect<A, E | DomError, R> =>
        Effect.fail(domError(operation, "Unsupported", undefined)),
      onSome: ({ fonts, FontFace }) => use(fonts, FontFace),
    }),
  );

const FONT_REASONS = {
  SyntaxError: "InvalidName",
} satisfies Readonly<Record<string, DomErrorReason>>;

const tryFontPromise = <A>(operation: string, run: () => Promise<A>): Effect.Effect<A, DomError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => domError(operation, reasonOf(cause, FONT_REASONS, "Failed"), cause),
  });

/**
 * Completes once the document has finished loading its fonts
 * (`document.fonts.ready`): every font its layout needs so far has loaded or
 * failed. Completes at once with no document or no Font Loading API.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * // Measure text only once the web fonts are in.
 * const program = Effect.andThen(Document.fontsReady, Effect.log("fonts ready"))
 * Effect.runPromise(Effect.provide(program, Document.layer)) // at once under Node
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const fontsReady: Effect.Effect<void, never, Document> = Effect.catchTag(
  withFonts("fontsReady", (fonts) => tryFontPromise("fontsReady", () => fonts.ready)),
  "DomError",
  () => Effect.void,
);

/**
 * Loads the fonts `font` (a CSS `font` shorthand, `"bold 16px Inter"`) names,
 * for `text` where given (the characters to render, which picks the
 * `unicode-range` faces), and answers with the faces it loaded; none when no
 * declared face matches. Fails `InvalidName` for a `font` that does not
 * parse, `Failed` when a face fails to load, and `Unsupported` with no
 * document or no Font Loading API.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Document.loadFont("16px Inter", "Hello")
 * Effect.runPromise(Effect.flip(Effect.provide(program, Document.layer))).then((error) =>
 *   console.log(error.reason), // "Unsupported" under Node
 * )
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const loadFont = (
  font: string,
  text?: string,
): Effect.Effect<ReadonlyArray<FontFace>, DomError, Document> =>
  withFonts("loadFont", (fonts) =>
    tryFontPromise("loadFont", () =>
      text === undefined ? fonts.load(font) : fonts.load(font, text),
    ),
  );

/**
 * Loads a font face, adds it to the document's fonts for the life of the
 * scope, and removes it when the scope closes. `source` is a CSS `src`
 * value (`url(/inter.woff2) format("woff2")`) or the font's bytes. Fails
 * `InvalidName` for a descriptor that does not parse, `Failed` when the face
 * fails to load, and `Unsupported` with no document or no Font Loading API.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.scoped(
 *   Effect.andThen(
 *     Document.addFont("Inter", 'url(/inter.woff2) format("woff2")', { weight: "100 900" }),
 *     Effect.log("Inter is in the document's fonts"),
 *   ),
 * )
 * Effect.runPromise(Effect.flip(Effect.provide(program, Document.layer))).then((error) =>
 *   console.log(error.reason), // "Unsupported" under Node
 * )
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const addFont = (
  family: string,
  source: string | ArrayBuffer | ArrayBufferView<ArrayBuffer>,
  descriptors?: FontFaceDescriptors,
): Effect.Effect<FontFace, DomError, Scope.Scope | Document> =>
  withFonts("addFont", (fonts, FontFace) =>
    Effect.gen(function* () {
      const face = yield* tryDom(
        "addFont",
        () => new FontFace(family, source, descriptors),
        "InvalidName",
      );
      // A face's bytes that do not parse reject with `SyntaxError` too: a load
      // failure, not a bad name.
      yield* Effect.tryPromise({
        try: () => face.load(),
        catch: (cause) => domError("addFont", "Failed", cause),
      });
      return yield* Effect.acquireRelease(
        Effect.sync(() => {
          fonts.add(face);
          return face;
        }),
        () => Effect.sync(() => fonts.delete(face)),
      );
    }),
  );
