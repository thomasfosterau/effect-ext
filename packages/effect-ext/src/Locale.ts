/**
 * Locales, as `Intl.Locale` understands them: a language with its script,
 * region and formatting preferences (`en-AU`, `ar-EG-u-nu-latn`).
 *
 * A {@link Locale} is a branded string and not an `Intl.Locale` object, so
 * two are equal exactly when they are `===`, and one goes as it is into
 * JSON, a map key or any `Intl` or `DateTime` function that takes locales.
 * It holds what `Intl.Locale` writes back: canonical case, and current codes
 * for retired ones (`iw` becomes `he`).
 *
 * Every `Locale` is also a `LanguageTag` of
 * `@thomasfosterau/effect-ext/Langtag`. The reverse does not hold: a
 * language tag may be private-use (`x-whatever`) or grandfathered
 * (`i-klingon`), which `Intl` refuses. Retired codes and likely subtags come
 * from the runtime's own CLDR data, so runtimes can differ on them.
 *
 * @since 0.18.0
 */
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Canonical from "./internal/canonical-string.ts";
import * as LanguageTag from "./langtag/language-tag.ts";

const construct = Option.liftThrowable(
  (tag: string, options?: Intl.LocaleOptions) => new Intl.Locale(tag, options),
);

const definition: Canonical.Definition = {
  title: "locale",
  description: "A Unicode BCP 47 locale identifier, as Intl.Locale serialises it.",
  expected: "a locale",
  // Going through `LanguageTag` is what makes the second brand true.
  normalize: (input) =>
    Option.flatMap(construct(input), (locale) => LanguageTag.parse(locale.toString())),
};

/**
 * A locale in its canonical spelling. {@link LocaleFromString} and
 * {@link parse} accept any spelling.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { Locale } from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(Schema.is(Locale)("en-AU")) // true
 * console.log(Schema.is(Locale)("en_AU")) // false
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const Locale = Canonical.canonical("Locale", definition).pipe(Schema.brand("LanguageTag"));

/**
 * A locale in its canonical spelling.
 *
 * @since 0.18.0
 * @category models
 */
export type Locale = typeof Locale.Type;

/**
 * Decodes a locale in any spelling `Intl.Locale` accepts. Encodes a locale
 * as itself.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { LocaleFromString } from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(Schema.decodeUnknownSync(LocaleFromString)("EN-au")) // "en-AU"
 * console.log(Schema.decodeUnknownSync(LocaleFromString)("iw")) // "he"
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const LocaleFromString: Schema.Codec<Locale, string> = Canonical.fromString(
  Locale,
  definition,
);

/**
 * The decoded side of {@link LocaleFromString}: a {@link Locale}.
 *
 * @since 0.18.0
 * @category models
 */
export type LocaleFromString = typeof LocaleFromString.Type;

/**
 * Parses a locale in any spelling, a `LanguageTag` included; `None` for what
 * `Intl.Locale` refuses.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(Option.getOrUndefined(Locale.parse("zh-hant-tw"))) // "zh-Hant-TW"
 * console.log(Option.isNone(Locale.parse("x-whatever"))) // true
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const parse = (input: string): Option.Option<Locale> => decodeOption(input);

const decodeOption = Schema.decodeOption(LocaleFromString);

/** What `Intl.Locale` wrote; the check would only parse it again. */
const fromIntl = (locale: Intl.Locale): Locale =>
  Locale.make(locale.toString(), { disableChecks: true });

/**
 * The locale the runtime formats in when it is given none.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(typeof Effect.runSync(Locale.current)) // "string"
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const current: Effect.Effect<Locale> = Effect.sync(() =>
  fromIntl(new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale)),
);

/**
 * The platform's object for a locale.
 *
 * @example
 * ```ts
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(Locale.toIntl(Locale.Locale.make("en-AU")).region) // "AU"
 * ```
 *
 * @since 0.18.0
 * @category conversions
 */
export const toIntl = (self: Locale): Intl.Locale => new Intl.Locale(self);

/**
 * The primary language (`en` in `en-AU`), `und` when it is undetermined.
 *
 * @example
 * ```ts
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(Locale.language(Locale.Locale.make("pt-BR"))) // "pt"
 * ```
 *
 * @since 0.18.0
 * @category getters
 */
export const language = (self: Locale): string => toIntl(self).language;

/**
 * The script (`Hant` in `zh-Hant-TW`); `None` when the locale names none.
 * {@link maximize} adds the likely one.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(Option.getOrUndefined(Locale.script(Locale.Locale.make("zh-Hant-TW")))) // "Hant"
 * ```
 *
 * @since 0.18.0
 * @category getters
 */
export const script = (self: Locale): Option.Option<string> =>
  Option.fromUndefinedOr(toIntl(self).script);

/**
 * The region: an ISO 3166-1 country (`AU`) or a UN M49 area (`419`). `None`
 * when the locale names none.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(Option.getOrUndefined(Locale.region(Locale.Locale.make("es-419")))) // "419"
 * console.log(Option.isNone(Locale.region(Locale.Locale.make("es")))) // true
 * ```
 *
 * @since 0.18.0
 * @category getters
 */
export const region = (self: Locale): Option.Option<string> =>
  Option.fromUndefinedOr(toIntl(self).region);

/**
 * The locale without its extensions: language, script, region and variants.
 *
 * @example
 * ```ts
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(Locale.base(Locale.Locale.make("en-AU-u-hc-h23"))) // "en-AU"
 * ```
 *
 * @since 0.18.0
 * @category getters
 */
export const base = (self: Locale): Locale => fromIntl(new Intl.Locale(toIntl(self).baseName));

/**
 * The formatting preferences a locale can carry, as its `-u-` extension
 * writes them. An absent one is left to the locale's own convention.
 *
 * - `calendar` — such as `gregory` or `buddhist`.
 * - `collation` — such as `phonebk`.
 * - `hourCycle` — `h11`, `h12`, `h23` or `h24`.
 * - `caseFirst` — which case sorts first, `false` for neither.
 * - `numeric` — whether `2` sorts before `10`.
 * - `numberingSystem` — such as `latn` or `arab`.
 *
 * @since 0.18.0
 * @category models
 */
export interface Preferences {
  readonly calendar?: string;
  readonly collation?: string;
  readonly hourCycle?: "h11" | "h12" | "h23" | "h24";
  readonly caseFirst?: "upper" | "lower" | "false";
  readonly numeric?: boolean;
  readonly numberingSystem?: string;
}

const KEYS = [
  "calendar",
  "collation",
  "hourCycle",
  "caseFirst",
  "numeric",
  "numberingSystem",
] as const satisfies ReadonlyArray<keyof Preferences>;

/**
 * The preferences a locale states; those it leaves out are absent.
 *
 * @example
 * ```ts
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(Locale.preferences(Locale.Locale.make("ar-EG-u-hc-h23-nu-latn")))
 * // { hourCycle: "h23", numberingSystem: "latn" }
 * ```
 *
 * @since 0.18.0
 * @category getters
 */
export const preferences = (self: Locale): Preferences => {
  const locale = toIntl(self);
  // `numeric` reads `false` both when it is off and when it is not stated.
  const stated = KEYS.filter((key) => locale[key] !== undefined && locale[key] !== false);
  return Record.fromEntries(stated.map((key) => [key, locale[key]]));
};

/**
 * The locale with some preferences replaced and the rest kept. `None` when a
 * value is not well-formed (a calendar named `not a calendar`).
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * const australian = Locale.Locale.make("en-AU")
 * console.log(Option.getOrUndefined(Locale.withPreferences(australian, { hourCycle: "h23" }))) // "en-AU-u-hc-h23"
 * ```
 *
 * @since 0.18.0
 * @category combinators
 */
export const withPreferences: {
  (preferences: Preferences): (self: Locale) => Option.Option<Locale>;
  (self: Locale, preferences: Preferences): Option.Option<Locale>;
} = dual(2, (self: Locale, changes: Preferences): Option.Option<Locale> =>
  Option.map(construct(self, changes), fromIntl),
);

/**
 * The locale with its likely script and region filled in.
 *
 * @example
 * ```ts
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(Locale.maximize(Locale.Locale.make("en"))) // "en-Latn-US"
 * ```
 *
 * @since 0.18.0
 * @category combinators
 */
export const maximize = (self: Locale): Locale => fromIntl(toIntl(self).maximize());

/**
 * The shortest locale that {@link maximize} takes to the same one.
 *
 * @example
 * ```ts
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(Locale.minimize(Locale.Locale.make("en-Latn-US"))) // "en"
 * ```
 *
 * @since 0.18.0
 * @category combinators
 */
export const minimize = (self: Locale): Locale => fromIntl(toIntl(self).minimize());

/**
 * Which way the locale's text runs, for an HTML `dir`. The likely script
 * decides, so it does not depend on `Intl.Locale`'s own text information,
 * which not every engine has.
 *
 * @example
 * ```ts
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * console.log(Locale.direction(Locale.Locale.make("ar-EG"))) // "rtl"
 * console.log(Locale.direction(Locale.Locale.make("en-AU"))) // "ltr"
 * ```
 *
 * @since 0.18.0
 * @category getters
 */
export const direction = (self: Locale): "ltr" | "rtl" => LanguageTag.direction(maximize(self));

/**
 * A locale's week. Days count from 1 (Monday) to 7 (Sunday).
 *
 * @since 0.18.0
 * @category models
 */
export interface WeekInfo {
  readonly firstDay: number;
  readonly weekend: ReadonlyArray<number>;
}

/** Engines moved from the `weekInfo` accessor to `getWeekInfo()`; Firefox had neither for years. */
interface WithWeekInfo {
  readonly weekInfo?: WeekInfo;
  readonly getWeekInfo?: () => WeekInfo;
}

/**
 * When the locale's week starts and which days are its weekend. `None` on an
 * engine that does not say.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as Locale from "@thomasfosterau/effect-ext/Locale"
 *
 * const week = Locale.weekInfo(Locale.Locale.make("en-AU"))
 * console.log(Option.getOrUndefined(week)?.firstDay) // 1
 * ```
 *
 * @since 0.18.0
 * @category getters
 */
export const weekInfo = (self: Locale): Option.Option<WeekInfo> => {
  const locale: WithWeekInfo = toIntl(self);
  return Option.map(
    Option.fromUndefinedOr(locale.getWeekInfo?.() ?? locale.weekInfo),
    ({ firstDay, weekend }) => ({ firstDay, weekend }),
  );
};
