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
import { EmailAddress, EncodedBytes, Mime, Origin } from "@thomasfosterau/effect-ext";

declare const raw: string;
declare const base64: EncodedBytes.Base64String;
declare const base64Url: EncodedBytes.Base64UrlString;
declare const origin: Origin.Origin;

export const widened: ReadonlyArray<string> = [base64, base64Url, origin];

// @ts-expect-error -- a string has not been checked
export const email: EmailAddress.EmailAddress = raw;
// @ts-expect-error -- a string has not been checked
export const mediaType: Mime.MediaType.MediaType = raw;
// @ts-expect-error -- the alphabets differ
export const mixed: EncodedBytes.Base64String = base64Url;
// @ts-expect-error -- decoding takes a checked string
export const decoded = EncodedBytes.decodeBase64(raw);
