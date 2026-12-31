/**
 * @copyright Thomas Foster
 *
 * Type-level tests for the branded strings: each is a `string`, none is made
 * by assigning one, and no two mix. Checked by the package's `check` task
 * (tsconfig.test.json); the expect-error directives are the assertions.
 * Never executed.
 *
 * @module tests/CanonicalStrings.types
 */
import {
  EmailAddress,
  EncodedBytes,
  Langtag,
  Locale,
  Mime,
  Origin,
  Url,
  UrlPath,
} from "@thomasfosterau/effect-ext";

declare const raw: string;
declare const base64: EncodedBytes.Base64String;
declare const base64Url: EncodedBytes.Base64UrlString;
declare const origin: Origin.Origin;
declare const locale: Locale.Locale;
declare const tag: Langtag.LanguageTag.LanguageTag;

export const widened: ReadonlyArray<string> = [base64, base64Url, origin];

// @ts-expect-error -- a string has not been checked
export const email: EmailAddress.EmailAddress = raw;
// @ts-expect-error -- a string has not been checked
export const mediaType: Mime.MediaType.MediaType = raw;
// @ts-expect-error -- the alphabets differ
export const mixed: EncodedBytes.Base64String = base64Url;
// @ts-expect-error -- decoding takes a checked string
export const decoded = EncodedBytes.decodeBase64(raw);

export const asTag: Langtag.LanguageTag.LanguageTag = locale;
// @ts-expect-error -- a language tag may be one `Intl` refuses
export const asLocale: Locale.Locale = tag;
export const url: Url.Url = Url.HttpUrl.make("https://example.com/");
// @ts-expect-error -- a string has not been checked
export const path: UrlPath.UrlPath = raw;
