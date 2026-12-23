// @vitest-environment happy-dom
/**
 * Unit tests for `Document`'s font loading. happy-dom has no Font Loading
 * API, so `installFonts` gives the page a small one: a `FontFaceSet` of
 * faces and a `FontFace` whose `load` settles as told. The real API is in
 * `tests/browser/Fonts.browser.ts`.
 */

import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Document } from "@thomasfosterau/effect-platform-browser";
import { domError, throwing } from "./helpers.ts";

const installed: Array<() => void> = [];

afterEach(() => {
  installed.splice(0).forEach((uninstall) => uninstall());
});

const define = (target: globalThis.Document | Window, key: string, value: unknown): void => {
  Object.defineProperty(target, key, { configurable: true, value });
  installed.push(() => Reflect.deleteProperty(target, key));
};

interface Fonts {
  readonly faces: Array<unknown>;
  readonly loads: Array<ReadonlyArray<string>>;
}

const installFonts = (
  options: { readonly failLoad?: boolean; readonly failParse?: boolean } = {},
): Fonts => {
  const faces: Array<unknown> = [];
  const loads: Array<ReadonlyArray<string>> = [];
  class FakeFontFace {
    readonly family: string;
    constructor(family: string) {
      if (options.failParse === true) throwing("SyntaxError")();
      this.family = family;
    }
    load(): Promise<this> {
      return options.failLoad === true
        ? Promise.reject(domError("NetworkError"))
        : Promise.resolve(this);
    }
  }
  define(document, "fonts", {
    ready: Promise.resolve(),
    add: (face: unknown) => faces.push(face),
    delete: (face: unknown) => faces.splice(faces.indexOf(face), 1),
    load: (...args: ReadonlyArray<string>) => {
      loads.push(args);
      return options.failParse === true
        ? Promise.reject(domError("SyntaxError"))
        : Promise.resolve([]);
    },
  });
  define(window, "FontFace", FakeFontFace);
  return { faces, loads };
};

const page = Layer.succeed(Document.Document, Document.make(document));

describe("Document.fontsReady", () => {
  it.effect("completes once document.fonts is ready", () =>
    Effect.sync(() => installFonts()).pipe(
      Effect.andThen(Document.fontsReady),
      Effect.provide(page),
    ),
  );

  it.effect("completes at once without the Font Loading API", () =>
    Effect.provide(Document.fontsReady, page),
  );
});

describe("Document.loadFont", () => {
  it.effect("loads the faces a font names, for some text or all", () =>
    Effect.gen(function* () {
      const fonts = installFonts();
      expect(yield* Document.loadFont("16px Inter")).toStrictEqual([]);
      yield* Document.loadFont("16px Inter", "Hi");
      expect(fonts.loads).toStrictEqual([["16px Inter"], ["16px Inter", "Hi"]]);
    }).pipe(Effect.provide(page)),
  );

  it.effect("fails InvalidName for a font that does not parse", () =>
    Effect.gen(function* () {
      installFonts({ failParse: true });
      expect((yield* Effect.flip(Document.loadFont("nonsense"))).reason).toBe("InvalidName");
    }).pipe(Effect.provide(page)),
  );

  it.effect("fails Unsupported without the Font Loading API", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(Document.loadFont("16px Inter"))).reason).toBe("Unsupported");
    }).pipe(Effect.provide(page)),
  );
});

describe("Document.addFont", () => {
  it.effect("adds a loaded face for the scope", () =>
    Effect.gen(function* () {
      const fonts = installFonts();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const face = yield* Document.addFont("Inter", "url(/inter.woff2)");
          expect(face.family).toBe("Inter");
          expect(fonts.faces).toStrictEqual([face]);
        }),
      );
      expect(fonts.faces).toStrictEqual([]);
    }).pipe(Effect.provide(page)),
  );

  it.effect("fails Failed when the face does not load, adding nothing", () =>
    Effect.gen(function* () {
      const fonts = installFonts({ failLoad: true });
      const error = yield* Effect.flip(
        Effect.scoped(Document.addFont("Inter", "url(/missing.woff2)")),
      );
      expect([error.operation, error.reason]).toStrictEqual(["addFont", "Failed"]);
      expect(fonts.faces).toStrictEqual([]);
    }).pipe(Effect.provide(page)),
  );

  it.effect("fails InvalidName for a descriptor that does not parse", () =>
    Effect.gen(function* () {
      installFonts({ failParse: true });
      const error = yield* Effect.flip(
        Effect.scoped(Document.addFont("Inter", "url(/inter.woff2)", { weight: "heavy" })),
      );
      expect(error.reason).toBe("InvalidName");
    }).pipe(Effect.provide(page)),
  );

  it.effect("fails Unsupported with no document", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Effect.scoped(Document.addFont("Inter", new ArrayBuffer(0))),
      );
      expect(error.reason).toBe("Unsupported");
    }).pipe(Effect.provideService(Document.Document, Document.make())),
  );
});
