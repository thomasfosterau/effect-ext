/** Property tests for HAR: the reader fails with a `HarError`, never a defect, whatever it is given. */
import { describe, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Har from "@thomasfosterau/effect-ext/Har";

const neverDies = (text: string) =>
  Effect.map(
    Effect.exit(Har.parse(text)),
    (exit) => !(Exit.isFailure(exit) && Cause.hasDies(exit.cause)),
  );

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const json = Arbitrary.map(Arbitrary.schema(Schema.Json), (value) => toJson(value));

const log = Arbitrary.map(
  Arbitrary.array(Arbitrary.schema(Schema.Json), { maxLength: 3 }),
  (entries) => toJson({ log: { version: "1.2", creator: { name: "x", version: "1" }, entries } }),
);

describe("Har properties", () => {
  it.effect.prop("never dies on arbitrary text", [Schema.String], ([text]) => neverDies(text));

  it.effect.prop("never dies on arbitrary JSON", [json], ([text]) => neverDies(text));

  it.effect.prop("never dies on a log of arbitrary entries", [log], ([text]) => neverDies(text));
});
