import { expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { LocalFonts } from "@thomasfosterau/effect-platform-browser";
import { TestLocalFonts } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const refusal = <A, R>(effect: Effect.Effect<A, LocalFonts.LocalFontsError, R>) =>
  Effect.map(Effect.flip(effect), ({ reason }) => reason);
const bold = {
  postscriptName: "Inter-Bold",
  fullName: "Inter Bold",
  family: "Inter",
  style: "Bold",
};

it.effect("lists the fonts asked for, and reads a file only when its blob runs", () =>
  Effect.gen(function* () {
    const control = yield* TestLocalFonts.Control;
    yield* control.install({ postscriptName: "Menlo" });
    const all = yield* LocalFonts.query();
    const some = yield* LocalFonts.query({ postscriptNames: ["Inter-Bold", "Missing"] });
    const before = yield* control.read;
    const sizes = yield* Effect.forEach(all, (font) => font.blob, { concurrency: 1 });
    expect({
      all: Array.map(all, ({ blob: _blob, ...names }) => names),
      some: Array.map(some, (font) => font.postscriptName),
      before,
      sizes: Array.map(sizes, (blob) => blob.size),
      after: yield* control.read,
    }).toStrictEqual({
      all: [
        bold,
        { postscriptName: "Menlo", fullName: "Menlo", family: "Menlo", style: "Regular" },
      ],
      some: ["Inter-Bold"],
      before: [],
      sizes: [3, 0],
      after: ["Inter-Bold", "Menlo"],
    });
  }).pipe(Effect.provide(TestLocalFonts.layer({ fonts: [{ ...bold, data: new Uint8Array(3) }] }))),
);

it.effect("fails NotAllowed until the user grants the permission", () =>
  Effect.gen(function* () {
    const control = yield* TestLocalFonts.Control;
    const refused = yield* refusal(LocalFonts.query());
    yield* control.setAllowed(true);
    expect([refused, yield* LocalFonts.query()]).toStrictEqual(["NotAllowed", []]);
  }).pipe(Effect.provide(TestLocalFonts.layer({ allow: false }))),
);

it.effect("reports a font file that could not be read", () =>
  Effect.gen(function* () {
    const fonts = LocalFonts.make(() =>
      Promise.resolve([
        { ...bold, blob: () => Promise.reject(new DOMException("gone", "NotReadableError")) },
      ]),
    );
    const [font] = yield* fonts.query();
    expect(yield* refusal(font?.blob ?? Effect.void)).toBe("Failed");
  }),
);

it.effect("fails Unsupported without queryLocalFonts", () =>
  Effect.gen(function* () {
    expect((yield* LocalFonts.LocalFonts).supported).toBe(false);
    expect(yield* refusal(LocalFonts.query())).toBe("Unsupported");
  }).pipe(Effect.provide(TestLocalFonts.layer({ supported: false }))),
);
