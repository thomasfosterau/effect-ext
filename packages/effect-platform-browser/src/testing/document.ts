/**
 * A controllable document for tests of code that uses `Document`:
 * {@link layer} provides the real adapter over an in-memory document, plus
 * {@link Control} to add elements, move focus, advance the ready state and
 * dispatch events. Each change fires the events a browser would
 * (`focusout` / `focusin`, `readystatechange`, `DOMContentLoaded`).
 *
 * The in-memory document matches simple selectors only: a tag (or `*`),
 * `#id` and `.class`, alone or compounded (`button.primary#ok`). Any other
 * selector throws a `SyntaxError`, as a browser does for a malformed one.
 *
 * @since 0.2.0
 */
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Document, type ElementLike, make as makeDocument } from "../Document.ts";

/**
 * The in-memory document's starting state: `title` (default `""`) and
 * `readyState` (default `"complete"`).
 *
 * @since 0.2.0
 * @category models
 */
export interface Options {
  readonly title?: string;
  readonly readyState?: DocumentReadyState;
}

/**
 * What {@link Control}'s `append` takes: the element's `id` and classes.
 *
 * @since 0.2.0
 * @category models
 */
export interface ElementOptions {
  readonly id?: string;
  readonly classes?: ReadonlyArray<string>;
}

/**
 * An element of the in-memory document: an `EventTarget`, so a test can
 * dispatch events on it, and `DomEvents` can listen to it.
 *
 * @since 0.2.0
 * @category models
 */
export class TestElement extends EventTarget implements ElementLike {
  readonly tagName: string;
  readonly id: string;
  readonly classes: ReadonlyArray<string>;
  constructor(tagName: string, options?: ElementOptions) {
    super();
    this.tagName = tagName.toUpperCase();
    this.id = options?.id ?? "";
    this.classes = options?.classes ?? [];
  }
}

/**
 * Drives the in-memory document.
 *
 * - `append` — adds an element at the end of the document.
 * - `remove` — takes an element out (blurring it first if it has focus).
 * - `focus` — moves focus to an element, firing `focusout` on the old one's
 *   behalf and `focusin` on the new one's; `blur` — moves it to nothing.
 * - `setReadyState` — advances the ready state, firing `readystatechange`
 *   (and `DOMContentLoaded` on reaching `"interactive"`).
 * - `dispatch` — fires an event on the document.
 *
 * @since 0.2.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly append: (tagName: string, options?: ElementOptions) => Effect.Effect<TestElement>;
    readonly remove: (element: TestElement) => Effect.Effect<void>;
    readonly focus: (element: TestElement) => Effect.Effect<void>;
    readonly blur: Effect.Effect<void>;
    readonly setReadyState: (state: DocumentReadyState) => Effect.Effect<void>;
    readonly dispatch: (event: Event) => Effect.Effect<boolean>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/DocumentControl") {}

/**
 * What {@link make} builds: the `Document` service over the in-memory
 * document, and the {@link Control} that drives it.
 *
 * @since 0.2.0
 * @category models
 */
export interface Fixture {
  readonly document: Document["Service"];
  readonly control: Control["Service"];
}

interface Compound {
  readonly tag: string;
  readonly ids: ReadonlyArray<string>;
  readonly classes: ReadonlyArray<string>;
}

const COMPOUND = /^(\*|[a-z][\w-]*)?((?:[#.][\w-]+)*)$/i;

/** Parses a simple compound selector, throwing `SyntaxError` for anything else. */
const parse = (selector: string): Compound => {
  const match = COMPOUND.exec(selector.trim());
  if (match === null || selector.trim() === "") {
    throw new DOMException(`'${selector}' is not a valid selector.`, "SyntaxError");
  }
  // The tag never holds `#` or `.`, so every such part is an id or a class.
  const parts = selector.match(/[#.][\w-]+/g) ?? [];
  const named = (prefix: string) =>
    Arr.map(
      Arr.filter(parts, (part) => part.startsWith(prefix)),
      (part) => part.slice(1),
    );
  return { tag: (match[1] ?? "*").toUpperCase(), ids: named("#"), classes: named(".") };
};

const matches = (element: TestElement, compound: Compound): boolean =>
  (compound.tag === "*" || compound.tag === element.tagName) &&
  Arr.every(compound.ids, (id) => id === element.id) &&
  Arr.every(compound.classes, (name) => Arr.contains(element.classes, name));

/** A document whose getters read the double's live state. */
class InMemoryDocument extends EventTarget {
  title: string;
  readonly body = new TestElement("body");
  readonly elements: Array<TestElement> = [];
  active: Option.Option<TestElement> = Option.none();
  state: DocumentReadyState;
  constructor(options?: Options) {
    super();
    this.title = options?.title ?? "";
    this.state = options?.readyState ?? "complete";
  }
  get readyState(): DocumentReadyState {
    return this.state;
  }
  get activeElement(): TestElement | null {
    return Option.getOrElse(this.active, () => this.body);
  }
  querySelectorAll(selectors: string): ReadonlyArray<TestElement> {
    const compound = parse(selectors);
    return Arr.filter(this.elements, (element) => matches(element, compound));
  }
  querySelector(selectors: string): TestElement | null {
    return Option.getOrNull(Arr.head(this.querySelectorAll(selectors)));
  }
  getElementById(elementId: string): TestElement | null {
    return Option.getOrNull(Arr.findFirst(this.elements, (element) => element.id === elementId));
  }
  moveFocus(next: Option.Option<TestElement>): void {
    if (Option.isSome(this.active)) {
      this.active = Option.none();
      this.dispatchEvent(new Event("focusout"));
    }
    if (Option.isSome(next)) {
      this.active = next;
      this.dispatchEvent(new Event("focusin"));
    }
  }
}

/**
 * Builds an in-memory document: the `Document` service over it, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { document, control } = TestDocument.make({ readyState: "loading" })
 * Effect.runPromise(Effect.andThen(control.setReadyState("interactive"), document.readyState)).then(
 *   console.log, // "interactive"
 * )
 * ```
 *
 * @since 0.2.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const document = new InMemoryDocument(options);
  return {
    document: makeDocument(document),
    control: Control.of({
      append: (tagName, elementOptions) =>
        Effect.sync(() => {
          const element = new TestElement(tagName, elementOptions);
          document.elements.push(element);
          return element;
        }),
      remove: (element) =>
        Effect.sync(() => {
          if (Option.contains(document.active, element)) document.moveFocus(Option.none());
          const index = document.elements.indexOf(element);
          if (index >= 0) document.elements.splice(index, 1);
        }),
      focus: (element) =>
        Effect.sync(() => {
          if (!Option.contains(document.active, element)) document.moveFocus(Option.some(element));
        }),
      blur: Effect.sync(() => document.moveFocus(Option.none())),
      setReadyState: (state) =>
        Effect.sync(() => {
          if (document.state === state) return;
          document.state = state;
          document.dispatchEvent(new Event("readystatechange"));
          if (state === "interactive") document.dispatchEvent(new Event("DOMContentLoaded"));
        }),
      dispatch: (event) => Effect.sync(() => document.dispatchEvent(event)),
    }),
  };
};

/**
 * Provides `Document` over a fresh in-memory document, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Document } from "@thomasfosterau/effect-platform-browser"
 * import { TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestDocument.Control
 *   yield* control.append("input", { id: "email" })
 *   return yield* Document.getElementById("email", Document.instanceOf(TestDocument.TestElement))
 * })
 * Effect.runPromise(Effect.provide(program, TestDocument.layer())).then((email) =>
 *   console.log(email._tag), // "Some"
 * )
 * ```
 *
 * @since 0.2.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Document | Control> =>
  Layer.syncContext(() => {
    const { document, control } = make(options);
    return Context.make(Document, document).pipe(Context.add(Control, control));
  });
