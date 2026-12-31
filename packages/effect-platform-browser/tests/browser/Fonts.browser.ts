/**
 * `Document`'s font loading against each browser's Font Loading API, with
 * a 660-byte font of two box glyphs built for the test.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Document } from "@thomasfosterau/effect-platform-browser";

const FONT =
  "AAEAAAAKAIAAAwAgT1MvMkUgRP0AAAEoAAAAYGNtYXAADACUAAABkAAAADRnbHlmTjxOOgAAAcwAAAA0aGVhZDABCRQAAACsAAAANmhoZWEFegH2AAAA5AAAACRobXR4ArwAZAAAAYgAAAAGbG9jYQAaAA0AAAHEAAAABm1heHAABAAGAAABCAAAACBuYW1l5hNRFAAAAgAAAABpcG9zdAAoAAAAAAJsAAAAJgABAAAAAQAAQaa7ul8PPPUAAwPoAAAAAOdJYrwAAAAA50livABkAAAB9AK8AAAAAwACAAAAAAAAAAEAAAMg/zgAAAJYAGQAZAH0AAEAAAAAAAAAAAAAAAAAAAABAAEAAAACAAQAAQAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAwJYAZAABQAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAPz8/PwAAAEEAQQMgAAAAAAMgAMgAAAAAAAAAAAAAAAAAAAAgAAACWABkAGQAAAAAAAIAAAADAAAAFAADAAEAAAAUAAQAIAAAAAQABAABAAAAQf//AAAAQf///8AAAQAAAAAAAAANABoAAAABAGQAAAH0ArwAAwAAMxEhEWQBkAK8/UQAAAEAZAAAAfQCvAADAAAzESERZAGQArz9RAAAAAAEADYAAQAAAAAAAQAKAAAAAQAAAAAAAgAHAAoAAwABBAkAAQAUABEAAwABBAkAAgAOACVFZmZlY3RUZXN0UmVndWxhcgBFAGYAZgBlAGMAdABUAGUAcwB0AFIAZQBnAHUAbABhAHIAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAAJAAA";

const fontBytes = Uint8Array.from(atob(FONT), (char) => char.charCodeAt(0));

const page = Effect.provideService(Document.Document, Document.make(document));

describe("Fonts in the browser", () => {
  it.live("addFont loads a face, adds it for the scope and removes it after", () =>
    Effect.gen(function* () {
      const face = yield* Effect.scoped(
        Effect.gen(function* () {
          const added = yield* Document.addFont("EffectTest", fontBytes);
          expect(added.status).toBe("loaded");
          expect(document.fonts.has(added)).toBe(true);
          expect(yield* Document.loadFont("16px EffectTest", "A")).toStrictEqual([added]);

          return added;
        }),
      );
      expect(document.fonts.has(face)).toBe(false);
    }).pipe(page),
  );

  it.live("addFont fails Failed for bytes that are not a font", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Effect.scoped(Document.addFont("Broken", new Uint8Array([1, 2, 3]))),
      );
      expect(error.reason).toBe("Failed");
    }).pipe(page),
  );

  it.live("fontsReady completes once the document's fonts are ready", () =>
    Effect.gen(function* () {
      yield* Document.fontsReady;
      expect(document.fonts.status).toBe("loaded");
    }).pipe(page),
  );
});
