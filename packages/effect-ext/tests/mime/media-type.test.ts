import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MediaType } from "@thomasfosterau/effect-ext/Mime";

describe("MediaType", () => {
  it("normalises as a MIME type serialises", () => {
    expect(MediaType.parse("Text/HTML ; Charset=utf-8; charset=x; bad")).toStrictEqual(
      Option.some("text/html;charset=utf-8"),
    );
    expect(MediaType.parse('text/plain;title="a \\" b"')).toStrictEqual(
      Option.some('text/plain;title="a \\" b"'),
    );
    expect(MediaType.parse("text")).toStrictEqual(Option.none());
  });

  it("holds only the canonical spelling", () => {
    const is = Schema.is(MediaType.MediaType);
    expect([is("text/html;charset=utf-8"), is("text/html; charset=utf-8")]).toEqual([true, false]);
  });

  it("gives the parts, and the essence without parameters", () => {
    const html = MediaType.MediaType.make("text/html;charset=utf-8");
    expect(MediaType.toMimeType(html).parameters).toEqual([["charset", "utf-8"]]);
    expect(MediaType.essence(html)).toBe("text/html");
  });

  it("writes a parsed MIME type", () => {
    const html = MediaType.MediaType.make('text/html;title="a b"');
    expect(MediaType.fromMimeType(MediaType.toMimeType(html))).toBe(html);
  });
});
