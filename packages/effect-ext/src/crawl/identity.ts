/**
 * Who a crawler is: the product token robots.txt groups bind, and the
 * `User-Agent` (and optional `From`) every request carries so a site
 * operator can see who is calling and how to reach them.
 *
 * @since 0.7.0
 */
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as EmailAddress from "../EmailAddress.ts";

/**
 * A crawler's identity. Build one with {@link make}, which checks it.
 *
 * @since 0.7.0
 * @category models
 */
export interface Identity {
  /** The product token matched against robots.txt `User-agent:` lines (`ExampleBot`). */
  readonly token: string;
  /** The full `User-Agent` header (`ExampleBot/1.0 (+https://example.com/bot)`). */
  readonly userAgent: string;
  /** An operator mailbox sent as the `From` header (RFC 9110 §10.1.2), if any. */
  readonly from: Option.Option<EmailAddress.EmailAddress>;
}

/**
 * Why an identity was refused.
 *
 * @since 0.7.0
 * @category models
 */
export type InvalidIdentityReason = "token" | "user-agent-prefix" | "no-contact" | "from";

/**
 * An identity {@link make} refused: a token that is not a product token, a
 * `User-Agent` that does not start with it, or no way to contact the
 * operator (neither a URL or mailbox in the `User-Agent` nor a `From`).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Identity } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const error = Effect.runSync(Effect.flip(Identity.make({ token: "ExampleBot", userAgent: "ExampleBot/1.0" })))
 * console.log(error.reason) // "no-contact"
 * ```
 *
 * @since 0.7.0
 * @category errors
 */
export class InvalidIdentity extends Schema.TaggedError<
  InvalidIdentity,
  { readonly brand: unique symbol }
>()("InvalidIdentity", {
  reason: Schema.Literals(["token", "user-agent-prefix", "no-contact", "from"]),
  message: Schema.String,
}) {}

/** RFC 9309 §2.2.1: a product token is letters, `_` and `-`. */
const TOKEN_PATTERN = /^[A-Za-z_-]+$/;
/** A contact URL (`+https://…` by convention, any http(s) URL accepted) or a mailbox. */
const CONTACT_PATTERN = /https?:\/\/\S+|[^\s()@]+@[^\s()@]+\.[^\s()@]+/;

const refuse = (reason: InvalidIdentityReason, message: string) =>
  Result.fail(new InvalidIdentity({ reason, message }));

/**
 * The check behind {@link make}, as a `Result`.
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import { Identity } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const ok = Identity.validate({ token: "ExampleBot", userAgent: "ExampleBot/1.0 (+https://example.com/bot)" })
 * console.log(Result.isSuccess(ok)) // true
 * ```
 *
 * @since 0.7.0
 * @category constructors
 */
export const validate = (options: {
  readonly token: string;
  readonly userAgent: string;
  readonly from?: string;
}): Result.Result<Identity, InvalidIdentity> => {
  const { token, userAgent } = options;
  const given = Option.fromNullishOr(options.from);
  const from = Option.flatMap(given, EmailAddress.parse);
  if (!TOKEN_PATTERN.test(token)) {
    return refuse("token", `'${token}' is not a robots.txt product token ([A-Za-z_-]+)`);
  }
  if (!userAgent.toLowerCase().startsWith(token.toLowerCase())) {
    return refuse("user-agent-prefix", `User-Agent '${userAgent}' does not start with '${token}'`);
  }
  if (Option.isSome(given) && Option.isNone(from)) {
    return refuse("from", `From '${given.value}' is not a mailbox`);
  }
  if (Option.isNone(from) && !CONTACT_PATTERN.test(userAgent)) {
    return refuse(
      "no-contact",
      `User-Agent '${userAgent}' names no contact URL or mailbox, and no From was given`,
    );
  }
  return Result.succeed({ token, userAgent, from });
};

/**
 * Builds a checked {@link Identity}. A crawler must be identifiable: the
 * `User-Agent` starts with the product token and carries a contact URL or
 * mailbox, or a `From` mailbox is given.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Identity } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const identity = Effect.runSync(
 *   Identity.make({ token: "ExampleBot", userAgent: "ExampleBot/1.0 (+https://example.com/bot)" }),
 * )
 * console.log(identity.token) // "ExampleBot"
 * ```
 *
 * @since 0.7.0
 * @category constructors
 */
export const make = (options: {
  readonly token: string;
  readonly userAgent: string;
  readonly from?: string;
}): Effect.Effect<Identity, InvalidIdentity> => Effect.fromResult(validate(options));

/**
 * Reads and checks an {@link Identity} from configuration: `TOKEN`,
 * `USER_AGENT` and the optional `FROM`, under the caller's prefix
 * (`CRAWLER_TOKEN`, … by default). Fails with a `ConfigError` when a key is
 * missing and with {@link InvalidIdentity} when {@link make} refuses it.
 *
 * @example
 * ```ts
 * import * as ConfigProvider from "effect/ConfigProvider"
 * import * as Effect from "effect/Effect"
 * import { Identity } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const provider = ConfigProvider.fromUnknown({
 *   CRAWLER_TOKEN: "ExampleBot",
 *   CRAWLER_USER_AGENT: "ExampleBot/1.0",
 *   CRAWLER_FROM: "bots@example.com",
 * })
 * const identity = Effect.runSync(
 *   Identity.fromConfig().pipe(Effect.provideService(ConfigProvider.ConfigProvider, provider)),
 * )
 * console.log(identity.userAgent) // "ExampleBot/1.0"
 * ```
 *
 * @since 0.7.0
 * @category configuration
 */
export const fromConfig = (
  prefix = "CRAWLER_",
): Effect.Effect<Identity, Config.ConfigError | InvalidIdentity> =>
  Effect.flatMap(
    Config.all({
      token: Config.String(`${prefix}TOKEN`),
      userAgent: Config.String(`${prefix}USER_AGENT`),
      from: Config.option(Config.String(`${prefix}FROM`)),
    }),
    ({ token, userAgent, from }) =>
      make(
        Option.match(from, {
          onNone: () => ({ token, userAgent }),
          onSome: (value) => ({ token, userAgent, from: value }),
        }),
      ),
  );
