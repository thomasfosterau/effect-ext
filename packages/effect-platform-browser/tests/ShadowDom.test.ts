// @vitest-environment happy-dom
/**
 * Unit tests for `ShadowDom`, over happy-dom's shadow roots and constructed
 * stylesheets.
 */

import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Document, ShadowDom } from "@thomasfosterau/effect-platform-browser";
import { throwing } from "./helpers.ts";

afterEach(() => {
  document.body.innerHTML = "";
  document.adoptedStyleSheets = [];
});

const page = Layer.succeed(Document.Document, Document.make(document));

const host = (): HTMLElement => {
  const element = document.createElement("div");
  document.body.append(element);
  return element;
};

describe("ShadowDom.attach", () => {
  it.effect("attaches a root with its styles adopted in order", () =>
    Effect.gen(function* () {
      const shared = new CSSStyleSheet();
      const root = yield* ShadowDom.attach(host(), {
        mode: "open",
        styles: [":host { display: block }", shared],
      });
      expect(root.mode).toBe("open");
      expect(root.adoptedStyleSheets).toHaveLength(2);
      expect(root.adoptedStyleSheets[1]).toBe(shared);
      expect(root.adoptedStyleSheets[0]?.cssRules[0]?.cssText).toContain(":host");
    }),
  );

  it.effect("reuses a root the element already has, adding the styles", () =>
    Effect.gen(function* () {
      const element = host();
      const existing = element.attachShadow({ mode: "open" });
      const root = yield* ShadowDom.attach(element, { mode: "open", styles: ["p { margin: 0 }"] });
      expect(root).toBe(existing);
      expect(root.adoptedStyleSheets).toHaveLength(1);
      expect((yield* ShadowDom.attach(element, { mode: "open" })).adoptedStyleSheets).toHaveLength(
        1,
      );
    }),
  );

  // happy-dom names its exception wrongly; the browser suite checks the real one.
  it.effect("fails NotSupported for an element that cannot host a root", () =>
    Effect.gen(function* () {
      const element = host();
      Object.defineProperty(element, "attachShadow", {
        value: throwing("NotSupportedError"),
      });
      const error = yield* Effect.flip(ShadowDom.attach(element, { mode: "closed" }));
      expect([error.operation, error.reason]).toStrictEqual(["attachShadow", "NotSupported"]);
    }),
  );

  it.effect("fails Unsupported without shadow DOM, or CSS text without constructed sheets", () =>
    Effect.gen(function* () {
      const bare = document.implementation.createHTMLDocument("detached").createElement("div");
      expect(
        (yield* Effect.flip(ShadowDom.attach(bare, { mode: "open", styles: ["p {}"] }))).reason,
      ).toBe("Unsupported");
      const sheetless = Object.create(null, { ownerDocument: { value: document } });
      expect((yield* Effect.flip(ShadowDom.attach(sheetless, { mode: "open" }))).reason).toBe(
        "Unsupported",
      );
    }),
  );
});

describe("ShadowDom.stylesheet", () => {
  it.effect("builds a constructed sheet in the document's realm", () =>
    Effect.map(ShadowDom.stylesheet("p { color: red }"), (sheet) => {
      expect(sheet).toBeInstanceOf(CSSStyleSheet);
      expect(sheet.cssRules).toHaveLength(1);
    }).pipe(Effect.provide(page)),
  );

  it.effect("fails Unsupported with no document", () =>
    Effect.map(
      Effect.flip(
        ShadowDom.stylesheet("p {}").pipe(
          Effect.provideService(Document.Document, Document.make()),
        ),
      ),
      (error) => expect(error.reason).toBe("Unsupported"),
    ),
  );
});

describe("ShadowDom.resolveStyles", () => {
  it.effect("builds CSS text and passes sheets through", () =>
    Effect.gen(function* () {
      const sheet = new CSSStyleSheet();
      const sheets = yield* ShadowDom.resolveStyles(document, ["a {}", sheet]);
      expect(sheets).toHaveLength(2);
      expect(sheets[1]).toBe(sheet);
    }),
  );
});

describe("ShadowDom.adopt", () => {
  it.effect("adopts a sheet for the scope, after the ones already adopted", () =>
    Effect.gen(function* () {
      const first = new CSSStyleSheet();
      const second = new CSSStyleSheet();
      document.adoptedStyleSheets = [first];
      yield* Effect.scoped(
        Effect.andThen(
          ShadowDom.adopt(document, second),
          Effect.sync(() => expect(document.adoptedStyleSheets).toStrictEqual([first, second])),
        ),
      );
      expect(document.adoptedStyleSheets).toStrictEqual([first]);
    }),
  );

  it.effect("leaves a sheet the root already adopts adopted", () =>
    Effect.gen(function* () {
      const sheet = new CSSStyleSheet();
      const root = host().attachShadow({ mode: "open" });
      root.adoptedStyleSheets = [sheet];
      yield* Effect.scoped(ShadowDom.adopt(root, sheet));
      expect(root.adoptedStyleSheets).toStrictEqual([sheet]);
    }),
  );
});
