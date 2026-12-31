/**
 * Shadow roots and constructed stylesheets. `attach` gives an element a
 * shadow root with its stylesheets adopted; `stylesheet` builds a
 * constructed stylesheet from CSS text; `adopt` adopts one into a document
 * or shadow root for the life of a scope.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import type * as Scope from "effect/Scope";
import { Document, type DomError, domError, tryDom } from "./Document.ts";

/**
 * A stylesheet to adopt: a constructed `CSSStyleSheet`, or CSS text to build
 * one from.
 *
 * @since 0.15.0
 * @category models
 */
export type Style = CSSStyleSheet | string;

/**
 * What {@link attach} takes: the platform's `ShadowRootInit`, plus `styles`
 * to adopt into the new root, in order.
 *
 * @since 0.15.0
 * @category models
 */
export interface AttachOptions extends ShadowRootInit {
  readonly styles?: ReadonlyArray<Style>;
}

/** The `CSSStyleSheet` constructor of `document`'s realm, where it takes `replaceSync`. */
const sheetConstructor = (
  document: globalThis.Document,
): Option.Option<typeof globalThis.CSSStyleSheet> =>
  Option.filter(
    Option.flatMapNullishOr(Option.fromNullOr(document.defaultView), (view) => view.CSSStyleSheet),
    (Sheet) => "replaceSync" in Sheet.prototype,
  );

const build = (
  operation: string,
  document: globalThis.Document,
  css: string,
): Effect.Effect<CSSStyleSheet, DomError> =>
  Option.match(sheetConstructor(document), {
    onNone: () => Effect.fail(domError(operation, "Unsupported", undefined)),
    onSome: (Sheet) =>
      tryDom(operation, () => {
        const sheet = new Sheet();
        sheet.replaceSync(css);
        return sheet;
      }),
  });

/**
 * Builds each CSS text in `styles` into a constructed stylesheet in
 * `document`'s realm and passes sheets through, in order: build once, then
 * share the sheets between every shadow root that adopts them. Fails
 * `Unsupported` for CSS text where the browser has no constructed
 * stylesheets.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ShadowDom } from "@thomasfosterau/effect-platform-browser"
 *
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) {
 *   Effect.runPromise(ShadowDom.resolveStyles(document, [":host { display: block }"])).then(
 *     (sheets) => console.log(sheets.length), // 1
 *   )
 * }
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const resolveStyles = (
  document: globalThis.Document,
  styles: ReadonlyArray<Style>,
): Effect.Effect<ReadonlyArray<CSSStyleSheet>, DomError> =>
  Effect.forEach(
    styles,
    (style) =>
      Predicate.isString(style) ? build("resolveStyles", document, style) : Effect.succeed(style),
    { concurrency: 1 },
  );

/**
 * Attaches a shadow root to `host` and adopts `styles` into it, built from
 * CSS text in `host`'s own document. Fails `NotSupported` for an element
 * that cannot host one or already has one, and `Unsupported` where the
 * browser has no shadow DOM or, with `styles`, no constructed stylesheets.
 * A declarative shadow root (`<template shadowrootmode>`) the parser already
 * attached is returned as it is, with `styles` adopted into it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ShadowDom } from "@thomasfosterau/effect-platform-browser"
 *
 * const card = (host: HTMLElement) =>
 *   Effect.map(
 *     ShadowDom.attach(host, { mode: "open", styles: [":host { display: block }"] }),
 *     (root) => (root.innerHTML = "<slot></slot>"),
 *   )
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(card(document.createElement("div")))
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const attach = (
  host: HTMLElement,
  options: AttachOptions,
): Effect.Effect<ShadowRoot, DomError> =>
  Effect.gen(function* () {
    if (!("attachShadow" in host)) {
      return yield* domError("attachShadow", "Unsupported", undefined);
    }
    const { styles = [], ...init } = options;
    const sheets = yield* resolveStyles(host.ownerDocument, styles);
    const root = yield* Option.match(Option.fromNullOr(host.shadowRoot), {
      onNone: () => tryDom("attachShadow", () => host.attachShadow(init)),
      onSome: Effect.succeed,
    });

    if (Array.isReadonlyArrayNonEmpty(sheets)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, ...sheets];
    }
    return root;
  });

/**
 * A constructed stylesheet holding `css`, in the realm of the
 * {@link Document} service's document. Fails `Unsupported` with no document
 * or no constructed stylesheets.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document, ShadowDom } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = ShadowDom.stylesheet("p { color: rebeccapurple }")
 * Effect.runPromise(Effect.flip(Effect.provide(program, Document.layer))).then((error) =>
 *   console.log(error.reason), // "Unsupported" under Node
 * )
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const stylesheet = (css: string): Effect.Effect<CSSStyleSheet, DomError, Document> =>
  Effect.flatMap(Document, (service) =>
    Option.match(service.document, {
      onNone: () => Effect.fail(domError("stylesheet", "Unsupported", undefined)),
      onSome: (document) => build("stylesheet", document, css),
    }),
  );

/**
 * Adopts `sheet` into `root` (a document or a shadow root) for the life of
 * the scope, after the sheets it already adopts, and takes it out again when
 * the scope closes. Adopting a sheet the root already adopts does nothing,
 * and leaves it adopted.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document, ShadowDom } from "@thomasfosterau/effect-platform-browser"
 *
 * // Dim the page while a modal flow runs.
 * const dimmed = <A, E, R>(self: Effect.Effect<A, E, R>) =>
 *   Effect.scoped(
 *     Effect.gen(function* () {
 *       const sheet = yield* ShadowDom.stylesheet("main { opacity: 0.5 }")
 *       yield* ShadowDom.adopt(document, sheet)
 *       return yield* self
 *     }),
 *   )
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(dimmed(Effect.void), Document.layer))
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const adopt = (
  root: DocumentOrShadowRoot,
  sheet: CSSStyleSheet,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.suspend(() => {
    if (root.adoptedStyleSheets.includes(sheet)) return Effect.void;
    return Effect.acquireRelease(
      Effect.sync(() => {
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      }),
      () =>
        Effect.sync(() => {
          root.adoptedStyleSheets = root.adoptedStyleSheets.filter((adopted) => adopted !== sheet);
        }),
    );
  });
