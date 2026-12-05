/**
 * The page's `document` as an Effect service: its title, its ready state
 * and the wait for it, the focused element, element queries that read
 * `Option` where the DOM reads `null`, and its events as streams.
 *
 * A context with no `document` (a worker, a server render) reads as an
 * empty document that has finished loading: queries find nothing, the
 * title is empty, a wait for the ready state completes at once, and
 * `setTitle` fails `Unsupported`.
 *
 * Elements are read through {@link ElementLike}; narrow one to the DOM
 * class you need with {@link instanceOf}, which keeps the narrowing checked.
 *
 * @since 0.2.0
 */
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { constTrue } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as P from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as DomEvents from "./DomEvents.ts";
import { reasonOf, watch } from "./internal/dom.ts";
import { listen } from "./internal/events.ts";
import { ambientDocument } from "./internal/globals.ts";

/**
 * The structural slice of an `Element` the service hands back. Every DOM
 * `Element` satisfies it; narrow it with {@link instanceOf}.
 *
 * @since 0.2.0
 * @category models
 */
export interface ElementLike extends DomEvents.EventTargetLike {
  readonly tagName: string;
  readonly id: string;
}

/**
 * The structural slice of `document` the service uses. `activeElement`,
 * `body` and the single-element queries are `null` (the platform's own
 * spelling) where there is none; the service reads them as `Option`.
 *
 * @since 0.2.0
 * @category models
 */
export interface DocumentLike extends DomEvents.EventTargetLike {
  title: string;
  readonly readyState: DocumentReadyState;
  readonly activeElement: ElementLike | null;
  readonly body: ElementLike | null;
  querySelector(selectors: string): ElementLike | null;
  querySelectorAll(selectors: string): Iterable<ElementLike>;
  getElementById(elementId: string): ElementLike | null;
}

/**
 * Why a document call failed.
 *
 * - `Unsupported` — the context has no `document`.
 * - `InvalidSelector` — the selector does not parse (a `SyntaxError`).
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.2.0
 * @category errors
 */
export type DocumentErrorReason = "Unsupported" | "InvalidSelector" | "Failed";

/**
 * A document call that failed. `cause` carries the platform's exception,
 * where there was one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.flip(Document.make().setTitle("Inbox"))).then((error) =>
 *   console.log(error.reason), // "Unsupported"
 * )
 * ```
 *
 * @since 0.2.0
 * @category errors
 */
export class DocumentError extends Schema.TaggedError<
  DocumentError,
  { readonly brand: unique symbol }
>()("DocumentError", {
  reason: Schema.Literals(["Unsupported", "InvalidSelector", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const documentError = (reason: DocumentErrorReason, cause: unknown) =>
  new DocumentError({ reason, cause, message: `document: ${reason}` });

const REJECTION_REASONS = {
  SyntaxError: "InvalidSelector",
} satisfies Readonly<Record<string, DocumentErrorReason>>;

/**
 * The document service. Provide {@link layer} in a page, or
 * `TestDocument.layer` from `@thomasfosterau/effect-platform-browser/BrowserTesting`
 * in tests.
 *
 * - `supported` — whether the context has a `document`.
 * - `title` / `setTitle` — the document's title.
 * - `readyState` — `"loading"`, `"interactive"` (parsed; the moment of
 *   `DOMContentLoaded`) or `"complete"` (loaded); `readyStateChanges` — it
 *   now, then each change.
 * - `activeElement` — the focused element; `None` when focus is on nothing
 *   (the DOM reports the body then). `focusChanges` — it now, then each
 *   change.
 * - `querySelector`, `querySelectorAll`, `getElementById` — element queries;
 *   a selector that does not parse fails `InvalidSelector`.
 * - `events` — every `type` event the document fires, as
 *   `DomEvents.events` gives them.
 *
 * @since 0.2.0
 * @category services
 */
export class Document extends Context.Service<
  Document,
  {
    readonly supported: boolean;
    readonly title: Effect.Effect<string>;
    readonly setTitle: (title: string) => Effect.Effect<void, DocumentError>;
    readonly readyState: Effect.Effect<DocumentReadyState>;
    readonly readyStateChanges: Stream.Stream<DocumentReadyState>;
    readonly activeElement: Effect.Effect<Option.Option<ElementLike>>;
    readonly focusChanges: Stream.Stream<Option.Option<ElementLike>>;
    readonly querySelector: (
      selector: string,
    ) => Effect.Effect<Option.Option<ElementLike>, DocumentError>;
    readonly querySelectorAll: (
      selector: string,
    ) => Effect.Effect<ReadonlyArray<ElementLike>, DocumentError>;
    readonly getElementById: (id: string) => Effect.Effect<Option.Option<ElementLike>>;
    readonly events: <K extends DomEvents.EventTypeOf<globalThis.Document>>(
      type: K,
      options?: DomEvents.EventOptions<DomEvents.EventOf<globalThis.Document, K>>,
    ) => Stream.Stream<DomEvents.EventOf<globalThis.Document, K>>;
  }
>()("@thomasfosterau/effect-platform-browser/Document") {}

const unsupported = (): Document["Service"] =>
  Document.of({
    supported: false,
    title: Effect.succeed(""),
    setTitle: () => Effect.fail(documentError("Unsupported", undefined)),
    readyState: Effect.succeed("complete"),
    readyStateChanges: Stream.make("complete"),
    activeElement: Effect.succeedNone,
    focusChanges: Stream.make(Option.none()),
    querySelector: () => Effect.succeedNone,
    querySelectorAll: () => Effect.succeed([]),
    getElementById: () => Effect.succeedNone,
    events: () => Stream.empty,
  });

/** Runs a query, mapping a selector the platform refuses onto the error. */
const query = <A>(run: () => A): Effect.Effect<A, DocumentError> =>
  Effect.try({
    try: run,
    catch: (cause) => documentError(reasonOf(cause, REJECTION_REASONS, "Failed"), cause),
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
export const make = (document?: DocumentLike): Document["Service"] => {
  if (document === undefined) return unsupported();
  const readActive = () =>
    Option.filter(
      Option.fromNullOr(document.activeElement),
      (element) => element !== document.body,
    );
  return Document.of({
    supported: true,
    title: Effect.sync(() => document.title),
    setTitle: (title) =>
      Effect.sync(() => {
        document.title = title;
      }),
    readyState: Effect.sync(() => document.readyState),
    readyStateChanges: watch(document, ["readystatechange"], () => document.readyState),
    activeElement: Effect.sync(readActive),
    focusChanges: watch(
      document,
      ["focusin", "focusout"],
      readActive,
      Option.makeEquivalence(Object.is),
    ),
    querySelector: (selector) => query(() => Option.fromNullOr(document.querySelector(selector))),
    querySelectorAll: (selector) =>
      query(() => Arr.fromIterable(document.querySelectorAll(selector))),
    getElementById: (id) => Effect.sync(() => Option.fromNullOr(document.getElementById(id))),
    events: (type, options) =>
      listen<DomEvents.EventOf<globalThis.Document, typeof type> & Event>(document, type, options),
  });
};

/**
 * The {@link Document} service over the ambient `document`; an empty,
 * loaded document where there is none.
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
 * A refinement from {@link ElementLike} to instances of a DOM class
 * (`HTMLInputElement`, `SVGSVGElement`, …), for {@link querySelector},
 * {@link querySelectorAll} and {@link getElementById}.
 *
 * @example
 * ```ts
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 *
 * class Fake extends EventTarget {
 *   readonly tagName = "INPUT"
 *   readonly id = "email"
 * }
 * console.log(Document.instanceOf(Fake)(new Fake())) // true
 * ```
 *
 * @since 0.2.0
 * @category refinements
 */
export const instanceOf =
  <A>(constructor: abstract new (...args: never) => A) =>
  (element: ElementLike): element is ElementLike & A =>
    element instanceof constructor;

/**
 * The document's title, from the {@link Document} service.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * Effect.runPromise(Effect.provide(Document.title, TestDocument.layer({ title: "Inbox" }))).then(
 *   console.log, // "Inbox"
 * )
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const title: Effect.Effect<string, never, Document> = Effect.flatMap(
  Document,
  (document) => document.title,
);

/**
 * Sets the document's title.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.andThen(Document.setTitle("(3) Inbox"), Document.title)
 * Effect.runPromise(Effect.provide(program, TestDocument.layer())).then(console.log) // "(3) Inbox"
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const setTitle = (next: string): Effect.Effect<void, DocumentError, Document> =>
  Effect.flatMap(Document, (document) => document.setTitle(next));

/**
 * The document's ready state now, from the {@link Document} service.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * Effect.runPromise(
 *   Effect.provide(Document.readyState, TestDocument.layer({ readyState: "loading" })),
 * ).then(console.log) // "loading"
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const readyState: Effect.Effect<DocumentReadyState, never, Document> = Effect.flatMap(
  Document,
  (document) => document.readyState,
);

/**
 * The document's ready state now, then each change (`readystatechange`).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Stream.runCollect(Stream.take(Document.readyStateChanges, 1))
 * Effect.runPromise(Effect.provide(program, TestDocument.layer())).then(console.log) // ["complete"]
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const readyStateChanges: Stream.Stream<DocumentReadyState, never, Document> = Stream.unwrap(
  Effect.map(Document, (document) => document.readyStateChanges),
);

const READY_STATE_ORDER: Readonly<Record<DocumentReadyState, number>> = {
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
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.andThen(Document.awaitReadyState("complete"), Effect.succeed("loaded"))
 * Effect.runPromise(Effect.provide(program, TestDocument.layer())).then(console.log) // "loaded"
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const awaitReadyState = (
  state: Exclude<DocumentReadyState, "loading"> = "interactive",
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
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestDocument.Control
 *   const search = yield* control.append("input", { id: "search" })
 *   yield* control.focus(search)
 *   return yield* Document.activeElement
 * })
 * Effect.runPromise(Effect.provide(program, TestDocument.layer())).then((active) =>
 *   console.log(active._tag), // "Some"
 * )
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const activeElement: Effect.Effect<
  Option.Option<ElementLike>,
  never,
  Document
> = Effect.flatMap(Document, (document) => document.activeElement);

/**
 * The focused element now, then each change (`focusin` / `focusout`).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Stream.runCollect(Stream.take(Document.focusChanges, 1))
 * Effect.runPromise(Effect.provide(program, TestDocument.layer())).then(console.log)
 * // [{ _id: "Option", _tag: "None" }]
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const focusChanges: Stream.Stream<
  Option.Option<ElementLike>,
  never,
  Document
> = Stream.unwrap(Effect.map(Document, (document) => document.focusChanges));

/**
 * The first element matching `selector`, in document order; `None` when
 * none does. With a `refinement` (such as {@link instanceOf}), `None` too
 * when the first match is not one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestDocument.Control
 *   yield* control.append("button", { classes: ["primary"] })
 *   return yield* Document.querySelector("button.primary")
 * })
 * Effect.runPromise(Effect.provide(program, TestDocument.layer())).then((button) =>
 *   console.log(button._tag), // "Some"
 * )
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export function querySelector(
  selector: string,
): Effect.Effect<Option.Option<ElementLike>, DocumentError, Document>;
export function querySelector<A extends ElementLike>(
  selector: string,
  refinement: P.Refinement<ElementLike, A>,
): Effect.Effect<Option.Option<A>, DocumentError, Document>;
export function querySelector(
  selector: string,
  predicate: P.Predicate<ElementLike> = constTrue,
): Effect.Effect<Option.Option<ElementLike>, DocumentError, Document> {
  return Effect.flatMap(Document, (document) =>
    Effect.map(document.querySelector(selector), Option.filter(predicate)),
  );
}

/**
 * Every element matching `selector`, in document order. With a
 * `refinement` (such as {@link instanceOf}), only the matches that are one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestDocument.Control
 *   yield* control.append("li")
 *   yield* control.append("li")
 *   return yield* Document.querySelectorAll("li")
 * })
 * Effect.runPromise(Effect.provide(program, TestDocument.layer())).then((items) =>
 *   console.log(items.length), // 2
 * )
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export function querySelectorAll(
  selector: string,
): Effect.Effect<ReadonlyArray<ElementLike>, DocumentError, Document>;
export function querySelectorAll<A extends ElementLike>(
  selector: string,
  refinement: P.Refinement<ElementLike, A>,
): Effect.Effect<ReadonlyArray<A>, DocumentError, Document>;
export function querySelectorAll(
  selector: string,
  predicate: P.Predicate<ElementLike> = constTrue,
): Effect.Effect<ReadonlyArray<ElementLike>, DocumentError, Document> {
  return Effect.flatMap(Document, (document) =>
    Effect.map(document.querySelectorAll(selector), Arr.filter(predicate)),
  );
}

/**
 * The element whose `id` is `id`; `None` when there is none. With a
 * `refinement` (such as {@link instanceOf}), `None` too when it is not one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestDocument.Control
 *   yield* control.append("main", { id: "app" })
 *   return yield* Document.getElementById("app")
 * })
 * Effect.runPromise(Effect.provide(program, TestDocument.layer())).then((app) =>
 *   console.log(app._tag), // "Some"
 * )
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export function getElementById(
  id: string,
): Effect.Effect<Option.Option<ElementLike>, never, Document>;
export function getElementById<A extends ElementLike>(
  id: string,
  refinement: P.Refinement<ElementLike, A>,
): Effect.Effect<Option.Option<A>, never, Document>;
export function getElementById(
  id: string,
  predicate: P.Predicate<ElementLike> = constTrue,
): Effect.Effect<Option.Option<ElementLike>, never, Document> {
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
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestDocument.Control
 *   const fiber = yield* Effect.forkChild(Stream.runCollect(Stream.take(Document.events("copy"), 1)))
 *   yield* Effect.yieldNow
 *   yield* control.dispatch(new Event("copy"))
 *   return (yield* Fiber.join(fiber)).map((event) => event.type)
 * })
 * Effect.runPromise(Effect.provide(program, TestDocument.layer())).then(console.log) // ["copy"]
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
