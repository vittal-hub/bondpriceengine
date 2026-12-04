/**
 * A calendar date with no time and no timezone.
 *
 * JavaScript's Date is an instant in time, not a calendar date: `new Date('2025-03-01')`
 * is midnight UTC, which local getters in America show as 28 February. Bond conventions
 * only ever talk about calendar dates, so we store a date as (year, month, day) plus its
 * day number since 1970-01-01. Day differences then become exact integer subtraction.
 */
import { EngineError } from './errors.js';

/** Supported range. Keeps every date loop bounded and rejects absurd input early. */
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2399;

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2 && isLeapYear(year)) return 29;
  const days = DAYS_IN_MONTH[month - 1];
  if (days === undefined) throw new EngineError('INVALID_DATE', `Month out of range: ${month}`);
  return days;
}

// Civil-calendar conversions from Howard Hinnant, "chrono-Compatible Low-Level Date
// Algorithms" (public domain): https://howardhinnant.github.io/date_algorithms.html
function epochDayFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const marchBasedMonth = (month + 9) % 12; // March = 0 ... February = 11
  const dayOfYear = Math.floor((153 * marchBasedMonth + 2) / 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

function civilFromEpochDay(epochDay: number): [number, number, number] {
  const z = epochDay + 719468;
  const era = Math.floor(z / 146097);
  const dayOfEra = z - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365,
  );
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const marchBasedMonth = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * marchBasedMonth + 2) / 5) + 1;
  const month = marchBasedMonth < 10 ? marchBasedMonth + 3 : marchBasedMonth - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
  return [year, month, day];
}

const MIN_EPOCH_DAY = epochDayFromCivil(MIN_YEAR, 1, 1);
const MAX_EPOCH_DAY = epochDayFromCivil(MAX_YEAR, 12, 31);
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export class LocalDate {
  private constructor(
    readonly year: number,
    readonly month: number,
    readonly day: number,
    /** Days since 1970-01-01. */
    readonly epochDay: number,
  ) {
    Object.freeze(this);
  }

  static of(year: number, month: number, day: number): LocalDate {
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
      throw new EngineError('INVALID_DATE', `Date parts must be integers: ${year}-${month}-${day}`);
    }
    if (year < MIN_YEAR || year > MAX_YEAR) {
      throw new EngineError('INVALID_DATE', `Year ${year} outside supported range ${MIN_YEAR}-${MAX_YEAR}`);
    }
    if (month < 1 || month > 12) {
      throw new EngineError('INVALID_DATE', `Month out of range: ${month}`);
    }
    if (day < 1 || day > daysInMonth(year, month)) {
      throw new EngineError('INVALID_DATE', `Day ${day} does not exist in ${year}-${String(month).padStart(2, '0')}`);
    }
    return new LocalDate(year, month, day, epochDayFromCivil(year, month, day));
  }

  /** Strict ISO-8601 calendar date: exactly YYYY-MM-DD. */
  static parse(text: string): LocalDate {
    const match = ISO_DATE.exec(text);
    if (!match) {
      throw new EngineError('INVALID_DATE', `Expected a date in YYYY-MM-DD format, got '${text}'`);
    }
    return LocalDate.of(Number(match[1]), Number(match[2]), Number(match[3]));
  }

  static fromEpochDay(epochDay: number): LocalDate {
    if (!Number.isInteger(epochDay) || epochDay < MIN_EPOCH_DAY || epochDay > MAX_EPOCH_DAY) {
      throw new EngineError('INVALID_DATE', `Epoch day ${epochDay} outside supported range`);
    }
    const [year, month, day] = civilFromEpochDay(epochDay);
    return new LocalDate(year, month, day, epochDay);
  }

  plusDays(days: number): LocalDate {
    return LocalDate.fromEpochDay(this.epochDay + days);
  }

  /** Adds calendar months, clamping the day to the target month's length (31 Jan + 1M = 28/29 Feb). */
  plusMonths(months: number): LocalDate {
    const totalMonths = this.year * 12 + (this.month - 1) + months;
    const year = Math.floor(totalMonths / 12);
    const month = totalMonths - year * 12 + 1;
    return LocalDate.of(year, month, Math.min(this.day, daysInMonth(year, month)));
  }

  /** Signed number of days from this date to `other`. */
  daysUntil(other: LocalDate): number {
    return other.epochDay - this.epochDay;
  }

  compareTo(other: LocalDate): number {
    return this.epochDay - other.epochDay;
  }

  equals(other: LocalDate): boolean {
    return this.epochDay === other.epochDay;
  }

  isBefore(other: LocalDate): boolean {
    return this.epochDay < other.epochDay;
  }

  isAfter(other: LocalDate): boolean {
    return this.epochDay > other.epochDay;
  }

  /** ISO weekday: 1 = Monday ... 7 = Sunday. 1970-01-01 was a Thursday. */
  isoDayOfWeek(): number {
    return ((((this.epochDay % 7) + 7) % 7) + 3) % 7 + 1;
  }

  isLastDayOfMonth(): boolean {
    return this.day === daysInMonth(this.year, this.month);
  }

  lastDayOfMonth(): LocalDate {
    return LocalDate.of(this.year, this.month, daysInMonth(this.year, this.month));
  }

  toString(): string {
    return `${this.year}-${String(this.month).padStart(2, '0')}-${String(this.day).padStart(2, '0')}`;
  }

  toJSON(): string {
    return this.toString();
  }
}

export function maxDate(a: LocalDate, b: LocalDate): LocalDate {
  return a.isAfter(b) ? a : b;
}

export function minDate(a: LocalDate, b: LocalDate): LocalDate {
  return a.isBefore(b) ? a : b;
}
