/**
 * RFC 9651 §4.1, transcribed. A value that cannot be serialised throws
 * `Invalid` (offset -1), turned into a `Result` once, by `serialize`.
 */
import * as DateTime from "effect/DateTime";
import * as Base64 from "effect/encoding/Base64";
import * as Predicate from "effect/Predicate";
import type * as Result from "effect/Result";
import { catchInvalid, Invalid } from "./parse.ts";
import {
  Decimal,
  DisplayString,
  Token,
  type BareItem,
  type Member,
  type Parameters,
} from "./model.ts";

const fail = (message: string): never => {
  throw new Invalid(-1, message);
};

const MAX_INTEGER = 999_999_999_999_999;
const KEY = /^[a-z*][a-z0-9_\-.*]*$/;
const TOKEN = /^[A-Za-z*][!#$%&'*+\-.^_`|~0-9A-Za-z:/]*$/;
const PRINTABLE = /^[\x20-\x7e]*$/;

const serializeInteger = (value: number): string => {
  if (!Number.isInteger(value) || Math.abs(value) > MAX_INTEGER) {
    fail(`${value} is not an integer in range`);
  }
  return String(value);
};

/** The shortest decimal string for `value`, without an exponent. */
const plainDigits = (value: number): string => {
  const text = String(Math.abs(value));
  const exponent = /^(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (exponent === null) return text;
  const digits = exponent[1] + (exponent[2] ?? "");
  const shift = Number(exponent[3]);
  return shift < 0 ? `0.${"0".repeat(-shift - 1)}${digits}` : digits.padEnd(shift + 1, "0");
};

/** Rounds the decimal digits of `value` to three fractional digits, ties to even. */
const serializeDecimal = (value: number): string => {
  if (!Number.isFinite(value)) fail(`${value} is not a decimal`);
  const [whole = "0", fraction = ""] = plainDigits(value).split(".");
  const kept = fraction.slice(0, 3).padEnd(3, "0");
  const rest = fraction.slice(3);
  let scaled = BigInt(whole + kept);
  const first = rest.charAt(0);
  const roundUp =
    first > "5" || (first === "5" && (/[1-9]/.test(rest.slice(1)) || scaled % 2n === 1n));
  if (roundUp) scaled += 1n;
  const digits = scaled.toString().padStart(4, "0");
  const integer = digits.slice(0, -3);
  if (integer.length > 12) fail(`${value} has more than 12 integer digits`);
  const fractional = digits.slice(-3).replace(/0+$/, "") || "0";
  const negative = value < 0 && scaled !== 0n;
  return `${negative ? "-" : ""}${integer}.${fractional}`;
};

const serializeString = (value: string): string => {
  if (!PRINTABLE.test(value)) fail("a string holds only printable ASCII");
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
};

const serializeDisplayString = (value: string): string => {
  if (!value.isWellFormed()) fail("a display string cannot hold a lone surrogate");
  const bytes = new TextEncoder().encode(value);
  let out = '%"';
  for (const byte of bytes) {
    out +=
      byte === 0x25 || byte === 0x22 || byte < 0x20 || byte > 0x7e
        ? `%${byte.toString(16).padStart(2, "0")}`
        : String.fromCharCode(byte);
  }
  return `${out}"`;
};

const serializeBareItem = (value: BareItem): string => {
  if (Predicate.isNumber(value)) return serializeInteger(value);
  if (Predicate.isString(value)) return serializeString(value);
  if (Predicate.isBoolean(value)) return value ? "?1" : "?0";
  if (value instanceof Uint8Array) return `:${Base64.encode(value)}:`;
  if (value instanceof Decimal) return serializeDecimal(value.value);
  if (value instanceof Token) {
    if (!TOKEN.test(value.value)) fail(`"${value.value}" is not a token`);
    return value.value;
  }
  if (value instanceof DisplayString) return serializeDisplayString(value.value);
  if (DateTime.isDateTime(value)) {
    const millis = DateTime.toEpochMillis(value);
    if (millis % 1000 !== 0) fail("a date is whole seconds");
    return `@${serializeInteger(millis / 1000)}`;
  }
  return fail("not a bare item");
};

const serializeKey = (key: string): string => {
  if (!KEY.test(key)) fail(`"${key}" is not a key`);
  return key;
};

const serializeParameters = (params: Parameters): string => {
  let out = "";
  for (const [key, value] of params) {
    out += `;${serializeKey(key)}`;
    if (value !== true) out += `=${serializeBareItem(value)}`;
  }
  return out;
};

const serializeMember = (member: Member): string =>
  Predicate.isTagged(member, "InnerList")
    ? `(${member.items.map(serializeMember).join(" ")})${serializeParameters(member.params)}`
    : serializeBareItem(member.value) + serializeParameters(member.params);

export const item = serializeMember;

export const list = (members: ReadonlyArray<Member>): string =>
  members.map(serializeMember).join(", ");

export const dictionary = (members: ReadonlyMap<string, Member>): string =>
  Array.from(members, ([key, member]) =>
    Predicate.isTagged(member, "Item") && member.value === true
      ? serializeKey(key) + serializeParameters(member.params)
      : `${serializeKey(key)}=${serializeMember(member)}`,
  ).join(", ");

/** Runs a serialiser, turning a value that cannot be written into a failure. */
export const serialize = <A>(
  value: A,
  write: (value: A) => string,
): Result.Result<string, Invalid> => catchInvalid(() => write(value));
