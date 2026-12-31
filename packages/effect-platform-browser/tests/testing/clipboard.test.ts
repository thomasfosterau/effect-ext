/**
 * Unit tests for `BrowserTesting`'s `TestClipboard`, the in-memory double for
 * `@effect/platform-browser`'s `Clipboard`.
 */

import { describe, expect, it } from "@effect/vitest";
import * as Clipboard from "@effect/platform-browser/Clipboard";
import * as Effect from "effect/Effect";
import { TestClipboard } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

describe("TestClipboard", () => {
  it.effect("reads and writes text, clears, and exposes the contents", () =>
    Effect.gen(function* () {
      const result = yield* Effect.provide(
        Effect.gen(function* () {
          const clipboard = yield* Clipboard.Clipboard;
          const control = yield* TestClipboard.Control;
          const seeded = yield* clipboard.readString;
          yield* clipboard.writeString("copied");
          const written = yield* control.text;
          yield* control.setText("pasted by the user");
          const pasted = yield* clipboard.readString;
          yield* clipboard.clear;

          return { seeded, written, pasted, cleared: yield* control.text };
        }),
        TestClipboard.layer("seed"),
      );
      expect(result).toStrictEqual({
        seeded: "seed",
        written: "copied",
        pasted: "pasted by the user",
        cleared: "",
      });
    }),
  );

  it.effect("stores written items in place of text", () =>
    Effect.gen(function* () {
      const { clipboard, control } = TestClipboard.make("text");
      // `ClipboardItem` is browser-only; the double stores whatever it is given.
      const items: ClipboardItems = [];
      const result = yield* Effect.gen(function* () {
        yield* clipboard.write(items);

        return {
          read: yield* clipboard.read,
          items: yield* control.items,
          text: yield* control.text,
        };
      });
      expect(result).toStrictEqual({ read: items, items, text: "" });
    }),
  );

  it.effect("fails every operation while denied", () =>
    Effect.gen(function* () {
      const { clipboard, control } = TestClipboard.make();
      const result = yield* Effect.gen(function* () {
        yield* control.setDenied(true);
        const errors = yield* Effect.all(
          [
            Effect.flip(clipboard.readString),
            Effect.flip(clipboard.read),
            Effect.flip(clipboard.writeString("x")),
            Effect.flip(clipboard.write([])),
          ],
          { concurrency: 1 },
        );
        yield* control.setDenied(false);
        yield* clipboard.writeString("ok");

        return { messages: errors.map((error) => error.message), text: yield* control.text };
      });
      expect(result).toStrictEqual({
        messages: [
          "Unable to read a string from clipboard",
          "Unable to read from clipboard",
          "Unable to write a string to clipboard",
          "Unable to write to clipboard",
        ],
        text: "ok",
      });
    }),
  );
});
