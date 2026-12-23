import * as Data from "effect/Data";
import type * as DateTime from "effect/DateTime";

/** A Token (RFC 9651 §3.3.4): an unquoted identifier such as `text/html` or `*`. */
export class Token extends Data.TaggedClass("Token")<{ readonly value: string }> {}

/** A Decimal (§3.3.2), kept apart from an Integer so `1.0` stays a decimal. */
export class Decimal extends Data.TaggedClass("Decimal")<{ readonly value: number }> {}

/** A Display String (§3.3.8): Unicode text, sent percent-encoded. */
export class DisplayString extends Data.TaggedClass("DisplayString")<{ readonly value: string }> {}

/**
 * A Bare Item (§3.3): an Integer (`number`), a Decimal, a String (`string`),
 * a Token, Binary Content (`Uint8Array`), a Boolean, a Date (`DateTime.Utc`,
 * whole seconds) or a Display String.
 */
export type BareItem =
  | number
  | Decimal
  | string
  | Token
  | Uint8Array
  | boolean
  | DateTime.Utc
  | DisplayString;

/** Parameters (§3.1.2), in order; a repeated key keeps its first position and last value. */
export type Parameters = ReadonlyMap<string, BareItem>;

/** An Item (§3.3): a Bare Item with Parameters. */
export interface Item {
  readonly _tag: "Item";
  readonly value: BareItem;
  readonly params: Parameters;
}

/** An Inner List (§3.1.1): Items in parentheses, with Parameters of its own. */
export interface InnerList {
  readonly _tag: "InnerList";
  readonly items: ReadonlyArray<Item>;
  readonly params: Parameters;
}

/** A member of a List or a Dictionary. */
export type Member = Item | InnerList;
