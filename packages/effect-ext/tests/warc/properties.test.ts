/** Property tests for WARC: what `encodeAll` writes reads back, and no input makes the reader die. */
import { describe, expect, it } from "vite-plus/test";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as fc from "fast-check";
import * as Warc from "@thomasfosterau/effect-ext/Warc";

const name = fc
  .stringMatching(/^[A-Za-z][A-Za-z0-9-]{0,15}$/)
  .filter((n) => n.toLowerCase() !== "content-length");
const value = fc.stringMatching(/^[!-~]([ -~]{0,30}[!-~])?$/);

const record: fc.Arbitrary<Warc.WarcRecord> = fc.record({
  version: fc.constantFrom<Warc.Version>("1.0", "1.1"),
  fields: fc.array(fc.tuple(name, value), { maxLength: 6 }),
  block: fc.uint8Array({ maxLength: 64 }),
});

const withoutLength = (fields: Warc.WarcRecord["fields"]) =>
  fields.filter(([n]) => n.toLowerCase() !== "content-length");

const dies = (bytes: Uint8Array): boolean => {
  const exit = Effect.runSync(Effect.exit(Warc.parse(bytes)));
  return Exit.isFailure(exit) && Cause.hasDies(exit.cause);
};

describe("Warc properties", () => {
  it("reads back the records it writes", () => {
    fc.assert(
      fc.property(fc.array(record, { maxLength: 4 }), (records) => {
        const read = Effect.runSync(Warc.parse(Warc.encodeAll(records)));
        expect(
          read.map((r) => ({
            version: r.version,
            fields: withoutLength(r.fields),
            block: r.block,
          })),
        ).toStrictEqual(records.map((r) => ({ ...r, fields: [...r.fields] })));
      }),
    );
  });

  it("fails with a WarcError, never a defect, on arbitrary bytes", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 256 }), (bytes) => {
        expect(dies(bytes)).toBe(false);
      }),
    );
  });

  it("fails with a WarcError, never a defect, on a truncated file", () => {
    fc.assert(
      fc.property(fc.array(record, { minLength: 1, maxLength: 3 }), fc.nat(), (records, cut) => {
        const bytes = Warc.encodeAll(records);
        expect(dies(bytes.subarray(0, cut % (bytes.length + 1)))).toBe(false);
      }),
    );
  });
});
