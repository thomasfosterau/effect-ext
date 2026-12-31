// @vitest-environment happy-dom
/**
 * Unit tests for `CustomElements`, over happy-dom's registry through the
 * live layer.
 */

import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import { CustomElements } from "@thomasfosterau/effect-platform-browser";

afterEach(() => {
  document.body.innerHTML = "";
});

class Log extends Context.Service<Log, Ref.Ref<ReadonlyArray<string>>>()("test/Log") {}

const record = (entry: string) =>
  Effect.flatMap(Log, (log) => Ref.update(log, (entries) => [...entries, entry]));

/** Lets the fibers a lifecycle callback forked run. */
const settle = Effect.callback<void>((resume) => {
  setTimeout(() => resume(Effect.void), 0);
});

/** A `define` that refuses, as the registry does for a name already taken. */
const refuse = (): never => {
  throw new DOMException("taken", "NotSupportedError");
};

const provide = <A, E>(effect: Effect.Effect<A, E, CustomElements.CustomElements | Log>) =>
  Effect.gen(function* () {
    const log = yield* Ref.make<ReadonlyArray<string>>([]);
    return yield* effect.pipe(
      Effect.provide(CustomElements.layer),
      Effect.provideService(Log, log),
    );
  });

describe("CustomElements.define", () => {
  it.effect("runs `connected` while connected, with the definer's services", () =>
    provide(
      Effect.gen(function* () {
        yield* CustomElements.define("x-lifecycle", {
          observedAttributes: ["state"],
          connected: (element) =>
            Effect.acquireRelease(record(`connected ${element.tagName}`), () =>
              record("released"),
            ).pipe(Effect.andThen(Effect.never)),
          attributeChanged: (_element, name, oldValue, newValue) =>
            record(
              `${name}: ${Option.getOrElse(oldValue, () => "-")} -> ${Option.getOrElse(newValue, () => "-")}`,
            ),
        });
        const element = document.createElement("x-lifecycle");
        element.setAttribute("state", "a");
        document.body.append(element);
        yield* settle;
        element.setAttribute("ignored", "x");
        element.removeAttribute("state");
        element.remove();
        yield* settle;
        const log = yield* Log;
        expect(yield* Ref.get(log)).toStrictEqual([
          "state: - -> a",
          "connected X-LIFECYCLE",
          "state: a -> -",
          "released",
        ]);
      }),
    ),
  );

  it.effect("logs a failing lifecycle effect, and defines an empty one", () =>
    provide(
      Effect.gen(function* () {
        const defined = yield* CustomElements.define("x-failing", {
          observedAttributes: ["a"],
          connected: () => Effect.fail("boom"),
          attributeChanged: () => Effect.fail("bang"),
        });
        yield* CustomElements.define("x-empty", { observedAttributes: ["a"] });
        const failing = document.createElement("x-failing");
        failing.setAttribute("a", "1");
        document.body.append(failing);
        const empty = document.createElement("x-empty");
        empty.setAttribute("a", "1");
        document.body.append(empty);
        empty.remove();
        yield* settle;
        expect(Option.contains(yield* CustomElements.get("x-failing"), defined)).toBe(true);
      }),
    ),
  );

  it.effect("fails for a bad or taken name", () =>
    provide(
      Effect.gen(function* () {
        const elements = CustomElements.make({
          registry: Object.assign(Object.create(customElements), {
            define: refuse,
          }),
          HTMLElement,
        });
        const taken = yield* Effect.flip(elements.define("x-taken", {}));
        const bad = yield* Effect.flip(CustomElements.define("nohyphen", {}));
        expect([taken.reason, bad.operation]).toStrictEqual(["NotSupported", "define"]);
      }),
    ),
  );
});

describe("CustomElements registry", () => {
  it.effect("gets, waits for and upgrades definitions", () =>
    provide(
      Effect.gen(function* () {
        const missing = yield* CustomElements.get("x-later");
        const waiting = yield* Effect.forkChild(CustomElements.whenDefined("x-later"));
        const root = document.createElement("div");
        root.innerHTML = "<x-later></x-later>";
        const defined = yield* CustomElements.define("x-later", {});
        yield* CustomElements.upgrade(root);
        yield* Fiber.join(waiting);
        expect([
          missing,
          Option.contains(yield* CustomElements.get("x-later"), defined),
        ]).toStrictEqual([Option.none(), true]);
      }),
    ),
  );

  it.effect("fails a wait for a name that cannot be defined", () =>
    Effect.gen(function* () {
      const elements = CustomElements.make({
        registry: Object.assign(Object.create(customElements), {
          whenDefined: () => Promise.reject(new DOMException("bad", "SyntaxError")),
        }),
        HTMLElement,
      });
      const error = yield* Effect.flip(elements.whenDefined("bad"));
      expect([error.operation, error.reason]).toStrictEqual(["whenDefined", "InvalidName"]);
    }),
  );
});

describe("CustomElements without a registry", () => {
  it.effect("defines nothing", () =>
    Effect.gen(function* () {
      const elements = CustomElements.make();
      const defined = yield* Effect.flip(elements.define("x-a", {}));
      const waited = yield* Effect.flip(elements.whenDefined("x-a"));
      yield* elements.upgrade(document.body);
      expect({
        supported: elements.supported,
        get: yield* elements.get("x-a"),
        errors: [defined.reason, waited.reason],
      }).toStrictEqual({
        supported: false,
        get: Option.none(),
        errors: ["Unsupported", "Unsupported"],
      });
    }),
  );
});

/** The form callbacks a form-associated element defines, which the browser calls. */
interface FormCallbacks {
  formResetCallback(): void;
  formStateRestoreCallback(...args: ReadonlyArray<unknown>): void;
  formDisabledCallback(disabled: boolean): void;
}

const isFormElement = (element: Element): element is Element & FormCallbacks =>
  "formResetCallback" in element;

const formCallbacks = (element: Element): FormCallbacks =>
  isFormElement(element) ? element : expect.fail("not a defined element");

const restore: Array<() => void> = [];
afterEach(() => {
  restore.splice(0).forEach((undo) => undo());
});

const stub = (target: Window | HTMLElement, key: string, value: unknown): void => {
  Object.defineProperty(target, key, { configurable: true, writable: true, value });
  restore.push(() => Reflect.deleteProperty(target, key));
};

describe("CustomElements.define parts", () => {
  it.effect("attaches a shadow root, sharing the built sheets between elements", () =>
    provide(
      Effect.gen(function* () {
        yield* CustomElements.define("x-shadowed", {
          shadow: { mode: "open", styles: [":host { display: block }"] },
          connected: (element, parts) =>
            record(
              `${element.id}: ${Option.match(parts.shadowRoot, { onNone: () => "none", onSome: (root) => root.mode })}`,
            ),
        });
        const first = document.createElement("x-shadowed");
        first.id = "first";
        const second = document.createElement("x-shadowed");
        second.id = "second";
        document.body.append(first, second);
        yield* settle;
        expect(yield* Ref.get(yield* Log)).toStrictEqual(["first: open", "second: open"]);
        expect(second.shadowRoot?.adoptedStyleSheets[0]).toBe(
          first.shadowRoot?.adoptedStyleSheets[0],
        );
        yield* CustomElements.define("x-bare-shadow", { shadow: { mode: "closed" } });
        const bare = document.createElement("x-bare-shadow");
        expect(bare.shadowRoot).toBeNull();
      }),
    ),
  );

  it.effect("logs a shadow root it cannot attach, and connects without one", () =>
    provide(
      Effect.gen(function* () {
        stub(window, "CSSStyleSheet", Object);
        yield* CustomElements.define("x-unstyled", {
          shadow: { mode: "open", styles: ["p {}"] },
          connected: (_element, parts) => record(`shadow: ${Option.isSome(parts.shadowRoot)}`),
        });
        document.body.append(document.createElement("x-unstyled"));
        yield* settle;
        expect(yield* Ref.get(yield* Log)).toStrictEqual(["shadow: false"]);
      }),
    ),
  );

  it.effect("makes a form-associated element, with its internals and form callbacks", () =>
    provide(
      Effect.gen(function* () {
        const internals = { setFormValue: () => undefined };
        stub(window.HTMLElement.prototype, "attachInternals", () => internals);
        const constructor = yield* CustomElements.define("x-field", {
          formAssociated: true,
          connected: (_element, parts) =>
            record(
              `internals: ${Option.exists(parts.internals, (found) => found.setFormValue === internals.setFormValue)}`,
            ),
          formReset: () => record("reset"),
          formStateRestore: (_element, state, mode) =>
            record(`restore ${Predicate.isString(state) ? state : "?"} (${mode})`),
          formDisabled: (_element, disabled) => record(`disabled ${disabled}`),
        });
        expect(
          Predicate.hasProperty(constructor, "formAssociated") && constructor.formAssociated,
        ).toBe(true);
        const element = document.createElement("x-field");
        document.body.append(element);
        yield* settle;
        const form = formCallbacks(element);
        form.formResetCallback();
        form.formStateRestoreCallback("saved", "restore");
        form.formStateRestoreCallback(null, "autocomplete");
        form.formDisabledCallback(true);
        yield* settle;
        expect(yield* Ref.get(yield* Log)).toStrictEqual([
          "internals: true",
          "reset",
          "restore saved (restore)",
          "disabled true",
        ]);
      }),
    ),
  );

  it.effect(
    "has no internals where the browser has none, and ignores form callbacks it was not given",
    () =>
      provide(
        Effect.gen(function* () {
          yield* CustomElements.define("x-plain-field", {
            formAssociated: true,
            connected: (_element, parts) => record(`internals: ${Option.isSome(parts.internals)}`),
          });
          const element = document.createElement("x-plain-field");
          document.body.append(element);
          const form = formCallbacks(element);
          form.formResetCallback();
          form.formStateRestoreCallback("saved", "restore");
          form.formDisabledCallback(false);
          yield* settle;
          expect(yield* Ref.get(yield* Log)).toStrictEqual(["internals: false"]);
        }),
      ),
  );
});
