/**
 * Business-day conventions decide where a date that falls on a weekend or holiday moves.
 *
 *   FOLLOWING           next business day
 *   MODIFIED_FOLLOWING  next business day, unless that crosses into the next month,
 *                       in which case the previous business day
 *   PRECEDING           previous business day
 *   MODIFIED_PRECEDING  previous business day, unless that crosses into the previous month
 *   UNADJUSTED          never move
 */
import { EngineError } from '../core/errors.js';
import type { LocalDate } from '../core/local-date.js';
import type { HolidayCalendar } from './calendar.js';

export const BUSINESS_DAY_CONVENTIONS = [
  'UNADJUSTED',
  'FOLLOWING',
  'MODIFIED_FOLLOWING',
  'PRECEDING',
  'MODIFIED_PRECEDING',
] as const;
export type BusinessDayConvention = (typeof BUSINESS_DAY_CONVENTIONS)[number];

export function isBusinessDayConvention(value: string): value is BusinessDayConvention {
  return (BUSINESS_DAY_CONVENTIONS as readonly string[]).includes(value);
}

/** Guards against a calendar with no business days at all (which would loop forever). */
const MAX_SEARCH_DAYS = 366;

function roll(date: LocalDate, step: 1 | -1, calendar: HolidayCalendar): LocalDate {
  let candidate = date;
  for (let i = 0; i <= MAX_SEARCH_DAYS; i++) {
    if (calendar.isBusinessDay(candidate)) return candidate;
    candidate = candidate.plusDays(step);
  }
  throw new EngineError('NO_BUSINESS_DAY', `Calendar '${calendar.id}' has no business day within a year of ${date}`);
}

export function adjustDate(date: LocalDate, convention: BusinessDayConvention, calendar: HolidayCalendar): LocalDate {
  switch (convention) {
    case 'UNADJUSTED':
      return date;
    case 'FOLLOWING':
      return roll(date, 1, calendar);
    case 'PRECEDING':
      return roll(date, -1, calendar);
    case 'MODIFIED_FOLLOWING': {
      const following = roll(date, 1, calendar);
      return following.month === date.month ? following : roll(date, -1, calendar);
    }
    case 'MODIFIED_PRECEDING': {
      const preceding = roll(date, -1, calendar);
      return preceding.month === date.month ? preceding : roll(date, 1, calendar);
    }
  }
}
