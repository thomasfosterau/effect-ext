/** Property tests for HAR: the reader fails with a `HarError`, never a defect, whatever it is given. */
import { describe, expect, it } from "vite-plus/test";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as fc from "fast-check";
import * as Har from "@thomasfosterau/effect-ext/Har";

const dies = (text: string): boolean => {
  const exit = Effect.runSync(Effect.exit(Har.parse(text)));
  return Exit.isFailure(exit) && Cause.hasDies(exit.cause);
};

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const log = fc
  .array(fc.jsonValue(), { maxLength: 3 })
  .map((entries) =>
    toJson({ log: { version: "1.2", creator: { name: "x", version: "1" }, entries } }),
  );

describe("Har properties", () => {
  it("never dies on arbitrary text, arbitrary JSON or a log of arbitrary entries", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json(), log), (text) => {
        expect(dies(text)).toBe(false);
      }),
    );
  });
});
