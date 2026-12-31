/**
 * RFC 9651 §4.2, transcribed: each `parse*` function is the algorithm of the
 * same name, run over a cursor. Failures throw `Invalid`, turned into a
 * `Result` once, by `run`.
 */
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Base64 from "effect/encoding/Base64";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import {
  Decimal,
  DisplayString,
  Token,
  type BareItem,
  type InnerList,
  type Item,
  type Member,
  type Parameters,
} from "./model.ts";

/** A parse failure: where it happened and why. */
export class Invalid {
  readonly offset: number;
  readonly message: string;
  constructor(offset: number, message: string) {
    this.offset = offset;
    this.message = message;
  }
}

/** Runs `evaluate`, with a thrown `Invalid` as the failure; anything else is a bug, and stays thrown. */
export const catchInvalid = <A>(evaluate: () => A): Result.Result<A, Invalid> =>
  Result.try({
    try: evaluate,
    catch: (error) => {
      if (error instanceof Invalid) return error;
      throw error;
    },
  });

const isDigit = (character: string): boolean => character >= "0" && character <= "9";
const isAlpha = (character: string): boolean =>
  (character >= "a" && character <= "z") || (character >= "A" && character <= "Z");
const isLcAlpha = (character: string): boolean => character >= "a" && character <= "z";
const isTchar = (character: string): boolean =>
  isAlpha(character) || isDigit(character) || "!#$%&'*+-.^_`|~".includes(character);
const isBase64 = (character: string): boolean =>
  isAlpha(character) ||
  isDigit(character) ||
  character === "+" ||
  character === "/" ||
  character === "=";

class Cursor {
  index = 0;
  readonly input: string;
  constructor(input: string) {
    this.input = input;
  }

  get done(): boolean {
    return this.index >= this.input.length;
  }

  peek(): string {
    return this.input.charAt(this.index);
  }

  next(): string {
    const character = this.input.charAt(this.index);
    this.index += 1;
    return character;
  }

  fail(message: string): never {
    throw new Invalid(this.index, message);
  }

  skipSp(): void {
    while (this.peek() === " ") this.index += 1;
  }

  skipOws(): void {
    while (this.peek() === " " || this.peek() === "\t") this.index += 1;
  }
}

const parseKey = (cursor: Cursor): string => {
  const first = cursor.peek();
  if (!isLcAlpha(first) && first !== "*")
    cursor.fail("a key must start with a lowercase letter or *");
  let key = "";
  while (!cursor.done) {
    const peekText = cursor.peek();
    if (!isLcAlpha(peekText) && !isDigit(peekText) && !"_-.*".includes(peekText)) break;
    key += cursor.next();
  }
  return key;
};

const parseParameters = (cursor: Cursor): Parameters => {
  const params = new Map<string, BareItem>();
  while (cursor.peek() === ";") {
    cursor.index += 1;
    cursor.skipSp();
    const key = parseKey(cursor);
    let value: BareItem = true;
    if (cursor.peek() === "=") {
      cursor.index += 1;
      value = parseBareItem(cursor);
    }
    params.set(key, value);
  }
  return params;
};

const takeDigits = (cursor: Cursor): string => {
  const start = cursor.index;
  while (isDigit(cursor.peek())) cursor.index += 1;
  return cursor.input.slice(start, cursor.index);
};

const parseNumber = (cursor: Cursor): number | Decimal => {
  const sign = cursor.peek() === "-" ? -1 : 1;
  if (sign === -1) cursor.index += 1;
  const whole = takeDigits(cursor);
  if (whole === "") cursor.fail("a number needs a digit");
  // `+ 0` turns -0 into 0: RFC 9651 has no negative zero.
  if (cursor.peek() !== ".") {
    if (whole.length > 15) cursor.fail("an integer has at most 15 digits");
    return sign * Number(whole) + 0;
  }
  if (whole.length > 12) cursor.fail("a decimal has at most 12 integer digits");
  cursor.index += 1;
  const fraction = takeDigits(cursor);
  if (fraction === "") cursor.fail("a decimal needs a fractional digit");
  if (fraction.length > 3) cursor.fail("a decimal has at most 3 fractional digits");
  return new Decimal({ value: sign * Number(`${whole}.${fraction}`) + 0 });
};

const parseString = (cursor: Cursor): string => {
  cursor.index += 1;
  let value = "";
  while (!cursor.done) {
    const nextText = cursor.next();
    if (nextText === "\\") {
      if (cursor.done) cursor.fail("a string ends in an escape");
      const escaped = cursor.next();
      if (escaped !== '"' && escaped !== "\\") cursor.fail('only " and \\ may be escaped');
      value += escaped;
    } else if (nextText === '"') {
      return value;
    } else if (nextText < " " || nextText > "~") {
      cursor.fail("a string holds only printable ASCII");
    } else {
      value += nextText;
    }
  }
  return cursor.fail("a string is not closed");
};

const parseToken = (cursor: Cursor): Token => {
  let value = "";
  while (!cursor.done) {
    const peekText = cursor.peek();
    if (!isTchar(peekText) && peekText !== ":" && peekText !== "/") break;
    value += cursor.next();
  }
  return new Token({ value });
};

const parseBinary = (cursor: Cursor): Uint8Array => {
  cursor.index += 1;
  const start = cursor.index;
  while (!cursor.done && cursor.peek() !== ":") {
    if (!isBase64(cursor.peek())) cursor.fail("binary content is base64");
    cursor.index += 1;
  }
  if (cursor.done) cursor.fail("binary content is not closed");
  const text = cursor.input.slice(start, cursor.index);
  cursor.index += 1;
  return Result.getOrElse(Base64.decode(text), () =>
    cursor.fail("binary content is not valid base64"),
  );
};

const parseBoolean = (cursor: Cursor): boolean => {
  cursor.index += 1;
  const nextText = cursor.next();
  if (nextText === "1") return true;
  if (nextText === "0") return false;
  return cursor.fail("a boolean is ?0 or ?1");
};

const parseDate = (cursor: Cursor): DateTime.Utc => {
  cursor.index += 1;
  const value = parseNumber(cursor);
  if (!Predicate.isNumber(value)) cursor.fail("a date is an integer");
  return Option.getOrElse(DateTime.make(value * 1000), () =>
    cursor.fail("a date is outside the range a DateTime holds"),
  );
};

const hex = (character: string): boolean =>
  isDigit(character) || (character >= "a" && character <= "f");

const parseDisplayString = (cursor: Cursor): DisplayString => {
  cursor.index += 1;
  if (cursor.next() !== '"') cursor.fail('a display string starts with %"');
  const bytes: Array<number> = [];
  while (!cursor.done) {
    const nextText = cursor.next();
    if (nextText < " " || nextText > "~")
      cursor.fail("a display string holds only printable ASCII");
    if (nextText === "%") {
      const pair = cursor.input.slice(cursor.index, cursor.index + 2);
      if (pair.length < 2 || !hex(pair.charAt(0)) || !hex(pair.charAt(1))) {
        cursor.fail("a display string escape is two lowercase hex digits");
      }
      cursor.index += 2;
      bytes.push(Number.parseInt(pair, 16));
    } else if (nextText === '"') {
      const decoded = Result.try(() =>
        new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes)),
      );
      return Result.match(decoded, {
        onFailure: () => cursor.fail("a display string is not UTF-8"),
        onSuccess: (value) => new DisplayString({ value }),
      });
    } else {
      bytes.push(nextText.charCodeAt(0));
    }
  }
  return cursor.fail("a display string is not closed");
};

function parseBareItem(cursor: Cursor): BareItem {
  const peekText = cursor.peek();
  if (peekText === "-" || isDigit(peekText)) return parseNumber(cursor);
  if (peekText === '"') return parseString(cursor);
  if (peekText === "*" || isAlpha(peekText)) return parseToken(cursor);
  if (peekText === ":") return parseBinary(cursor);
  if (peekText === "?") return parseBoolean(cursor);
  if (peekText === "@") return parseDate(cursor);
  if (peekText === "%") return parseDisplayString(cursor);
  return cursor.fail("not an item");
}

const parseItem = (cursor: Cursor): Item => {
  const value = parseBareItem(cursor);
  return { _tag: "Item", value, params: parseParameters(cursor) };
};

const parseInnerList = (cursor: Cursor): InnerList => {
  cursor.index += 1;
  const items: Array<Item> = [];
  while (!cursor.done) {
    cursor.skipSp();
    if (cursor.peek() === ")") {
      cursor.index += 1;
      return { _tag: "InnerList", items, params: parseParameters(cursor) };
    }
    items.push(parseItem(cursor));
    const peekText = cursor.peek();
    if (peekText !== " " && peekText !== ")")
      cursor.fail("inner list members are separated by spaces");
  }
  return cursor.fail("an inner list is not closed");
};

const parseMember = (cursor: Cursor): Member =>
  cursor.peek() === "(" ? parseInnerList(cursor) : parseItem(cursor);

/** After a member: the end, or a comma with another member after it. */
const nextMember = (cursor: Cursor): boolean => {
  cursor.skipOws();
  if (cursor.done) return false;
  if (cursor.next() !== ",") cursor.fail("members are separated by commas");
  cursor.skipOws();
  if (cursor.done) cursor.fail("a trailing comma");
  return true;
};

const parseListMembers = (cursor: Cursor): Array<Member> => {
  const members: Array<Member> = [];
  while (!cursor.done) {
    members.push(parseMember(cursor));
    if (!nextMember(cursor)) break;
  }
  return members;
};

const parseDictionaryMembers = (cursor: Cursor): Map<string, Member> => {
  const members = new Map<string, Member>();
  while (!cursor.done) {
    const key = parseKey(cursor);
    let member: Member;
    if (cursor.peek() === "=") {
      cursor.index += 1;
      member = parseMember(cursor);
    } else {
      member = { _tag: "Item", value: true, params: parseParameters(cursor) };
    }
    members.set(key, member);
    if (!nextMember(cursor)) break;
  }
  return members;
};

/** Runs one top-level algorithm (§4.2): leading and trailing spaces, then the whole input. */
export const run = <A>(input: string, parse: (cursor: Cursor) => A): Result.Result<A, Invalid> => {
  const cursor = new Cursor(input);
  return catchInvalid(() => {
    cursor.skipSp();
    const value = parse(cursor);
    cursor.skipSp();
    if (!cursor.done) cursor.fail("unexpected input after the field");
    return value;
  });
};

export { parseDictionaryMembers, parseItem, parseListMembers };
