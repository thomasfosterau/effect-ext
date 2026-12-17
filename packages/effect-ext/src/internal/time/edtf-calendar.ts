/**
 * Day arithmetic behind `Edtf`, in `bigint` so years far beyond `Number`'s
 * safe range still count days exactly. Day 0 is 1970-01-01 in the proleptic
 * Gregorian calendar; years are astronomical (year 0 is 1 BC).
 */

/** Floor division, for the negative years the civil algorithms see. */
export const floorDiv = (a: bigint, b: bigint): bigint => {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
};

const mod = (a: bigint, b: bigint): bigint => a - floorDiv(a, b) * b;

/** Whether a proleptic Gregorian year is a leap year. */
const isLeapYear = (year: bigint): boolean =>
  mod(year, 4n) === 0n && (mod(year, 100n) !== 0n || mod(year, 400n) === 0n);

const monthLengths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/** The number of days in a month (1 to 12) of a proleptic Gregorian year. */
export const daysInMonth = (year: bigint, month: number): number =>
  month === 2 && isLeapYear(year) ? 29 : (monthLengths[month - 1] ?? 0);

/** Days from 1970-01-01 to a proleptic Gregorian date (Hinnant's `days_from_civil`). */
export const daysFromCivil = (year: bigint, month: number, day: number): bigint => {
  const y = month <= 2 ? year - 1n : year;
  const era = floorDiv(y, 400n);
  const yoe = y - era * 400n;
  const mp = (month + 9) % 12;
  const doy = BigInt(Math.floor((153 * mp + 2) / 5) + day - 1);
  const doe = yoe * 365n + yoe / 4n - yoe / 100n + doy;
  return era * 146097n + doe - 719468n;
};

/** The proleptic Gregorian date of a day count (Hinnant's `civil_from_days`). */
export const civilFromDays = (days: bigint): readonly [bigint, number, number] => {
  const z = days + 719468n;
  const era = floorDiv(z, 146097n);
  const doe = z - era * 146097n;
  const yoe = (doe - doe / 1460n + doe / 36524n - doe / 146096n) / 365n;
  const doy = doe - (365n * yoe + yoe / 4n - yoe / 100n);
  const mp = (5n * doy + 2n) / 153n;
  const day = doy - (153n * mp + 2n) / 5n + 1n;
  const month = mp < 10n ? mp + 3n : mp - 9n;
  return [yoe + era * 400n + (month <= 2n ? 1n : 0n), Number(month), Number(day)];
};

// The Julian day number of 1970-01-01.
const unixJdn = 2440588n;

/** Days from 1970-01-01 to a date in the Julian calendar. */
export const daysFromJulian = (year: bigint, month: number, day: number): bigint => {
  const a = month <= 2 ? 1n : 0n;
  const y = year + 4800n - a;
  const m = BigInt(month) + 12n * a - 3n;
  const jdn = BigInt(day) + floorDiv(153n * m + 2n, 5n) + 365n * y + floorDiv(y, 4n) - 32083n;
  return jdn - unixJdn;
};

/** The Julian calendar date of a day count. */
export const julianFromDays = (days: bigint): readonly [bigint, number, number] => {
  const c = days + unixJdn + 32082n;
  const d = floorDiv(4n * c + 3n, 1461n);
  const e = c - floorDiv(1461n * d, 4n);
  const m = floorDiv(5n * e + 2n, 153n);
  const day = e - floorDiv(153n * m + 2n, 5n) + 1n;
  const month = m + 3n - 12n * floorDiv(m, 10n);
  return [d - 4800n + floorDiv(m, 10n), Number(month), Number(day)];
};
