/**
 * What `ShadowDom` promises: under happy-dom, and in each browser.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Document, ShadowDom } from "@thomasfosterau/effect-platform-browser";

const host = Effect.acquireRelease(
  Effect.sync(() => {
    const element = document.createElement("div");
    document.body.append(element);
    return element;
  }),
  (element) => Effect.sync(() => element.remove()),
);

/** Registers the `ShadowDom` contract cases. */
export const shadowDomContract = (label: string): void => {
  describe(`ShadowDom contract (${label})`, () => {
    it.live("attach adopts the styles into the new root, in order", () =>
      Effect.gen(function* () {
        const element = yield* host;
        const shared = yield* ShadowDom.stylesheet("span { margin: 0 }");
        const root = yield* ShadowDom.attach(element, {
          mode: "open",
          styles: ["p { margin: 0 }", shared],
        });
        expect(root.host).toBe(element);
        expect(root.adoptedStyleSheets).toHaveLength(2);
        expect(root.adoptedStyleSheets[1]).toBe(shared);
      }).pipe(Effect.provideService(Document.Document, Document.make(document))),
    );

    it.live("adopt adopts a sheet into the document for the scope", () =>
      Effect.gen(function* () {
        const sheet = yield* ShadowDom.stylesheet("body { --contract: 1 }");
        const before = document.adoptedStyleSheets.length;
        yield* Effect.scoped(
          Effect.andThen(
            ShadowDom.adopt(document, sheet),
            Effect.sync(() => expect(document.adoptedStyleSheets.at(-1)).toBe(sheet)),
          ),
        );
        expect(document.adoptedStyleSheets).toHaveLength(before);
      }).pipe(Effect.provideService(Document.Document, Document.make(document))),
    );
  });
};
