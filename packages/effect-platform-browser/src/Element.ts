/**
 * DOM elements, made and changed through Effect: `make` creates an element
 * through the `Document` service, with its attributes and children, and
 * every change that can throw (`setAttribute`, `append`) fails with a
 * `DomError` instead. `mount` attaches an element for the lifetime of a
 * `Scope`.
 *
 * HTML elements, typed by tag, are `HtmlElement`'s.
 *
 * @since 0.2.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import type * as Scope from "effect/Scope";
import { Document, type DomError, tryDom } from "./Document.ts";

/**
 * What a new element starts with: `attributes` set in order, then
 * `children` (nodes, or strings as text) appended in order.
 *
 * @since 0.2.0
 * @category models
 */
export interface MakeOptions {
  readonly attributes?: Readonly<Record<string, string>>;
  readonly children?: ReadonlyArray<Node | string>;
}

/**
 * Sets `options`' attributes on `element`, then appends its children.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Element, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * const home = Effect.flatMap(HtmlElement.make("a"), (link) =>
 *   Element.decorate(link, { attributes: { href: "/" }, children: ["Home"] }),
 * )
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(home, HtmlDocument.layer)).then((a) => console.log(a.outerHTML)) // '<a href="/">Home</a>'
 * ```
 *
 * @since 0.2.0
 * @category combinators
 */
export const decorate = <E extends Element>(
  element: E,
  options: MakeOptions = {},
): Effect.Effect<E, DomError> =>
  Effect.gen(function* () {
    yield* Effect.forEach(
      Record.toEntries(options.attributes ?? {}),
      ([name, value]) => setAttribute(element, name, value),
      // In order: a later attribute may depend on an earlier one (`type`
      // before `value` on an input).
      { concurrency: 1, discard: true },
    );
    yield* append(element, options.children ?? []);

    return element;
  });

/**
 * A new, detached element named `localName`, made by the `Document`
 * service, with `options`' attributes and children. Fails `InvalidName`
 * for a name the DOM refuses, and `Unsupported` with no document.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Element, HtmlDocument } from "@thomasfosterau/effect-platform-browser"
 *
 * const card = Element.make("section", { attributes: { class: "card" }, children: ["Hello"] })
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(card, HtmlDocument.layer)).then((section) =>
 *   console.log(section.outerHTML), // '<section class="card">Hello</section>'
 * )
 * ```
 *
 * @since 0.2.0
 * @category constructors
 */
export const make = (
  localName: string,
  options?: MakeOptions,
): Effect.Effect<Element, DomError, Document> =>
  Effect.flatMap(Document, (document) =>
    Effect.flatMap(document.createElement(localName), (element) => decorate(element, options)),
  );

/**
 * A new, detached element in `namespace` (SVG, MathML, …), with
 * `options`' attributes and children.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Element, HtmlDocument } from "@thomasfosterau/effect-platform-browser"
 *
 * const dot = Element.makeNS("http://www.w3.org/2000/svg", "circle", { attributes: { r: "4" } })
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(dot, HtmlDocument.layer)).then((circle) =>
 *   console.log(circle.namespaceURI), // "http://www.w3.org/2000/svg"
 * )
 * ```
 *
 * @since 0.2.0
 * @category constructors
 */
export const makeNS = (
  namespace: string,
  qualifiedName: string,
  options?: MakeOptions,
): Effect.Effect<Element, DomError, Document> =>
  Effect.flatMap(Document, (document) =>
    Effect.flatMap(document.createElementNS(namespace, qualifiedName), (element) =>
      decorate(element, options),
    ),
  );

/**
 * The value of `element`'s attribute `name`; `None` when it has none.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Element, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * const type = HtmlElement.make("input", { attributes: { type: "email" } }).pipe(
 *   Effect.flatMap(Element.getAttribute("type")),
 * )
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(type, HtmlDocument.layer)).then(console.log)
 * // { _id: "Option", _tag: "Some", value: "email" }
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const getAttribute: {
  (name: string): (element: Element) => Effect.Effect<Option.Option<string>>;
  (element: Element, name: string): Effect.Effect<Option.Option<string>>;
} = dual(2, (element: Element, name: string) =>
  Effect.sync(() => Option.fromNullOr(element.getAttribute(name))),
);

/**
 * Sets `element`'s attribute `name` to `value`. Fails `InvalidName` for a
 * name the DOM refuses.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Element, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * const toggle = HtmlElement.make("button").pipe(Effect.tap(Element.setAttribute("aria-pressed", "true")))
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(toggle, HtmlDocument.layer)).then((button) =>
 *   console.log(button.getAttribute("aria-pressed")), // "true"
 * )
 * ```
 *
 * @since 0.2.0
 * @category combinators
 */
export const setAttribute: {
  (name: string, value: string): (element: Element) => Effect.Effect<void, DomError>;
  (element: Element, name: string, value: string): Effect.Effect<void, DomError>;
} = dual(3, (element: Element, name: string, value: string) =>
  tryDom("setAttribute", () => element.setAttribute(name, value), "InvalidName"),
);

/**
 * Removes `element`'s attribute `name`; a no-op when it has none.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Element, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * const closed = HtmlElement.make("details", { attributes: { open: "" } }).pipe(
 *   Effect.tap(Element.removeAttribute("open")),
 * )
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(closed, HtmlDocument.layer)).then((details) =>
 *   console.log(details.open), // false
 * )
 * ```
 *
 * @since 0.2.0
 * @category combinators
 */
export const removeAttribute: {
  (name: string): (element: Element) => Effect.Effect<void>;
  (element: Element, name: string): Effect.Effect<void>;
} = dual(2, (element: Element, name: string) => Effect.sync(() => element.removeAttribute(name)));

/**
 * Appends `children` (nodes, or strings as text) to `parent`, in order.
 * Fails `HierarchyRequest` for a child the tree forbids there (`parent`
 * itself, or one of its ancestors).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Element, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * const list = Effect.gen(function* () {
 *   const ul = yield* HtmlElement.make("ul")
 *   const li = yield* HtmlElement.make("li", { children: ["one"] })
 *   yield* Element.append(ul, [li, "and some text"])
 *   return ul
 * })
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(list, HtmlDocument.layer)).then((ul) =>
 *   console.log(ul.childNodes.length), // 2
 * )
 * ```
 *
 * @since 0.2.0
 * @category combinators
 */
export const append: {
  (children: ReadonlyArray<Node | string>): (parent: Element) => Effect.Effect<void, DomError>;
  (parent: Element, children: ReadonlyArray<Node | string>): Effect.Effect<void, DomError>;
} = dual(2, (parent: Element, children: ReadonlyArray<Node | string>) =>
  Array.isReadonlyArrayNonEmpty(children)
    ? tryDom("append", () => parent.append(...children))
    : Effect.void,
);

/**
 * Takes `node` out of its parent; a no-op when it has none.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document, Element, HtmlDocument } from "@thomasfosterau/effect-platform-browser"
 *
 * const dismiss = Effect.flatMap(Document.querySelectorAll(".toast"), (toasts) =>
 *   Effect.forEach(toasts, Element.remove, { discard: true }),
 * )
 * Effect.runPromise(Effect.provide(dismiss, HtmlDocument.layer)) // nothing to remove under Node
 * ```
 *
 * @since 0.2.0
 * @category combinators
 */
export const remove = (node: ChildNode): Effect.Effect<void> => Effect.sync(() => node.remove());

/**
 * Appends `child` to `parent` for the lifetime of the scope (data-last,
 * `mount(parent)` pipes a child in): closing it
 * takes `child` out again, if `parent` still holds it. The fit for an
 * overlay, a toast or a portal that lives as long as the effect showing it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { Element, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * // The dialog is in the page while the effect runs, and gone after.
 * const confirm = Effect.scoped(
 *   Effect.gen(function* () {
 *     const dialog = yield* HtmlElement.make("dialog", { children: ["Saved"] })
 *     const body = yield* HtmlDocument.body
 *     if (Option.isSome(body)) yield* Element.mount(dialog, body.value)
 *     yield* Effect.sleep("2 seconds")
 *   }),
 * )
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(confirm, HtmlDocument.layer))
 * ```
 *
 * @since 0.2.0
 * @category combinators
 */
export const mount: {
  (parent: Element): (child: ChildNode) => Effect.Effect<void, DomError, Scope.Scope>;
  (child: ChildNode, parent: Element): Effect.Effect<void, DomError, Scope.Scope>;
} = dual(2, (child: ChildNode, parent: Element) =>
  Effect.acquireRelease(append(parent, [child]), () =>
    child.parentNode === parent ? remove(child) : Effect.void,
  ),
);
