/**
 * Holiday calendars. A calendar is data (weekend days + a holiday list), not code, so
 * new markets need no code change. Instances are immutable after construction, which
 * makes them safe to share across concurrent pricing calls.
 */
import { EngineError } from '../core/errors.js';
import type { LocalDate } from '../core/local-date.js';

export interface HolidayCalendar {
  readonly id: string;
  isBusinessDay(date: LocalDate): boolean;
}

export class WeekendHolidayCalendar implements HolidayCalendar {
  private readonly holidayEpochDays: ReadonlySet<number>;
  private readonly weekendDays: ReadonlySet<number>;

  /**
   * @param weekendDays ISO weekdays treated as non-business days (6 = Saturday, 7 = Sunday).
   */
  constructor(
    readonly id: string,
    holidays: Iterable<LocalDate> = [],
    weekendDays: Iterable<number> = [6, 7],
  ) {
    this.holidayEpochDays = new Set([...holidays].map((d) => d.epochDay));
    this.weekendDays = new Set(weekendDays);
    for (const day of this.weekendDays) {
      if (!Number.isInteger(day) || day < 1 || day > 7) {
        throw new EngineError('UNKNOWN_CALENDAR', `Invalid ISO weekday ${day} in calendar '${id}'`);
      }
    }
    Object.freeze(this);
  }

  isBusinessDay(date: LocalDate): boolean {
    return !this.weekendDays.has(date.isoDayOfWeek()) && !this.holidayEpochDays.has(date.epochDay);
  }
}

/** Every day is a business day. Use for "no adjustment" term sheets and reference tests. */
export const NULL_CALENDAR: HolidayCalendar = new WeekendHolidayCalendar('NONE', [], []);

/** Saturdays and Sundays only, no public holidays. */
export const WEEKENDS_ONLY_CALENDAR: HolidayCalendar = new WeekendHolidayCalendar('WEEKENDS_ONLY');
