import { describe, expect, it } from 'vitest';
import { generateSchedule, NULL_CALENDAR, WEEKENDS_ONLY_CALENDAR, type Schedule } from '../../src/engine/index.js';
import { dec, expectEngineError, fixedBond } from '../helpers.js';

const dates = (s: Schedule, key: 'accrualEnd' | 'paymentDate' = 'accrualEnd') =>
  s.cashFlows.map((cf) => cf[key].toString());

describe('regular schedules', () => {
  it('semi-annual ICMA: equal coupons of face × rate / 2, principal once at maturity', () => {
    const s = generateSchedule(fixedBond({ issueDate: '2025-01-15', maturityDate: '2028-01-15' }), NULL_CALENDAR);
    expect(dates(s)).toEqual(['2025-07-15', '2026-01-15', '2026-07-15', '2027-01-15', '2027-07-15', '2028-01-15']);
    for (const cf of s.cashFlows) {
      expect(cf.coupon.equals(3)).toBe(true); // 100 × 6% / 2
      expect(cf.isStub).toBe(false);
    }
    expect(s.cashFlows.map((cf) => cf.principal.toNumber())).toEqual([0, 0, 0, 0, 0, 100]);
    expect(s.cashFlows.at(-1)!.total.equals(103)).toBe(true);
  });

  it.each([
    [1, '2025-01-15', '2035-01-15', 10],
    [4, '2025-01-15', '2030-01-15', 20],
    [12, '2025-01-15', '2027-01-15', 24],
  ] as const)('frequency %i produces the right number of periods', (frequency, issueDate, maturityDate, count) => {
    expect(generateSchedule(fixedBond({ frequency, issueDate, maturityDate }), NULL_CALENDAR).cashFlows).toHaveLength(count);
  });

  it('anchors dates to maturity instead of stepping, so month ends never drift', () => {
    // Stepping back one month at a time from 31 Mar would give 28 Feb → 28 Jan → ... (drift).
    const s = generateSchedule(
      fixedBond({ frequency: 12, issueDate: '2025-03-31', maturityDate: '2026-03-31' }),
      NULL_CALENDAR,
    );
    expect(dates(s)).toContain('2025-05-31');
    expect(dates(s)).toContain('2026-01-31');
    expect(dates(s)).toContain('2026-02-28');
  });

  it('end-of-month rule keeps coupon dates on month ends', () => {
    const base = { issueDate: '2025-06-30', maturityDate: '2027-06-30' };
    expect(dates(generateSchedule(fixedBond({ ...base, endOfMonth: true }), NULL_CALENDAR))).toEqual([
      '2025-12-31',
      '2026-06-30',
      '2026-12-31',
      '2027-06-30',
    ]);
    expect(dates(generateSchedule(fixedBond({ ...base, endOfMonth: false }), NULL_CALENDAR))[0]).toBe('2025-12-30');
  });

  it('ACT/365F coupons vary with the actual days in each period, including 29 February', () => {
    const s = generateSchedule(
      fixedBond({ dayCount: 'ACT_365_FIXED', couponRate: '0.08', issueDate: '2023-12-15', maturityDate: '2025-12-15' }),
      NULL_CALENDAR,
    );
    // 2023-12-15 → 2024-06-15 is 183 days (includes 29 Feb 2024)
    expect(s.cashFlows[0]!.coupon.equals(dec(8).times(183).div(365))).toBe(true);
    // 2024-06-15 → 2024-12-15 is 183 days, 2024-12-15 → 2025-06-15 is 182 days
    expect(s.cashFlows[2]!.coupon.equals(dec(8).times(182).div(365))).toBe(true);
  });
});

describe('stub periods', () => {
  const stubBase = { issueDate: '2025-03-01', maturityDate: '2027-06-15' };

  it('short front stub (default): first coupon on the first grid date after issue', () => {
    const s = generateSchedule(fixedBond(stubBase), NULL_CALENDAR);
    const first = s.cashFlows[0]!;
    expect(first.accrualStart.toString()).toBe('2025-03-01');
    expect(first.accrualEnd.toString()).toBe('2025-06-15');
    expect(first.isStub).toBe(true);
    // ICMA: 106 days of the 182-day notional period 2024-12-15 → 2025-06-15
    expect(first.coupon.equals(dec(6).times(106).div(364))).toBe(true);
    expect(s.cashFlows.slice(1).every((cf) => !cf.isStub && cf.coupon.equals(3))).toBe(true);
  });

  it('long front stub: merges the stub into the next period', () => {
    const s = generateSchedule(fixedBond({ ...stubBase, stub: 'LONG_FRONT' }), NULL_CALENDAR);
    const first = s.cashFlows[0]!;
    expect(first.accrualEnd.toString()).toBe('2025-12-15');
    expect(first.reference.notionalPeriods).toHaveLength(2);
    // 106/364 of the first notional period + one full regular period (0.5 years)
    expect(first.yearFraction.equals(dec(106).div(364).plus('0.5'))).toBe(true);
  });

  it('explicit firstCouponDate matches the long stub and must lie on the grid', () => {
    const explicit = generateSchedule(fixedBond({ ...stubBase, firstCouponDate: '2025-12-15' }), NULL_CALENDAR);
    const long = generateSchedule(fixedBond({ ...stubBase, stub: 'LONG_FRONT' }), NULL_CALENDAR);
    expect(dates(explicit)).toEqual(dates(long));
    expectEngineError(
      () => generateSchedule(fixedBond({ ...stubBase, firstCouponDate: '2025-11-30' }), NULL_CALENDAR),
      'INVALID_TERM_SHEET',
    );
  });

  it('short and long back stubs', () => {
    const base = { issueDate: '2025-01-15', maturityDate: '2027-03-01' };
    const short = generateSchedule(fixedBond({ ...base, stub: 'SHORT_BACK' }), NULL_CALENDAR);
    expect(dates(short)).toEqual(['2025-07-15', '2026-01-15', '2026-07-15', '2027-01-15', '2027-03-01']);
    expect(short.cashFlows.at(-1)!.isStub).toBe(true);

    const long = generateSchedule(fixedBond({ ...base, stub: 'LONG_BACK' }), NULL_CALENDAR);
    expect(dates(long)).toEqual(['2025-07-15', '2026-01-15', '2026-07-15', '2027-03-01']);
    expect(long.cashFlows.at(-1)!.accrualStart.toString()).toBe('2026-07-15');
  });
});

describe('business-day handling', () => {
  // 31 May 2025 is a Saturday.
  const base = {
    issueDate: '2024-05-31',
    maturityDate: '2026-05-31',
    frequency: 1 as const,
    calendarId: 'WEEKENDS_ONLY',
  };

  it('UNADJUSTED accrual: interest runs to the scheduled date, only the payment moves', () => {
    const s = generateSchedule(fixedBond({ ...base, businessDayConvention: 'FOLLOWING' }), WEEKENDS_ONLY_CALENDAR);
    expect(s.cashFlows[0]!.accrualEnd.toString()).toBe('2025-05-31');
    expect(s.cashFlows[0]!.paymentDate.toString()).toBe('2025-06-02');
    expect(s.cashFlows[0]!.coupon.equals(6)).toBe(true);
  });

  it('ADJUSTED accrual: the accrual period itself ends on the business day', () => {
    const s = generateSchedule(
      fixedBond({ ...base, businessDayConvention: 'MODIFIED_FOLLOWING', accrualAdjustment: 'ADJUSTED' }),
      WEEKENDS_ONLY_CALENDAR,
    );
    expect(s.cashFlows[0]!.accrualEnd.toString()).toBe('2025-05-30');
    expect(s.cashFlows[1]!.accrualStart.toString()).toBe('2025-05-30');
  });

  it('maturity can use its own convention (e.g. SEBI: preceding at maturity)', () => {
    // 31 May 2026 is a Sunday.
    const s = generateSchedule(
      fixedBond({ ...base, businessDayConvention: 'FOLLOWING', maturityBusinessDayConvention: 'PRECEDING' }),
      WEEKENDS_ONLY_CALENDAR,
    );
    expect(dates(s, 'paymentDate')).toEqual(['2025-06-02', '2026-05-29']);
  });

  it('ADJUSTED accrual merges a stub that collapses onto maturity (Sunday 1 Jun → Monday 2 Jun)', () => {
    const terms = {
      frequency: 12 as const,
      issueDate: '2025-05-01',
      maturityDate: '2025-06-02',
      stub: 'SHORT_BACK',
      calendarId: 'WEEKENDS_ONLY',
      businessDayConvention: 'FOLLOWING',
    };
    const unadjusted = generateSchedule(fixedBond(terms), WEEKENDS_ONLY_CALENDAR);
    expect(dates(unadjusted)).toEqual(['2025-06-01', '2025-06-02']);
    const adjusted = generateSchedule(fixedBond({ ...terms, accrualAdjustment: 'ADJUSTED' }), WEEKENDS_ONLY_CALENDAR);
    expect(dates(adjusted)).toEqual(['2025-06-02']);
    expect(adjusted.cashFlows[0]!.accrualStart.toString()).toBe('2025-05-01');
  });

  it('ADJUSTED accrual that collapses the whole bond life is rejected, not silently priced', () => {
    // Saturday → Sunday bond; PRECEDING moves maturity to Friday, before the issue date.
    const bond = fixedBond({
      issueDate: '2025-05-31',
      maturityDate: '2025-06-01',
      calendarId: 'WEEKENDS_ONLY',
      businessDayConvention: 'PRECEDING',
      accrualAdjustment: 'ADJUSTED',
    });
    expectEngineError(() => generateSchedule(bond, WEEKENDS_ONLY_CALENDAR), 'SCHEDULE_GENERATION_FAILED');
  });

  it('refuses a calendar that does not match the term sheet', () => {
    expectEngineError(
      () => generateSchedule(fixedBond({ calendarId: 'WEEKENDS_ONLY' }), NULL_CALENDAR),
      'UNKNOWN_CALENDAR',
    );
  });
});

describe('special structures', () => {
  it('zero-coupon bond: one cash flow, redemption only', () => {
    const s = generateSchedule(fixedBond({ kind: 'ZERO_COUPON', couponRate: undefined }), NULL_CALENDAR);
    expect(s.cashFlows).toHaveLength(1);
    expect(s.cashFlows[0]!.coupon.isZero()).toBe(true);
    expect(s.cashFlows[0]!.principal.equals(100)).toBe(true);
    expect(s.grid).toHaveLength(11); // the notional semi-annual grid is still kept for discounting
  });

  it('redeems at the stated redemption percentage', () => {
    const s = generateSchedule(fixedBond({ faceValue: '1000', redemptionPercent: '102.5' }), NULL_CALENDAR);
    expect(s.cashFlows.at(-1)!.principal.equals(1025)).toBe(true);
  });

  it('a one-day bond still has exactly one cash flow', () => {
    const s = generateSchedule(fixedBond({ issueDate: '2025-01-14', maturityDate: '2025-01-15' }), NULL_CALENDAR);
    expect(s.cashFlows).toHaveLength(1);
    expect(s.cashFlows[0]!.coupon.equals(dec(6).times(1).div(2 * 184))).toBe(true);
  });
});
