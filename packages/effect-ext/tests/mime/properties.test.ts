/** Property tests for MIME types: serialising is canonical, and a serialised type parses back to the same value. */
import { describe, expect, it } from "vite-plus/test";
import * as Option from "effect/Option";
import * as fc from "fast-check";
import { MimeType } from "@thomasfosterau/effect-ext/Mime";

const chars = fc.constantFrom(
  ...'aAzZ09-+.;=/"\\ \t,é\u00ff€'.split(""),
  "text",
  "html",
  "charset",
);
const mimeLike = fc.oneof(fc.string(), fc.string({ unit: chars, maxLength: 40 }));

describe("MimeType properties", () => {
  it("parses a serialised type back to the same value", () => {
    fc.assert(
      fc.property(mimeLike, (input) => {
        Option.map(MimeType.parse(input), (mime) => {
          const serialised = MimeType.serialize(mime);
          expect(MimeType.parse(serialised)).toStrictEqual(Option.some(mime));
          expect(Option.map(MimeType.parse(serialised), MimeType.serialize)).toStrictEqual(
            Option.some(serialised),
          );
        });
      }),
    );
  });
});
