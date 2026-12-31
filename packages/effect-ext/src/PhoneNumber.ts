/**
 * Phone numbers as a branded string in E.164 form: `+`, the country code and
 * the rest of the number, 7 to 15 digits with nothing between them
 * (`+61491570006`).
 *
 * This checks the form only. Whether a country code or a number is assigned
 * needs numbering-plan data, which is not bundled. A number in national form
 * (`0491 570 006`) is refused, since it does not say its country.
 *
 * @since 0.18.0
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Canonical from "./internal/canonical-string.ts";

const E164 = /^\+[1-9]\d{6,14}$/;
/** RFC 3966's visual separators, spaces, and the dashes a word processor puts in their place. */
const SEPARATORS = /[\s().\u2010-\u2015-]/g;
/** The `(0)` in `+44 (0)20 …`: dialled only inside the country, so keeping it would change the number. */
const TRUNK_PREFIX = /\(\s*0\s*\)/;

const normalize = (input: string): Option.Option<string> =>
  TRUNK_PREFIX.test(input)
    ? Option.none()
    : Option.liftPredicate(input.replace(SEPARATORS, ""), (digits) => E164.test(digits));

const definition: Canonical.Definition = {
  title: "phone number",
  description: "An international phone number in E.164 form.",
  expected: "an international phone number (E.164)",
  normalize,
};

/**
 * A phone number in E.164 form. {@link PhoneNumberFromString} and
 * {@link parse} accept one with separators.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { PhoneNumber } from "@thomasfosterau/effect-ext/PhoneNumber"
 *
 * console.log(Schema.is(PhoneNumber)("+61491570006")) // true
 * console.log(Schema.is(PhoneNumber)("+61 491 570 006")) // false: separators
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const PhoneNumber = Canonical.canonical("PhoneNumber", definition);

/**
 * A phone number in E.164 form.
 *
 * @since 0.18.0
 * @category models
 */
export type PhoneNumber = typeof PhoneNumber.Type;

/**
 * Decodes an international number as written, dropping spaces, dashes, dots
 * and parentheses. One with a `(0)` in it is refused: that digit is not
 * dialled from abroad. Encodes a number as itself.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { PhoneNumberFromString } from "@thomasfosterau/effect-ext/PhoneNumber"
 *
 * console.log(Schema.decodeUnknownSync(PhoneNumberFromString)("+1 (202) 555-0123")) // "+12025550123"
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const PhoneNumberFromString: Schema.Codec<PhoneNumber, string> = Canonical.fromString(
  PhoneNumber,
  definition,
);

/**
 * The decoded side of {@link PhoneNumberFromString}: a {@link PhoneNumber}.
 *
 * @since 0.18.0
 * @category models
 */
export type PhoneNumberFromString = typeof PhoneNumberFromString.Type;

/**
 * Parses an international number, with or without separators; `None` for
 * anything else.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as PhoneNumber from "@thomasfosterau/effect-ext/PhoneNumber"
 *
 * console.log(Option.getOrUndefined(PhoneNumber.parse("+61 491 570 006"))) // "+61491570006"
 * console.log(Option.isNone(PhoneNumber.parse("0491 570 006"))) // true
 * console.log(Option.isNone(PhoneNumber.parse("+44 (0)20 7946 0000"))) // true
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const parse = (input: string): Option.Option<PhoneNumber> => decodeOption(input);

const decodeOption = Schema.decodeOption(PhoneNumberFromString);
