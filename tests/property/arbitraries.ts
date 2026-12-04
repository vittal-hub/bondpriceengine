/**
 * Random term-sheet generators for property-based tests. They cover every supported
 * convention combination, including stubs, month ends, calendars and accrual adjustment,
 * so invariants are checked far beyond the hand-picked unit-test examples.
 */
import fc from 'fast-check';
import {
  BUSINESS_DAY_CONVENTIONS,
  createBond,
  DAY_COUNT_IDS,
  generateSchedule,
  LocalDate,
  NULL_CALENDAR,
  STUB_TYPES,
  WEEKENDS_ONLY_CALENDAR,
  type Bond,
  type BondInput,
  type HolidayCalendar,
  type Schedule,
} from '../../src/engine/index.js';

const MIN_ISSUE = LocalDate.parse('2000-01-01').epochDay;
const MAX_ISSUE = LocalDate.parse('2045-12-31').epochDay;

export interface Scenario {
  readonly bond: Bond;
  readonly calendar: HolidayCalendar;
  readonly schedule: Schedule;
  readonly settlement: LocalDate;
}

const bondInputArb: fc.Arbitrary<BondInput> = fc
  .record({
    zero: fc.integer({ min: 0, max: 9 }).map((n) => n === 0), // ~10% zero-coupon bonds
    issueDay: fc.integer({ min: MIN_ISSUE, max: MAX_ISSUE }),
    tenorMonths: fc.integer({ min: 0, max: 360 }),
    extraDays: fc.integer({ min: 1, max: 45 }),
    frequency: fc.constantFrom(1, 2, 4, 12),
    dayCount: fc.constantFrom(...DAY_COUNT_IDS),
    stub: fc.constantFrom(...STUB_TYPES),
    endOfMonth: fc.boolean(),
    bdc: fc.constantFrom(...BUSINESS_DAY_CONVENTIONS),
    maturityBdc: fc.constantFrom(...BUSINESS_DAY_CONVENTIONS),
    weekends: fc.boolean(),
    adjusted: fc.boolean(),
    couponBp: fc.integer({ min: 0, max: 2500 }),
    redemption: fc.constantFrom('100', '100', '100', '95.5', '102.25'),
    face: fc.constantFrom('100', '1000', '1000000', '0.01'),
  })
  .map((r) => {
    const issue = LocalDate.fromEpochDay(r.issueDay);
    const maturity = issue.plusMonths(r.tenorMonths).plusDays(r.extraDays);
    return {
      kind: r.zero ? 'ZERO_COUPON' : 'FIXED_RATE',
      id: 'PROP',
      currency: 'INR',
      faceValue: r.face,
      couponRate: r.zero ? undefined : (r.couponBp / 10_000).toString(),
      issueDate: issue.toString(),
      maturityDate: maturity.toString(),
      frequency: r.frequency,
      dayCount: r.dayCount,
      businessDayConvention: r.bdc,
      maturityBusinessDayConvention: r.maturityBdc,
      calendarId: r.weekends ? 'WEEKENDS_ONLY' : 'NONE',
      endOfMonth: r.endOfMonth,
      stub: r.stub,
      accrualAdjustment: r.adjusted ? 'ADJUSTED' : 'UNADJUSTED',
      redemptionPercent: r.redemption,
    } satisfies BondInput;
  });

/**
 * A bond whose whole life collapses onto one business day under ADJUSTED accrual (e.g. a
 * Saturday→Sunday bond with PRECEDING) is correctly rejected by the engine with
 * SCHEDULE_GENERATION_FAILED; such inputs are filtered out of the valid-scenario space
 * here and covered by an explicit unit test instead.
 */
function trySchedule(bond: Bond, calendar: HolidayCalendar): Schedule | null {
  try {
    return generateSchedule(bond, calendar);
  } catch (error) {
    if ((error as { code?: string }).code === 'SCHEDULE_GENERATION_FAILED') return null;
    throw error;
  }
}

export const scenarioArb: fc.Arbitrary<Scenario> = fc
  .tuple(bondInputArb, fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }))
  .map(([input, position]) => {
    const bond = createBond(input);
    const calendar = bond.calendarId === 'WEEKENDS_ONLY' ? WEEKENDS_ONLY_CALENDAR : NULL_CALENDAR;
    const schedule = trySchedule(bond, calendar);
    if (!schedule) return null;
    const lastAccrualEnd = schedule.cashFlows[schedule.cashFlows.length - 1]!.accrualEnd;
    const lifeDays = bond.issueDate.daysUntil(lastAccrualEnd);
    const settlement = bond.issueDate.plusDays(Math.floor(position * lifeDays));
    return { bond, calendar, schedule, settlement };
  })
  .filter((scenario): scenario is Scenario => scenario !== null);

/** Annual yields from −1% to 30%, in whole basis points. */
export const yieldArb = fc.integer({ min: -100, max: 3000 }).map((bp) => (bp / 10_000).toString());
