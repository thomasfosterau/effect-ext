/** Property tests for WARC: what `encodeAll` writes reads back, and no input makes the reader die. */
import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Warc from "@thomasfosterau/effect-ext/Warc";

const matching = (pattern: RegExp) =>
  Arbitrary.schema(Schema.String.check(Schema.isPattern(pattern)));

const name = matching(/^[A-Za-z][A-Za-z0-9-]{0,15}$/).pipe(
  Arbitrary.filter((text) => text.toLowerCase() !== "content-length"),
);
const value = matching(/^[!-~]([ -~]{0,30}[!-~])?$/);

const byte = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 })));
const bytes = (maxLength: number) =>
  Arbitrary.map(Arbitrary.array(byte, { maxLength }), (values) => Uint8Array.from(values));

const record = Arbitrary.all({
  version: Arbitrary.schema(Schema.Literals(["1.0", "1.1"])),
  fields: Arbitrary.array(Arbitrary.all([name, value]), { maxLength: 6 }),
  block: bytes(64),
});

const withoutLength = (fields: Warc.WarcRecord["fields"]) =>
  fields.filter(([text]) => text.toLowerCase() !== "content-length");

const neverDies = (input: Uint8Array) =>
  Effect.map(
    Effect.exit(Warc.parse(input)),
    (exit) => !(Exit.isFailure(exit) && Cause.hasDies(exit.cause)),
  );

describe("Warc properties", () => {
  it.effect.prop(
    "reads back the records it writes",
    [Arbitrary.array(record, { maxLength: 4 })],
    ([records]) =>
      Effect.gen(function* () {
        const read = yield* Warc.parse(Warc.encodeAll(records));
        expect(
          read.map((warcRecord) => ({
            version: warcRecord.version,
            fields: withoutLength(warcRecord.fields),
            block: warcRecord.block,
          })),
        ).toStrictEqual(records.map((result) => ({ ...result, fields: [...result.fields] })));
      }),
  );

  it.effect.prop(
    "fails with a WarcError, never a defect, on arbitrary bytes",
    [bytes(256)],
    ([input]) => neverDies(input),
  );

  it.effect.prop(
    "fails with a WarcError, never a defect, on a truncated file",
    [Arbitrary.array(record, { minLength: 1, maxLength: 3 }), Schema.Natural],
    ([records, cut]) => {
      const file = Warc.encodeAll(records);
      return neverDies(file.subarray(0, cut % (file.length + 1)));
    },
  );
});
