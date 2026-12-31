import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HeaderName from "@thomasfosterau/effect-ext/HeaderName";

describe("HeaderName", () => {
  it("lower-cases a token", () => {
    expect(HeaderName.parse("X-Request-ID")).toEqual(Option.some("x-request-id"));
    expect(Schema.is(HeaderName.HeaderName)("X-Request-ID")).toBe(false);
  });

  it.each(["", "content type", "x:y", "x\r\nset-cookie", "é", "x\n", ":path"])(
    "refuses %j",
    (input) => {
      expect(HeaderName.parse(input)).toEqual(Option.none());
    },
  );
});
