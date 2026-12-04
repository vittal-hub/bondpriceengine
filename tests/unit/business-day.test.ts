import { describe, expect, it } from 'vitest';
import { adjustDate, BUSINESS_DAY_CONVENTIONS, NULL_CALENDAR, WeekendHolidayCalendar } from '../../src/engine/index.js';
import { d, expectEngineError } from '../helpers.js';

// Weekends plus 25 Dec 2025 (a Thursday).
const calendar = new WeekendHolidayCalendar('TEST', [d('2025-12-25')]);
const adjust = (date: string, convention: (typeof BUSINESS_DAY_CONVENTIONS)[number]) =>
  adjustDate(d(date), convention, calendar).toString();

describe('business-day conventions', () => {
  it('Saturday 31 May 2025: following crosses into June, modified following stays in May', () => {
    expect(adjust('2025-05-31', 'FOLLOWING')).toBe('2025-06-02');
    expect(adjust('2025-05-31', 'MODIFIED_FOLLOWING')).toBe('2025-05-30');
    expect(adjust('2025-05-31', 'PRECEDING')).toBe('2025-05-30');
    expect(adjust('2025-05-31', 'UNADJUSTED')).toBe('2025-05-31');
  });

  it('Saturday 1 Nov 2025: preceding crosses into October, modified preceding stays in November', () => {
    expect(adjust('2025-11-01', 'PRECEDING')).toBe('2025-10-31');
    expect(adjust('2025-11-01', 'MODIFIED_PRECEDING')).toBe('2025-11-03');
  });

  it('skips listed holidays', () => {
    expect(adjust('2025-12-25', 'FOLLOWING')).toBe('2025-12-26');
    expect(adjust('2025-12-25', 'PRECEDING')).toBe('2025-12-24');
  });

  it.each(BUSINESS_DAY_CONVENTIONS)('%s leaves a business day unchanged', (convention) => {
    expect(adjust('2025-06-04', convention)).toBe('2025-06-04');
  });

  it('the NONE calendar never moves a date', () => {
    expect(adjustDate(d('2025-05-31'), 'FOLLOWING', NULL_CALENDAR).toString()).toBe('2025-05-31');
  });

  it('fails loudly on a calendar with no business days', () => {
    const never = new WeekendHolidayCalendar('NEVER', [], [1, 2, 3, 4, 5, 6, 7]);
    expectEngineError(() => adjustDate(d('2025-06-04'), 'FOLLOWING', never), 'NO_BUSINESS_DAY');
  });

  it('rejects invalid weekday numbers', () => {
    expectEngineError(() => new WeekendHolidayCalendar('BAD', [], [0]), 'UNKNOWN_CALENDAR');
  });
});
