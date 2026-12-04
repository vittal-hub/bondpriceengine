import { describe, expect, it } from 'vitest';
import { DAY_COUNT_IDS, getDayCounter, type AccrualReference } from '../../src/engine/index.js';
import { d, dec, expectEngineError } from '../helpers.js';

const days = (id: string, start: string, end: string) => getDayCounter(id).dayCount(d(start), d(end));
const yf = (id: string, start: string, end: string, ref?: AccrualReference) =>
  getDayCounter(id).yearFraction(d(start), d(end), ref);

describe('ACT/365 Fixed', () => {
  it('divides actual days by 365, even across a leap year', () => {
    expect(yf('ACT_365_FIXED', '2024-01-01', '2025-01-01').equals(dec(366).div(365))).toBe(true);
    expect(yf('ACT_365_FIXED', '2025-01-01', '2026-01-01').equals(1)).toBe(true);
  });
  it('counts 29 February', () => {
    expect(days('ACT_365_FIXED', '2024-02-28', '2024-03-01')).toBe(2);
    expect(days('ACT_365_FIXED', '2023-02-28', '2023-03-01')).toBe(1);
  });
});

describe('ACT/360', () => {
  it('divides actual days by 360, so a full year exceeds 1', () => {
    expect(yf('ACT_360', '2025-01-01', '2025-07-01').equals(dec(181).div(360))).toBe(true);
    expect(yf('ACT_360', '2025-01-01', '2026-01-01').equals(dec(365).div(360))).toBe(true);
  });
});

describe('30/360 Bond Basis (ISDA 4.16(f))', () => {
  it.each([
    ['2025-01-15', '2025-03-31', 76], // D2 stays 31 because D1 is not 30
    ['2025-01-30', '2025-03-31', 60], // D1 = 30 → D2 31 becomes 30
    ['2025-01-31', '2025-03-31', 60], // D1 31 → 30, then D2 31 → 30
    ['2025-02-28', '2025-03-31', 33], // no end-of-February rule in Bond Basis
    ['2024-02-29', '2024-08-31', 182], // the well-known February anomaly
    ['2025-01-01', '2026-01-01', 360],
  ])('%s → %s = %i days', (start, end, expected) => {
    expect(days('THIRTY_360_BOND_BASIS', start, end)).toBe(expected);
    expect(yf('THIRTY_360_BOND_BASIS', start, end).equals(dec(expected).div(360))).toBe(true);
  });
});

describe('30E/360 Eurobond (ISDA 4.16(g))', () => {
  it.each([
    ['2025-01-15', '2025-03-31', 75], // D2 31 → 30 unconditionally
    ['2025-01-30', '2025-03-31', 60],
    ['2025-02-28', '2025-03-31', 32],
    ['2024-02-29', '2024-08-31', 181],
  ])('%s → %s = %i days', (start, end, expected) => {
    expect(days('THIRTY_E_360', start, end)).toBe(expected);
  });
});

describe('ACT/ACT ICMA', () => {
  const regular: AccrualReference = { frequency: 2, notionalPeriods: [{ start: d('2025-01-01'), end: d('2025-07-01') }] };

  it('gives exactly 1/f for a full regular period regardless of its length', () => {
    expect(yf('ACT_ACT_ICMA', '2025-01-01', '2025-07-01', regular).equals('0.5')).toBe(true); // 181 days
    const longer: AccrualReference = { frequency: 2, notionalPeriods: [{ start: d('2025-07-01'), end: d('2026-01-01') }] };
    expect(yf('ACT_ACT_ICMA', '2025-07-01', '2026-01-01', longer).equals('0.5')).toBe(true); // 184 days
  });

  it('accrues by actual days within the period: 90 / (2 × 181)', () => {
    expect(yf('ACT_ACT_ICMA', '2025-01-01', '2025-04-01', regular).equals(dec(90).div(362))).toBe(true);
  });

  it('measures a short stub against its notional period', () => {
    // Notional 2024-12-15 → 2025-06-15 has 182 days; the stub 2025-02-01 → 2025-06-15 has 134.
    const ref: AccrualReference = { frequency: 2, notionalPeriods: [{ start: d('2024-12-15'), end: d('2025-06-15') }] };
    expect(yf('ACT_ACT_ICMA', '2025-02-01', '2025-06-15', ref).equals(dec(134).div(364))).toBe(true);
  });

  it('splits a long stub across two notional periods', () => {
    // 2024-09-01 → 2024-12-15 is 105 days of a 183-day notional period, then a full 182-day period.
    const ref: AccrualReference = {
      frequency: 2,
      notionalPeriods: [
        { start: d('2024-06-15'), end: d('2024-12-15') },
        { start: d('2024-12-15'), end: d('2025-06-15') },
      ],
    };
    expect(yf('ACT_ACT_ICMA', '2024-09-01', '2025-06-15', ref).equals(dec(105).div(366).plus('0.5'))).toBe(true);
  });

  it('refuses to guess when the reference periods are missing or incomplete', () => {
    expectEngineError(() => yf('ACT_ACT_ICMA', '2025-01-01', '2025-04-01'), 'MISSING_REFERENCE_PERIOD');
    const gap: AccrualReference = { frequency: 2, notionalPeriods: [{ start: d('2025-02-01'), end: d('2025-07-01') }] };
    expectEngineError(() => yf('ACT_ACT_ICMA', '2025-01-01', '2025-04-01', gap), 'MISSING_REFERENCE_PERIOD');
  });
});

describe('all conventions', () => {
  it.each(DAY_COUNT_IDS)('%s: zero-length interval is 0 and reversed interval is rejected', (id) => {
    const ref: AccrualReference = { frequency: 2, notionalPeriods: [{ start: d('2025-01-01'), end: d('2025-07-01') }] };
    expect(yf(id, '2025-03-01', '2025-03-01', ref).isZero()).toBe(true);
    expectEngineError(() => yf(id, '2025-03-02', '2025-03-01', ref), 'INVALID_INTERVAL');
  });

  it('rejects unknown conventions, including prototype keys', () => {
    for (const id of ['ACT/365', '30/360', 'toString', '__proto__', '']) {
      expectEngineError(() => getDayCounter(id), 'UNKNOWN_DAY_COUNT');
    }
  });
});
