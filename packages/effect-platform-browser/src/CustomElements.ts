/**
 * Custom elements with an Effect lifecycle. `define` registers an element
 * whose `connected` effect runs while the element is in a document: it
 * starts on `connectedCallback`, in a scope of its own, and is interrupted
 * (closing the scope, so its finalizers run) on `disconnectedCallback`.
 * `attributeChanged` runs for each change to an observed attribute. Both
 * run with the services `define` itself ran with.
 *
 * `get`, `whenDefined` and `upgrade` are the registry's own, as effects. A
 * context with no `customElements` (a worker, a server render) reads as an
 * empty registry that cannot define anything.
 *
 * @since 0.2.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import { type DomError, domError, tryDom } from "./Document.ts";
import { reasonOf } from "./internal/dom.ts";
import * as ShadowDom from "./ShadowDom.ts";
import { ambientCustomElements } from "./internal/globals.ts";

/**
 * A custom element's lifecycle, as effects over the element.
 *
 * - `observedAttributes` — the attributes whose changes `attributeChanged`
 *   hears.
 * - `connected` — runs while the element is connected, in a scope closed
 *   when it is disconnected (or interrupted then, if it is still running).
 *   Moving the element runs it again.
 * - `attributeChanged` — runs, in a scope of its own, for each change to an observed attribute,
 *   with its old and new values (`None` when absent). Changes made by the
 *   parser before connection are reported too, as the platform does.
 * - `shadow` — a shadow root to attach as each element is constructed, with
 *   `styles` adopted into it. CSS text is built into stylesheets once, on
 *   the first element, and shared by every element after it.
 * - `formAssociated` — makes the element a form control: it gets
 *   `ElementInternals` (in `Parts`) to set its value, validity and state,
 *   and the form callbacks below.
 * - `formReset` — the form was reset; restore the default value.
 * - `formStateRestore` — the browser restored the element's saved state:
 *   after a reload or a history navigation (`"restore"`), or by autofill
 *   (`"autocomplete"`).
 * - `formDisabled` — the element was disabled or enabled, by its own
 *   `disabled` attribute or an ancestor `<fieldset>`'s.
 *
 * Each effect gets the element's {@link Parts}. A failure of any of them,
 * or of attaching the shadow root, is logged, never thrown into the page.
 *
 * @since 0.2.0
 * @category models
 */
export interface Definition<E = never, R = never> {
  readonly observedAttributes?: ReadonlyArray<string>;
  readonly shadow?: ShadowDom.AttachOptions;
  readonly formAssociated?: true;
  readonly connected?: (element: HTMLElement, parts: Parts) => Effect.Effect<unknown, E, R>;
  readonly attributeChanged?: (
    element: HTMLElement,
    name: string,
    oldValue: Option.Option<string>,
    newValue: Option.Option<string>,
    parts: Parts,
  ) => Effect.Effect<unknown, E, R>;
  readonly formReset?: (element: HTMLElement, parts: Parts) => Effect.Effect<unknown, E, R>;
  readonly formStateRestore?: (
    element: HTMLElement,
    state: FormState,
    mode: "restore" | "autocomplete",
    parts: Parts,
  ) => Effect.Effect<unknown, E, R>;
  readonly formDisabled?: (
    element: HTMLElement,
    disabled: boolean,
    parts: Parts,
  ) => Effect.Effect<unknown, E, R>;
}

/**
 * What a defined element was built with, handed to each lifecycle effect:
 * `internals`, its `ElementInternals` (`Some` for a `formAssociated`
 * definition where the browser has them), and `shadowRoot`, the root
 * `shadow` attached (`Some` once attached; a declarative root the parser
 * attached is reused).
 *
 * @since 0.15.0
 * @category models
 */
export interface Parts {
  readonly internals: Option.Option<ElementInternals>;
  readonly shadowRoot: Option.Option<ShadowRoot>;
}

/**
 * A form-associated element's saved state, as `ElementInternals.setFormValue`
 * stored it (its second argument, else its first).
 *
 * @since 0.15.0
 * @category models
 */
export type FormState = File | string | FormData;

/**
 * The custom elements service. Provide {@link layer} in a page.
 *
 * - `supported` — whether the context has a custom element registry.
 * - `define` — registers `name` with a {@link Definition}. Fails
 *   `InvalidName` for a name that is not a valid custom element name (it
 *   needs a hyphen), `NotSupported` for one already defined, and
 *   `Unsupported` with no registry.
 * - `get` — the constructor defined for `name`; `None` when there is none.
 * - `whenDefined` — completes once `name` is defined.
 * - `upgrade` — upgrades the custom elements under `root` that were
 *   created before their definition.
 *
 * @since 0.2.0
 * @category services
 */
export class CustomElements extends Context.Service<
  CustomElements,
  {
    readonly supported: boolean;
    readonly define: <E = never, R = never>(
      name: string,
      definition: Definition<E, R>,
    ) => Effect.Effect<CustomElementConstructor, DomError, Exclude<R, Scope.Scope>>;
    readonly get: (name: string) => Effect.Effect<Option.Option<CustomElementConstructor>>;
    readonly whenDefined: (name: string) => Effect.Effect<void, DomError>;
    readonly upgrade: (root: Node) => Effect.Effect<void>;
  }
>()("@thomasfosterau/effect-platform-browser/CustomElements") {}

/**
 * What {@link make} builds over: the registry, and the `HTMLElement`
 * constructor a defined element extends.
 *
 * @since 0.2.0
 * @category models
 */
export interface CustomElementsEnvironment {
  readonly registry: CustomElementRegistry;
  readonly HTMLElement: typeof globalThis.HTMLElement;
}

const unsupported = (): CustomElements["Service"] =>
  CustomElements.of({
    supported: false,
    define: () => Effect.fail(domError("define", "Unsupported", undefined)),
    get: () => Effect.succeedNone,
    whenDefined: () => Effect.fail(domError("whenDefined", "Unsupported", undefined)),
    upgrade: () => Effect.void,
  });

/** Runs a lifecycle effect, logging its failure rather than throwing it. */
const logged = <A, E, R>(
  name: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<void, never, R> =>
  Effect.catchCause(Effect.asVoid(effect), (cause) =>
    Effect.logError(`custom element <${name}> failed`, cause),
  );

/**
 * Builds the {@link CustomElements} service over a registry; `undefined`
 * builds the unsupported service (omit the argument). {@link layer} passes
 * the ambient `customElements`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { CustomElements } from "@thomasfosterau/effect-platform-browser"
 *
 * const elements = CustomElements.make() // no registry: what a server render gets
 * Effect.runPromise(Effect.flip(elements.define("x-hello", {}))).then((error) =>
 *   console.log(error.reason), // "Unsupported"
 * )
 * ```
 *
 * @since 0.2.0
 * @category constructors
 */
export const make = (environment?: CustomElementsEnvironment): CustomElements["Service"] => {
  if (environment === undefined) return unsupported();
  const { registry, HTMLElement: Base } = environment;
  return CustomElements.of({
    supported: true,
    define: <E, R>(name: string, definition: Definition<E, R>) =>
      Effect.flatMap(Effect.context<Exclude<R, Scope.Scope>>(), (context) => {
        const run = Effect.runForkWith(context);
        const lifecycle = (effect: Effect.Effect<unknown, E, R>): void => {
          run(logged(name, Effect.scoped(effect)));
        };
        const observed = [...(definition.observedAttributes ?? [])];
        const { connected, attributeChanged, formReset, formStateRestore, formDisabled, shadow } =
          definition;
        // Built on the first element, from its document, and shared after.
        const sharedSheets: Array<ReadonlyArray<CSSStyleSheet>> = [];
        const attachShadow = (element: HTMLElement, init: ShadowDom.AttachOptions) =>
          Effect.gen(function* () {
            const sheets = yield* Option.match(Array.head(sharedSheets), {
              onNone: () => ShadowDom.resolveStyles(element.ownerDocument, init.styles ?? []),
              onSome: Effect.succeed,
            });
            sharedSheets.splice(0, 1, sheets);
            return yield* ShadowDom.attach(element, { ...init, styles: sheets });
          });
        class Defined extends Base {
          static readonly observedAttributes = observed;
          static readonly formAssociated = definition.formAssociated === true;
          #fiber: Option.Option<Fiber.Fiber<void>> = Option.none();
          readonly #parts: Parts;
          constructor() {
            super();
            const internals =
              definition.formAssociated === true && "attachInternals" in this
                ? Option.some(this.attachInternals())
                : Option.none<ElementInternals>();
            const shadowRoot = Option.flatMap(Option.fromUndefinedOr(shadow), (init) =>
              Exit.match(Effect.runSyncExit(attachShadow(this, init)), {
                onFailure: (cause) => {
                  run(logged(name, Effect.failCause(cause)));
                  return Option.none<ShadowRoot>();
                },
                onSuccess: Option.some,
              }),
            );
            this.#parts = { internals, shadowRoot };
          }
          connectedCallback(): void {
            if (connected === undefined) return;
            this.#fiber = Option.some(
              run(logged(name, Effect.scoped(connected(this, this.#parts)))),
            );
          }
          disconnectedCallback(): void {
            Option.map(this.#fiber, (fiber) => fiber.interruptUnsafe());
            this.#fiber = Option.none();
          }
          attributeChangedCallback(
            attribute: string,
            oldValue: string | null,
            newValue: string | null,
          ): void {
            if (attributeChanged === undefined) return;
            lifecycle(
              attributeChanged(
                this,
                attribute,
                Option.fromNullOr(oldValue),
                Option.fromNullOr(newValue),
                this.#parts,
              ),
            );
          }
          formResetCallback(): void {
            if (formReset !== undefined) lifecycle(formReset(this, this.#parts));
          }
          formStateRestoreCallback(
            state: FormState | null,
            mode: "restore" | "autocomplete",
          ): void {
            if (formStateRestore === undefined || state === null) return;
            lifecycle(formStateRestore(this, state, mode, this.#parts));
          }
          formDisabledCallback(disabled: boolean): void {
            if (formDisabled !== undefined) lifecycle(formDisabled(this, disabled, this.#parts));
          }
        }
        return Effect.as(
          tryDom("define", () => registry.define(name, Defined), "InvalidName"),
          Defined,
        );
      }),
    get: (name) => Effect.sync(() => Option.fromUndefinedOr(registry.get(name))),
    whenDefined: (name) =>
      Effect.tryPromise({
        try: () => registry.whenDefined(name),
        catch: (cause) =>
          domError("whenDefined", reasonOf(cause, { SyntaxError: "InvalidName" }, "Failed"), cause),
      }).pipe(Effect.asVoid),
    upgrade: (root) => Effect.sync(() => registry.upgrade(root)),
  });
};

/**
 * The {@link CustomElements} service over the ambient `customElements`;
 * unsupported where there is none.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { CustomElements } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.map(CustomElements.CustomElements, (elements) => elements.supported)
 * Effect.runPromise(Effect.provide(program, CustomElements.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.2.0
 * @category layers
 */
export const layer: Layer.Layer<CustomElements> = Layer.sync(CustomElements, () =>
  make(Option.getOrUndefined(ambientCustomElements())),
);

/**
 * Registers `name` with a {@link Definition}, from the
 * {@link CustomElements} service; the lifecycle effects run with the
 * services this effect runs with.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { CustomElements } from "@thomasfosterau/effect-platform-browser"
 *
 * // `<x-clock>` shows the time while it is in the page; removing it clears the timer.
 * const clock = CustomElements.define("x-clock", {
 *   connected: (element) =>
 *     Effect.acquireRelease(
 *       Effect.sync(() => setInterval(() => (element.textContent = new Date().toISOString()), 1000)),
 *       (timer) => Effect.sync(() => clearInterval(timer)),
 *     ),
 * })
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(clock, CustomElements.layer))
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const define = <E = never, R = never>(
  name: string,
  definition: Definition<E, R>,
): Effect.Effect<CustomElementConstructor, DomError, CustomElements | Exclude<R, Scope.Scope>> =>
  Effect.flatMap(CustomElements, (elements) => elements.define(name, definition));

/**
 * The constructor defined for `name`; `None` when there is none.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { CustomElements } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Effect.provide(CustomElements.get("x-missing"), CustomElements.layer)).then(
 *   (found) => console.log(found._tag), // "None"
 * )
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const get = (
  name: string,
): Effect.Effect<Option.Option<CustomElementConstructor>, never, CustomElements> =>
  Effect.flatMap(CustomElements, (elements) => elements.get(name));

/**
 * Completes once `name` is defined. Fails `InvalidName` for a name that is
 * not a valid custom element name.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { CustomElements } from "@thomasfosterau/effect-platform-browser"
 *
 * const ready = CustomElements.whenDefined("x-chart")
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(ready, CustomElements.layer)).then(() => console.log("ready"))
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const whenDefined = (name: string): Effect.Effect<void, DomError, CustomElements> =>
  Effect.flatMap(CustomElements, (elements) => elements.whenDefined(name));

/**
 * Upgrades the custom elements under `root` that were created before
 * their definition (connected ones upgrade on their own).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { CustomElements, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser"
 *
 * const upgraded = Effect.gen(function* () {
 *   const template = yield* HtmlElement.make("div")
 *   template.innerHTML = "<x-late></x-late>"
 *   yield* CustomElements.define("x-late", {})
 *   yield* CustomElements.upgrade(template)
 * })
 * // In a page; a context with no `document` (Node) skips it.
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(upgraded, [CustomElements.layer, HtmlDocument.layer]))
 * ```
 *
 * @since 0.2.0
 * @category accessors
 */
export const upgrade = (root: Node): Effect.Effect<void, never, CustomElements> =>
  Effect.flatMap(CustomElements, (elements) => elements.upgrade(root));
