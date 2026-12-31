import { describe, expect, layer, test } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Digest from "effect/crypto/Digest";
import * as Integrity from "@thomasfosterau/effect-ext/Integrity";

/** The SHA-256 of nothing. */
const EMPTY = Integrity.Integrity.make("sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=");
const bytes = new TextEncoder().encode("alert(1)");

describe("Integrity", () => {
  test.each([
    EMPTY,
    "SHA256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=",
    "sha256-47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU",
  ])("parses %j", (input) => {
    expect(Integrity.parse(input)).toEqual(Option.some(EMPTY));
  });

  test.each([
    "",
    "md5-1B2M2Y8AsgTpgAmY7PhCfg==",
    "sha256-47DEQpj8",
    // A SHA-256 digest under another algorithm's name.
    EMPTY.replace("sha256", "sha512"),
    `'${EMPTY}'`,
    `${EMPTY} ${EMPTY}`,
  ])("refuses %j", (input) => {
    expect(Integrity.parse(input)).toEqual(Option.none());
  });

  test("reads an attribute, leaving out options and what it does not know", () => {
    expect(Integrity.parseMetadata(` md5-x\n${EMPTY}?ct=text/css\t`)).toEqual([EMPTY]);
    expect(Integrity.parseMetadata("")).toEqual([]);
  });

  test("quotes a hash for a content security policy", () => {
    expect(Integrity.toCspSource(EMPTY)).toBe(`'${EMPTY}'`);
  });
});

layer(Digest.layerWebCrypto)("Integrity hashing", (it) => {
  it.effect.each(["sha256", "sha384", "sha512"] as const)("hashes with %s", (name) =>
    Effect.gen(function* () {
      const hash = yield* Integrity.of(name, bytes);
      expect(Integrity.algorithm(hash)).toBe(name);
      expect(yield* Integrity.verify([hash], bytes)).toBe(true);
      expect(yield* Integrity.verify([hash], new Uint8Array())).toBe(false);
    }),
  );

  it.effect("hashes nothing to the known digest", () =>
    Effect.map(Integrity.of("sha256", new Uint8Array()), (hash) => expect(hash).toBe(EMPTY)),
  );

  it.effect("checks only the strongest algorithm listed", () =>
    Effect.gen(function* () {
      const weak = yield* Integrity.of("sha256", bytes);
      const strong = yield* Integrity.of("sha512", bytes);
      const other = yield* Integrity.of("sha512", new Uint8Array());
      expect(yield* Integrity.verify([weak, other], bytes)).toBe(false);
      expect(yield* Integrity.verify([EMPTY, other, strong], bytes)).toBe(true);
    }),
  );
});
