import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { daysInMonth, isLeapYear, LocalDate } from '../../src/engine/index.js';
import { d, expectEngineError } from '../helpers.js';

describe('LocalDate', () => {
  it('parses and formats strict ISO dates', () => {
    expect(d('2024-02-29').toString()).toBe('2024-02-29');
    expect(JSON.stringify({ at: d('2025-01-05') })).toBe('{"at":"2025-01-05"}');
  });

  it.each(['2023-02-29', '2024-02-30', '2024-13-01', '2024-00-10', '2024-1-01', '20240101', '2024-01-01T00:00', ''])(
    'rejects invalid date %s',
    (text) => expectEngineError(() => LocalDate.parse(text), 'INVALID_DATE'),
  );

  it('rejects years outside the supported range', () => {
    expectEngineError(() => LocalDate.parse('1899-12-31'), 'INVALID_DATE');
    expectEngineError(() => LocalDate.parse('2400-01-01'), 'INVALID_DATE');
  });

  it('applies Gregorian leap-year rules', () => {
    expect([2024, 2000, 2400 - 4].map(isLeapYear)).toEqual([true, true, true]);
    expect([2023, 1900, 2100].map(isLeapYear)).toEqual([false, false, false]);
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2100, 2)).toBe(28);
  });

  it('computes epoch days', () => {
    expect(d('1970-01-01').epochDay).toBe(0);
    // 10957 days from 1970-01-01 to 2000-01-01, then 31 (Jan) + 29 (Feb 2000) days
    expect(d('2000-03-01').epochDay).toBe(11017);
    expect(d('2024-01-01').daysUntil(d('2025-01-01'))).toBe(366);
    expect(d('2025-01-01').daysUntil(d('2024-01-01'))).toBe(-366);
  });

  it('computes ISO weekdays', () => {
    expect(d('1970-01-01').isoDayOfWeek()).toBe(4); // Thursday
    expect(d('2026-12-04').isoDayOfWeek()).toBe(5); // Friday
    expect(d('2025-05-31').isoDayOfWeek()).toBe(6); // Saturday
    expect(d('2025-06-01').isoDayOfWeek()).toBe(7); // Sunday
  });

  it('adds months by clamping to the target month length', () => {
    expect(d('2024-01-31').plusMonths(1).toString()).toBe('2024-02-29');
    expect(d('2023-01-31').plusMonths(1).toString()).toBe('2023-02-28');
    expect(d('2024-03-31').plusMonths(-1).toString()).toBe('2024-02-29');
    expect(d('2024-12-15').plusMonths(1).toString()).toBe('2025-01-15');
    expect(d('2025-01-15').plusMonths(-13).toString()).toBe('2023-12-15');
  });

  it('detects month ends', () => {
    expect(d('2024-02-29').isLastDayOfMonth()).toBe(true);
    expect(d('2023-02-28').isLastDayOfMonth()).toBe(true);
    expect(d('2024-02-28').isLastDayOfMonth()).toBe(false);
    expect(d('2025-06-10').lastDayOfMonth().toString()).toBe('2025-06-30');
  });

  it('agrees with the JavaScript UTC calendar for every day in range (property)', () => {
    const min = d('1900-01-01').epochDay;
    const max = d('2399-12-31').epochDay;
    fc.assert(
      fc.property(fc.integer({ min, max }), (epochDay) => {
        const date = LocalDate.fromEpochDay(epochDay);
        const reference = new Date(epochDay * 86_400_000).toISOString().slice(0, 10);
        expect(date.toString()).toBe(reference);
        expect(LocalDate.parse(reference).epochDay).toBe(epochDay);
      }),
      { numRuns: 2000 },
    );
  });
});
