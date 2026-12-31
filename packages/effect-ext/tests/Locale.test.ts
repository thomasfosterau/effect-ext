import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Locale from "@thomasfosterau/effect-ext/Locale";
import { LanguageTag } from "@thomasfosterau/effect-ext/Langtag";

const parsed = (input: string) => Option.getOrUndefined(Locale.parse(input));
const make = (tag: string) => Locale.Locale.make(tag);

describe("Locale", () => {
  it.each([
    ["EN-au", "en-AU"],
    ["zh-hant-tw", "zh-Hant-TW"],
    ["iw", "he"],
    ["ar-eg-U-NU-latn", "ar-EG-u-nu-latn"],
  ])("parses %j as %j, which is a language tag too", (input, expected) => {
    expect(parsed(input)).toBe(expected);
    expect(Schema.is(Locale.Locale)(expected)).toBe(true);
    expect(Schema.is(LanguageTag.LanguageTag)(expected)).toBe(true);
  });

  it.each(["", "en_AU", "x-whatever", "i-klingon", "*", "en-", " en"])("refuses %j", (input) => {
    expect(parsed(input)).toBeUndefined();
  });

  it.effect("reads the runtime's own locale", () =>
    Effect.map(Locale.current, (locale) => expect(Schema.is(Locale.Locale)(locale)).toBe(true)),
  );

  it("takes a locale apart", () => {
    const locale = make("zh-Hant-TW-u-nu-latn");
    expect([
      Locale.language(locale),
      Option.getOrUndefined(Locale.script(locale)),
      Option.getOrUndefined(Locale.region(locale)),
      Locale.base(locale),
    ]).toEqual(["zh", "Hant", "TW", "zh-Hant-TW"]);
    expect([Locale.script(make("en")), Locale.region(make("en"))]).toEqual([
      Option.none(),
      Option.none(),
    ]);
  });

  it("sets preferences over the ones stated, and leaves unstated ones out", () => {
    const locale = make("en-AU-u-hc-h23");
    expect(Locale.preferences(locale)).toEqual({ hourCycle: "h23" });
    expect(Locale.preferences(make("en"))).toEqual({});
    expect(Locale.withPreferences(locale, { calendar: "buddhist", numeric: true })).toEqual(
      Option.some("en-AU-u-ca-buddhist-hc-h23-kn"),
    );
    expect(Locale.preferences(make("en-AU-u-ca-buddhist-hc-h23-kn"))).toEqual({
      calendar: "buddhist",
      hourCycle: "h23",
      numeric: true,
    });
  });

  it("refuses a preference that is not well formed", () => {
    expect(pipe(make("en"), Locale.withPreferences({ calendar: "!" }))).toEqual(Option.none());
  });

  it("adds and removes likely subtags", () => {
    expect(Locale.maximize(make("en"))).toBe("en-Latn-US");
    expect(Locale.minimize(make("en-Latn-US"))).toBe("en");
  });

  it("finds the direction from the likely script", () => {
    expect(["ar", "az-IR", "pa-PK", "az", "en"].map((tag) => Locale.direction(make(tag)))).toEqual([
      "rtl",
      "rtl",
      "rtl",
      "ltr",
      "ltr",
    ]);
  });

  it("gives the region's week", () => {
    expect(Option.getOrUndefined(Locale.weekInfo(make("en-US")))).toEqual({
      firstDay: 7,
      weekend: [6, 7],
    });
  });
});
