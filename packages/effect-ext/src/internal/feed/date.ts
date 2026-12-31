import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as String from "effect/String";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** RFC 822 §5.1's zones, in minutes east of UTC; military letters read as UTC (RFC 2822 §4.3). */
const ZONES: ReadonlyArray<readonly [string, number]> = [
  ["ut", 0],
  ["utc", 0],
  ["gmt", 0],
  ["z", 0],
  ["est", -300],
  ["edt", -240],
  ["cst", -360],
  ["cdt", -300],
  ["mst", -420],
  ["mdt", -360],
  ["pst", -480],
  ["pdt", -420],
];

const RFC_822 =
  /^(?:[a-z]{3,9},?\s+)?(\d{1,2})\s+([a-z]{3,9})\.?\s+(\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?(?:\s*([+-]\d{2}:?\d{2}|[a-z]{1,5}))?$/i;

const W3CDTF =
  /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?)?)?)?\s*(z|[+-]\d{2}(?::?\d{2})?)?$/i;

const offsetOf = (zone: Option.Option<string>): Option.Option<number> => {
  if (Option.isNone(zone)) return Option.some(0);
  const value = String.toLowerCase(zone.value);
  const numeric = /^([+-])(\d{2}):?(\d{2})?$/.exec(value);
  if (numeric !== null) {
    const minutes = Number(numeric[2]) * 60 + Number(numeric[3] ?? "0");
    return Option.some(numeric[1] === "-" ? -minutes : minutes);
  }
  const named = Array.findFirst(ZONES, ([name]) => name === value);
  if (Option.isSome(named)) return Option.some(named.value[1]);
  return /^[a-ik-z]$/.test(value) ? Option.some(0) : Option.none();
};

interface Fields {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hours: number;
  readonly minutes: number;
  readonly seconds: number;
  readonly millis: number;
  readonly offset: number;
}

/** The instant the fields name, if they are a real calendar date and time. */
const instant = (fields: Fields): Option.Option<DateTime.Utc> => {
  const parts = {
    year: fields.year,
    month: fields.month,
    day: fields.day,
    hour: fields.hours,
    minute: fields.minutes,
    second: fields.seconds,
    millisecond: fields.millis,
  };
  return Option.flatMap(DateTime.make(parts), (local) => {
    const back = DateTime.toPartsUtc(local);
    const real =
      back.year === fields.year &&
      back.month === fields.month &&
      back.day === fields.day &&
      back.hour === fields.hours &&
      back.minute === fields.minutes &&
      back.second === fields.seconds;
    return real
      ? Option.some(DateTime.toUtc(DateTime.subtract(local, { minutes: fields.offset })))
      : Option.none();
  });
};

const number = (fallback: number, text?: string): number =>
  text === undefined ? fallback : Number(text);

/** Two-digit years: RFC 2822 §4.3, 00–49 are 2000–2049, 50–99 are 1950–1999. */
const fullYear = (text: string): number => {
  const year = Number(text);
  if (text.length > 2) return year;
  return year < 50 ? 2000 + year : 1900 + year;
};

const rfc822 = (text: string): Option.Option<DateTime.Utc> => {
  const match = RFC_822.exec(text);
  if (match === null) return Option.none();
  const month = Array.findFirstIndex(MONTHS, (name) =>
    String.startsWith(name)(String.toLowerCase(match[2] ?? "")),
  );
  return Option.flatMap(
    Option.zipWith(
      month,
      offsetOf(Option.fromNullishOr(match[7])),
      (size, offset) => [size, offset] as const,
    ),
    ([size, offset]) =>
      instant({
        year: fullYear(match[3] ?? ""),
        month: size + 1,
        day: Number(match[1]),
        hours: number(0, match[4]),
        minutes: number(0, match[5]),
        seconds: number(0, match[6]),
        millis: 0,
        offset,
      }),
  );
};

const w3cdtf = (text: string): Option.Option<DateTime.Utc> => {
  const match = W3CDTF.exec(text);
  if (match === null) return Option.none();
  return Option.flatMap(offsetOf(Option.fromNullishOr(match[8])), (offset) =>
    instant({
      year: Number(match[1]),
      month: number(1, match[2]),
      day: number(1, match[3]),
      hours: number(0, match[4]),
      minutes: number(0, match[5]),
      seconds: number(0, match[6]),
      millis: Math.floor(Number(`0.${match[7] ?? "0"}`) * 1000),
      offset,
    }),
  );
};

/**
 * A feed date: RFC 3339 / W3CDTF (Atom, JSON Feed, Dublin Core), else RFC 822
 * (RSS) with its obsolete zones and two-digit years. A time without a zone is
 * read as UTC.
 */
export const parseFeedDate = (text: string): Option.Option<DateTime.Utc> => {
  const trimmed = String.trim(text);
  return Option.orElse(w3cdtf(trimmed), () => rfc822(trimmed));
};
