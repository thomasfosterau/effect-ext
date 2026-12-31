/**
 * HTML elements, made and used through Effect: `make` creates an element
 * through the `HtmlDocument` service, typed by its tag (`make("input")` is
 * an `Effect` of an {@link HtmlInputElement}), with its attributes and
 * children; `is` narrows a queried `Element` by tag; `focus`, `blur` and
 * `click` act on one.
 *
 * Every HTML element class the DOM defines has a type here, named in
 * Effect's casing (`HTMLInputElement` is {@link HtmlInputElement}).
 * Attributes, children and `mount` are `Element`'s, and apply to these too.
 *
 * @since 0.2.0
 */
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Predicate from "effect/Predicate";
import type { DomError } from "./Document.ts";
import { decorate, type MakeOptions } from "./Element.ts";
import { HtmlDocument } from "./HtmlDocument.ts";

/**
 * A tag name the DOM lib maps to an element class (`"input"`, `"a"`, …).
 *
 * @since 0.2.0
 * @category models
 */
export type TagName = keyof HTMLElementTagNameMap;

/**
 * The element class for a tag (`ElementOf<"input">` is
 * {@link HtmlInputElement}).
 *
 * @since 0.2.0
 * @category models
 */
export type ElementOf<K extends TagName> = HTMLElementTagNameMap[K];

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";

/**
 * A new, detached HTML element for `tagName`, made by the `HtmlDocument`
 * service and typed by the tag, with `options`' attributes and children. A
 * tag the DOM lib does not know (a custom element) makes an
 * {@link HtmlElement}. Fails `InvalidName` for a name the DOM refuses, and
 * `Unsupported` with no document.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * // An `Effect` of an `HtmlInputElement`.
 * const email = HtmlElement.make("input", { attributes: { type: "email", name: "email" } })
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(email, HtmlDocument.layer)).then((input) =>
 *   console.log(input.type), // "email"
 * )
 * ```
 *
 * @since 0.2.0
 * @category constructors
 */
export function make<K extends TagName>(
  tagName: K,
  options?: MakeOptions,
): Effect.Effect<ElementOf<K>, DomError, HtmlDocument>;
export function make(
  tagName: string,
  options?: MakeOptions,
): Effect.Effect<HtmlElement, DomError, HtmlDocument>;
export function make(
  tagName: string,
  options?: MakeOptions,
): Effect.Effect<HtmlElement, DomError, HtmlDocument> {
  return Effect.flatMap(HtmlDocument, (html) =>
    Effect.flatMap(html.createElement(tagName), (element) => decorate(element, options)),
  );
}

/**
 * A refinement from `Element` to the HTML element class for `tagName`: an
 * element in the HTML namespace with that local name. For a query
 * (`Document.querySelector("#email", HtmlElement.is("input"))`); unlike
 * `instanceof`, it reads no global, so it holds across frames.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * // `Option<HTMLButtonElement>`
 * const submit = Document.querySelector("form [type=submit]", HtmlElement.is("button"))
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(submit, HtmlDocument.layer)).then(console.log)
 * ```
 *
 * @since 0.2.0
 * @category refinements
 */
export const is =
  <K extends TagName>(tagName: K) =>
  (element: Element): element is ElementOf<K> =>
    element.namespaceURI === HTML_NAMESPACE && element.localName === tagName;

/**
 * Focuses `element`, as `element.focus(options)` does.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { Document, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * const focusSearch = Document.querySelector("#search", HtmlElement.is("input")).pipe(
 *   Effect.flatMap(
 *     Option.match({
 *       onNone: () => Effect.void,
 *       onSome: (input) => HtmlElement.focus(input, { preventScroll: true }),
 *     }),
 *   ),
 * )
 * Effect.runPromise(Effect.provide(focusSearch, HtmlDocument.layer)) // nothing to focus under Node
 * ```
 *
 * @since 0.2.0
 * @category combinators
 */
export const focus: {
  (options?: FocusOptions): (element: HtmlElement) => Effect.Effect<void>;
  (element: HtmlElement, options?: FocusOptions): Effect.Effect<void>;
} = dual(
  // An element, never a `FocusOptions`, has a `tagName`; read structurally,
  // as an element from another frame fails `instanceof`.
  (args) => Predicate.hasProperty(args[0], "tagName"),
  (element: HtmlElement, options?: FocusOptions) => Effect.sync(() => element.focus(options)),
);

/**
 * Takes focus away from `element`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { Document, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * const blurSearch = Document.querySelector("#search", HtmlElement.is("input")).pipe(
 *   Effect.flatMap(Option.match({ onNone: () => Effect.void, onSome: HtmlElement.blur })),
 * )
 * Effect.runPromise(Effect.provide(blurSearch, HtmlDocument.layer)) // nothing to blur under Node
 * ```
 *
 * @since 0.2.0
 * @category combinators
 */
export const blur = (element: HtmlElement): Effect.Effect<void> =>
  Effect.sync(() => element.blur());

/**
 * Clicks `element`, as `element.click()` does: fires `click`, and runs
 * the element's activation behaviour (a link follows, a checkbox toggles).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * const checked = HtmlElement.make("input", { attributes: { type: "checkbox" } }).pipe(
 *   Effect.tap(HtmlElement.click),
 *   Effect.map((box) => box.checked),
 * )
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(checked, HtmlDocument.layer)).then(console.log) // true
 * ```
 *
 * @since 0.2.0
 * @category combinators
 */
export const click = (element: HtmlElement): Effect.Effect<void> =>
  Effect.sync(() => element.click());

/**
 * The DOM's `HTMLAnchorElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlAnchorElement = globalThis.HTMLAnchorElement;

/**
 * The DOM's `HTMLAreaElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlAreaElement = globalThis.HTMLAreaElement;

/**
 * The DOM's `HTMLAudioElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlAudioElement = globalThis.HTMLAudioElement;

/**
 * The DOM's `HTMLBRElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlBRElement = globalThis.HTMLBRElement;

/**
 * The DOM's `HTMLBaseElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlBaseElement = globalThis.HTMLBaseElement;

/**
 * The DOM's `HTMLBodyElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlBodyElement = globalThis.HTMLBodyElement;

/**
 * The DOM's `HTMLButtonElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlButtonElement = globalThis.HTMLButtonElement;

/**
 * The DOM's `HTMLCanvasElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlCanvasElement = globalThis.HTMLCanvasElement;

/**
 * The DOM's `HTMLDListElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlDListElement = globalThis.HTMLDListElement;

/**
 * The DOM's `HTMLDataElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlDataElement = globalThis.HTMLDataElement;

/**
 * The DOM's `HTMLDataListElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlDataListElement = globalThis.HTMLDataListElement;

/**
 * The DOM's `HTMLDetailsElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlDetailsElement = globalThis.HTMLDetailsElement;

/**
 * The DOM's `HTMLDialogElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlDialogElement = globalThis.HTMLDialogElement;

/**
 * The DOM's `HTMLDirectoryElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlDirectoryElement = globalThis.HTMLDirectoryElement;

/**
 * The DOM's `HTMLDivElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlDivElement = globalThis.HTMLDivElement;

/**
 * The DOM's `HTMLElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlElement = globalThis.HTMLElement;

/**
 * The DOM's `HTMLEmbedElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlEmbedElement = globalThis.HTMLEmbedElement;

/**
 * The DOM's `HTMLFieldSetElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlFieldSetElement = globalThis.HTMLFieldSetElement;

/**
 * The DOM's `HTMLFontElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlFontElement = globalThis.HTMLFontElement;

/**
 * The DOM's `HTMLFormElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlFormElement = globalThis.HTMLFormElement;

/**
 * The DOM's `HTMLFrameElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlFrameElement = globalThis.HTMLFrameElement;

/**
 * The DOM's `HTMLFrameSetElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlFrameSetElement = globalThis.HTMLFrameSetElement;

/**
 * The DOM's `HTMLHRElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlHRElement = globalThis.HTMLHRElement;

/**
 * The DOM's `HTMLHeadElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlHeadElement = globalThis.HTMLHeadElement;

/**
 * The DOM's `HTMLHeadingElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlHeadingElement = globalThis.HTMLHeadingElement;

/**
 * The DOM's `HTMLHtmlElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlHtmlElement = globalThis.HTMLHtmlElement;

/**
 * The DOM's `HTMLIFrameElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlIFrameElement = globalThis.HTMLIFrameElement;

/**
 * The DOM's `HTMLImageElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlImageElement = globalThis.HTMLImageElement;

/**
 * The DOM's `HTMLInputElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlInputElement = globalThis.HTMLInputElement;

/**
 * The DOM's `HTMLLIElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlLIElement = globalThis.HTMLLIElement;

/**
 * The DOM's `HTMLLabelElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlLabelElement = globalThis.HTMLLabelElement;

/**
 * The DOM's `HTMLLegendElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlLegendElement = globalThis.HTMLLegendElement;

/**
 * The DOM's `HTMLLinkElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlLinkElement = globalThis.HTMLLinkElement;

/**
 * The DOM's `HTMLMapElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlMapElement = globalThis.HTMLMapElement;

/**
 * The DOM's `HTMLMarqueeElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlMarqueeElement = globalThis.HTMLMarqueeElement;

/**
 * The DOM's `HTMLMediaElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlMediaElement = globalThis.HTMLMediaElement;

/**
 * The DOM's `HTMLMenuElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlMenuElement = globalThis.HTMLMenuElement;

/**
 * The DOM's `HTMLMetaElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlMetaElement = globalThis.HTMLMetaElement;

/**
 * The DOM's `HTMLMeterElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlMeterElement = globalThis.HTMLMeterElement;

/**
 * The DOM's `HTMLModElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlModElement = globalThis.HTMLModElement;

/**
 * The DOM's `HTMLOListElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlOListElement = globalThis.HTMLOListElement;

/**
 * The DOM's `HTMLObjectElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlObjectElement = globalThis.HTMLObjectElement;

/**
 * The DOM's `HTMLOptGroupElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlOptGroupElement = globalThis.HTMLOptGroupElement;

/**
 * The DOM's `HTMLOptionElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlOptionElement = globalThis.HTMLOptionElement;

/**
 * The DOM's `HTMLOutputElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlOutputElement = globalThis.HTMLOutputElement;

/**
 * The DOM's `HTMLParagraphElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlParagraphElement = globalThis.HTMLParagraphElement;

/**
 * The DOM's `HTMLParamElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlParamElement = globalThis.HTMLParamElement;

/**
 * The DOM's `HTMLPictureElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlPictureElement = globalThis.HTMLPictureElement;

/**
 * The DOM's `HTMLPreElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlPreElement = globalThis.HTMLPreElement;

/**
 * The DOM's `HTMLProgressElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlProgressElement = globalThis.HTMLProgressElement;

/**
 * The DOM's `HTMLQuoteElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlQuoteElement = globalThis.HTMLQuoteElement;

/**
 * The DOM's `HTMLScriptElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlScriptElement = globalThis.HTMLScriptElement;

/**
 * The DOM's `HTMLSelectElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlSelectElement = globalThis.HTMLSelectElement;

/**
 * The DOM's `HTMLSlotElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlSlotElement = globalThis.HTMLSlotElement;

/**
 * The DOM's `HTMLSourceElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlSourceElement = globalThis.HTMLSourceElement;

/**
 * The DOM's `HTMLSpanElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlSpanElement = globalThis.HTMLSpanElement;

/**
 * The DOM's `HTMLStyleElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlStyleElement = globalThis.HTMLStyleElement;

/**
 * The DOM's `HTMLTableCaptionElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlTableCaptionElement = globalThis.HTMLTableCaptionElement;

/**
 * The DOM's `HTMLTableCellElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlTableCellElement = globalThis.HTMLTableCellElement;

/**
 * The DOM's `HTMLTableColElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlTableColElement = globalThis.HTMLTableColElement;

/**
 * The DOM's `HTMLTableElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlTableElement = globalThis.HTMLTableElement;

/**
 * The DOM's `HTMLTableRowElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlTableRowElement = globalThis.HTMLTableRowElement;

/**
 * The DOM's `HTMLTableSectionElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlTableSectionElement = globalThis.HTMLTableSectionElement;

/**
 * The DOM's `HTMLTemplateElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlTemplateElement = globalThis.HTMLTemplateElement;

/**
 * The DOM's `HTMLTextAreaElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlTextAreaElement = globalThis.HTMLTextAreaElement;

/**
 * The DOM's `HTMLTimeElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlTimeElement = globalThis.HTMLTimeElement;

/**
 * The DOM's `HTMLTitleElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlTitleElement = globalThis.HTMLTitleElement;

/**
 * The DOM's `HTMLTrackElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlTrackElement = globalThis.HTMLTrackElement;

/**
 * The DOM's `HTMLUListElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlUListElement = globalThis.HTMLUListElement;

/**
 * The DOM's `HTMLUnknownElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlUnknownElement = globalThis.HTMLUnknownElement;

/**
 * The DOM's `HTMLVideoElement`.
 *
 * @since 0.2.0
 * @category element types
 */
export type HtmlVideoElement = globalThis.HTMLVideoElement;
