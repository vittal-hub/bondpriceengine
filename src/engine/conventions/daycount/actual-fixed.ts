import { Decimal } from '../../core/decimal.js';
import type { LocalDate } from '../../core/local-date.js';
import { assertOrdered, type DayCounter } from './types.js';

function actualDays(start: LocalDate, end: LocalDate): number {
  assertOrdered(start, end);
  return start.daysUntil(end);
}

/** ACT/365 Fixed (ISDA 2006 §4.16(d)): actual days / 365, even in leap years. */
export const actual365Fixed: DayCounter = Object.freeze({
  id: 'ACT_365_FIXED',
  description: 'Actual days / 365 (denominator fixed, ignores leap years)',
  dayCount: actualDays,
  yearFraction: (start: LocalDate, end: LocalDate) => new Decimal(actualDays(start, end)).div(365),
});

/** ACT/360 (ISDA 2006 §4.16(e)): actual days / 360. A full year is therefore > 1.0. */
export const actual360: DayCounter = Object.freeze({
  id: 'ACT_360',
  description: 'Actual days / 360',
  dayCount: actualDays,
  yearFraction: (start: LocalDate, end: LocalDate) => new Decimal(actualDays(start, end)).div(360),
});
