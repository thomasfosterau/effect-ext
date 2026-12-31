/**
 * Email addresses as a branded string: `local@domain`, checked and in one
 * spelling.
 *
 * The local part is RFC 5321's `Dot-string`, up to 64 characters, and keeps
 * its case, which only the receiving server may ignore. The domain is a DNS
 * name of two labels or more, in lower-case ASCII (an internationalised name
 * in its `xn--` form). The whole is at most 254 characters, the longest that
 * fits an SMTP path.
 *
 * Refused, though the RFCs allow them somewhere: quoted local parts
 * (`"a b"@example.com`), address literals (`a@[192.0.2.1]`), single-label
 * hosts (`root@localhost`) and non-ASCII local parts (RFC 6531). A display
 * name (`Ada <ada@example.com>`) is not part of an address.
 *
 * An address that passes is well-formed. Only a message sent to it shows
 * that it exists.
 *
 * @since 0.18.0
 */
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Host from "effect/net/Host";
import * as Canonical from "./internal/canonical-string.ts";

const MAX_LENGTH = 254;
const MAX_LOCAL_LENGTH = 64;
const LOCAL_PART = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const SURROUNDING_WHITESPACE = /^[\t\n\f\r ]+|(?<![\t\n\f\r ])[\t\n\f\r ]+$/g;

/** Mail goes to host names, so `_` (a DNS service name) and the root's trailing dot are out. */
const isMailDomain = (domain: string): boolean =>
  domain.includes(".") && !domain.endsWith(".") && !domain.includes("_");

const normalize = (input: string): Option.Option<string> => {
  const text = input.replace(SURROUNDING_WHITESPACE, "");
  const at = text.lastIndexOf("@");
  const local = text.slice(0, Math.max(at, 0));
  if (local.length > MAX_LOCAL_LENGTH || !LOCAL_PART.test(local)) return Option.none();
  return Result.getSuccess(Host.domainNameFromString(text.slice(at + 1))).pipe(
    Option.filter(isMailDomain),
    Option.map((domain) => `${local}@${domain}`),
    Option.filter((address) => address.length <= MAX_LENGTH),
  );
};

const definition: Canonical.Definition = {
  title: "email address",
  description: "An email address (RFC 5321 Mailbox) with a lower-case ASCII domain.",
  expected: "an email address",
  normalize,
};

/**
 * An email address in its canonical spelling. {@link EmailAddressFromString}
 * and {@link parse} accept any spelling.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { EmailAddress } from "@thomasfosterau/effect-ext/EmailAddress"
 *
 * console.log(Schema.is(EmailAddress)("ada@example.com")) // true
 * console.log(Schema.is(EmailAddress)("ada@EXAMPLE.com")) // false: not canonical
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const EmailAddress = Canonical.canonical("EmailAddress", definition);

/**
 * An email address in its canonical spelling.
 *
 * @since 0.18.0
 * @category models
 */
export type EmailAddress = typeof EmailAddress.Type;

/**
 * Decodes an email address as typed: surrounding whitespace is dropped and
 * the domain put in lower-case ASCII. Encodes an address as itself.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { EmailAddressFromString } from "@thomasfosterau/effect-ext/EmailAddress"
 *
 * const decode = Schema.decodeUnknownSync(EmailAddressFromString)
 * console.log(decode(" Ada.Lovelace@Example.COM ")) // "Ada.Lovelace@example.com"
 * console.log(decode("ada@bücher.example")) // "ada@xn--bcher-kva.example"
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const EmailAddressFromString: Schema.Codec<EmailAddress, string> = Canonical.fromString(
  EmailAddress,
  definition,
);

/**
 * The decoded side of {@link EmailAddressFromString}: an {@link EmailAddress}.
 *
 * @since 0.18.0
 * @category models
 */
export type EmailAddressFromString = typeof EmailAddressFromString.Type;

/**
 * Parses an email address in any accepted spelling; `None` for anything else.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as EmailAddress from "@thomasfosterau/effect-ext/EmailAddress"
 *
 * console.log(Option.getOrUndefined(EmailAddress.parse("ada@Example.com"))) // "ada@example.com"
 * console.log(Option.isNone(EmailAddress.parse("ada@localhost"))) // true
 * console.log(Option.isNone(EmailAddress.parse("ada@example.com\r\nBcc: eve@evil.test"))) // true
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const parse = (input: string): Option.Option<EmailAddress> => decodeOption(input);

const decodeOption = Schema.decodeOption(EmailAddressFromString);

/**
 * The part before the `@`, case kept.
 *
 * @example
 * ```ts
 * import * as EmailAddress from "@thomasfosterau/effect-ext/EmailAddress"
 *
 * console.log(EmailAddress.localPart(EmailAddress.EmailAddress.make("Ada+lists@example.com"))) // "Ada+lists"
 * ```
 *
 * @since 0.18.0
 * @category getters
 */
export const localPart = (self: EmailAddress): string => self.slice(0, self.lastIndexOf("@"));

/**
 * The part after the `@`, as Effect's `DomainName`.
 *
 * @example
 * ```ts
 * import * as EmailAddress from "@thomasfosterau/effect-ext/EmailAddress"
 *
 * console.log(EmailAddress.domain(EmailAddress.EmailAddress.make("ada@example.com"))) // "example.com"
 * ```
 *
 * @since 0.18.0
 * @category getters
 */
export const domain = (self: EmailAddress): Host.DomainName =>
  Host.domainNameFromStringUnsafe(self.slice(self.lastIndexOf("@") + 1));

/**
 * The address with its local part in lower case: a key for finding an
 * account, since almost every server ignores the case. Send mail to the
 * address as it was given.
 *
 * @example
 * ```ts
 * import * as EmailAddress from "@thomasfosterau/effect-ext/EmailAddress"
 *
 * const given = EmailAddress.EmailAddress.make("Ada.Lovelace@example.com")
 * console.log(EmailAddress.foldCase(given)) // "ada.lovelace@example.com"
 * ```
 *
 * @since 0.18.0
 * @category conversions
 */
export const foldCase = (self: EmailAddress): EmailAddress => EmailAddress.make(self.toLowerCase());
