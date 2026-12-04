/**
 * Holiday calendars by id. Calendars are data (weekend days + holiday list); the two
 * built-ins are always present, everything else is loaded from definitions (e.g.
 * data/sample/calendars.json). The registry is built once and never mutated.
 */
import {
  EngineError,
  LocalDate,
  NULL_CALENDAR,
  WEEKENDS_ONLY_CALENDAR,
  WeekendHolidayCalendar,
  type HolidayCalendar,
} from '../engine/index.js';

export interface CalendarDefinition {
  id: string;
  description: string;
  /** ISO weekdays that are not business days (6 = Saturday, 7 = Sunday). */
  weekendDays: number[];
  holidays: string[];
  source: 'BUILTIN' | 'SAMPLE' | 'USER';
}

export const BUILTIN_CALENDARS: readonly CalendarDefinition[] = [
  { id: 'NONE', description: 'Every day is a business day (no adjustment)', weekendDays: [], holidays: [], source: 'BUILTIN' },
  { id: 'WEEKENDS_ONLY', description: 'Saturdays and Sundays only, no public holidays', weekendDays: [6, 7], holidays: [], source: 'BUILTIN' },
];

export class CalendarRegistry {
  private readonly calendars = new Map<string, HolidayCalendar>();
  private readonly definitions: CalendarDefinition[] = [];

  constructor(definitions: readonly CalendarDefinition[] = []) {
    this.calendars.set(NULL_CALENDAR.id, NULL_CALENDAR);
    this.calendars.set(WEEKENDS_ONLY_CALENDAR.id, WEEKENDS_ONLY_CALENDAR);
    this.definitions.push(...BUILTIN_CALENDARS);
    for (const def of definitions) {
      if (this.calendars.has(def.id)) throw new EngineError('UNKNOWN_CALENDAR', `Duplicate calendar id '${def.id}'`);
      this.calendars.set(def.id, new WeekendHolidayCalendar(def.id, def.holidays.map((h) => LocalDate.parse(h)), def.weekendDays));
      this.definitions.push(def);
    }
    Object.freeze(this);
  }

  get(id: string): HolidayCalendar {
    const calendar = this.calendars.get(id);
    if (!calendar) {
      throw new EngineError('UNKNOWN_CALENDAR', `Unknown holiday calendar '${id}'`, { available: [...this.calendars.keys()] });
    }
    return calendar;
  }

  /** Definitions excluding built-ins, e.g. to pass to worker threads. */
  customDefinitions(): CalendarDefinition[] {
    return this.definitions.filter((d) => d.source !== 'BUILTIN');
  }

  list(): readonly CalendarDefinition[] {
    return this.definitions;
  }
}
