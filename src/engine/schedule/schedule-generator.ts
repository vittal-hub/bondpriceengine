/**
 * Cash-flow schedule generation.
 *
 * Step 1, the notional grid: regular coupon dates spaced 12/f months apart, anchored at
 * maturity (front stubs, the market default) or at issue (back stubs). Each grid date is
 * computed directly from the anchor, `anchor ± k·step`, never by repeatedly stepping from
 * the previous date: stepping drifts (31 Mar → 28 Feb → 28 Jan), anchoring does not
 * (31 Mar → 28 Feb, 31 Mar → 31 Jan).
 *
 * Step 2, accrual periods: issue date + grid dates strictly inside the bond's life +
 * maturity. If the issue date is not on the grid, the first period is a stub.
 *
 * Step 3, amounts: coupon = face × rate × yearFraction(accrual period). Principal is paid
 * once, on the final flow. Payment dates are moved to business days.
 *
 * The grid is kept on the schedule because ACT/ACT ICMA and yield discounting both
 * measure time in notional coupon periods.
 */
import { Decimal, HUNDRED, ZERO } from '../core/decimal.js';
import { EngineError } from '../core/errors.js';
import type { LocalDate } from '../core/local-date.js';
import type { CouponFrequency, Period } from '../core/types.js';
import { adjustDate } from '../conventions/business-day.js';
import type { HolidayCalendar } from '../conventions/calendar.js';
import { getDayCounter } from '../conventions/daycount/registry.js';
import type { AccrualReference } from '../conventions/daycount/types.js';
import { assertValidBond, MAX_TENOR_YEARS, type Bond } from '../instruments/bond.js';

export interface CashFlow {
  /** 0-based position in the schedule. */
  readonly index: number;
  readonly accrualStart: LocalDate;
  readonly accrualEnd: LocalDate;
  /** accrualEnd moved to a business day. */
  readonly paymentDate: LocalDate;
  /** Day-count fraction of the accrual period. */
  readonly yearFraction: Decimal;
  readonly coupon: Decimal;
  readonly principal: Decimal;
  readonly total: Decimal;
  /** True if the period is not exactly one regular coupon period. */
  readonly isStub: boolean;
  /** Regular periods covering this accrual period (used by ACT/ACT ICMA). */
  readonly reference: AccrualReference;
}

export interface Schedule {
  readonly bondId: string;
  readonly frequency: CouponFrequency;
  /** Notional coupon grid, strictly ascending; grid[0] <= issue and grid[last] >= maturity. */
  readonly grid: readonly LocalDate[];
  readonly cashFlows: readonly CashFlow[];
}

const MAX_GRID_POINTS = 12 * MAX_TENOR_YEARS + 2;

function rollMonths(anchor: LocalDate, months: number, endOfMonth: boolean): LocalDate {
  const rolled = anchor.plusMonths(months);
  return endOfMonth ? rolled.lastDayOfMonth() : rolled;
}

/** Grid anchored at maturity, generated backwards until it reaches or passes the issue date. */
function backwardGrid(bond: Bond, stepMonths: number): LocalDate[] {
  const eom = bond.endOfMonth && bond.maturityDate.isLastDayOfMonth();
  const points = [bond.maturityDate];
  for (let k = 1; k <= MAX_GRID_POINTS; k++) {
    const date = rollMonths(bond.maturityDate, -k * stepMonths, eom);
    points.push(date);
    if (!date.isAfter(bond.issueDate)) return points.reverse();
  }
  throw new EngineError('SCHEDULE_GENERATION_FAILED', `Grid for ${bond.id} exceeds ${MAX_GRID_POINTS} periods`);
}

/** Grid anchored at issue, generated forwards until it reaches or passes maturity. */
function forwardGrid(bond: Bond, stepMonths: number): LocalDate[] {
  const eom = bond.endOfMonth && bond.issueDate.isLastDayOfMonth();
  const points = [bond.issueDate];
  for (let k = 1; k <= MAX_GRID_POINTS; k++) {
    const date = rollMonths(bond.issueDate, k * stepMonths, eom);
    points.push(date);
    if (!date.isBefore(bond.maturityDate)) return points;
  }
  throw new EngineError('SCHEDULE_GENERATION_FAILED', `Grid for ${bond.id} exceeds ${MAX_GRID_POINTS} periods`);
}

function accrualBoundaries(bond: Bond, grid: LocalDate[], backward: boolean): LocalDate[] {
  if (bond.kind === 'ZERO_COUPON') return [bond.issueDate, bond.maturityDate];

  if (backward) {
    // Grid dates after issue; the last one is maturity itself.
    let couponDates = grid.filter((d) => d.isAfter(bond.issueDate));
    const hasStub = !grid[0]!.equals(bond.issueDate);
    if (bond.firstCouponDate) {
      const first = bond.firstCouponDate;
      const index = couponDates.findIndex((d) => d.equals(first));
      if (index < 0) {
        throw new EngineError(
          'INVALID_TERM_SHEET',
          `firstCouponDate ${first} is not on the regular coupon grid implied by maturity ${bond.maturityDate} and frequency ${bond.frequency}`,
          { bondId: bond.id, issues: [{ field: 'firstCouponDate', message: 'not on the coupon grid' }] },
        );
      }
      couponDates = couponDates.slice(index);
    } else if (bond.stub === 'LONG_FRONT' && hasStub && couponDates.length >= 2) {
      couponDates = couponDates.slice(1); // merge the short stub into the next period
    }
    return [bond.issueDate, ...couponDates];
  }

  // Forward: grid dates before maturity; the first one is the issue date itself.
  let periodStarts = grid.filter((d) => d.isBefore(bond.maturityDate));
  const hasStub = !grid[grid.length - 1]!.equals(bond.maturityDate);
  if (bond.stub === 'LONG_BACK' && hasStub && periodStarts.length >= 2) {
    periodStarts = periodStarts.slice(0, -1); // merge the short final stub into the previous period
  }
  return [...periodStarts, bond.maturityDate];
}

/**
 * With ADJUSTED accrual, a stub shorter than a weekend can collapse: e.g. a Sunday coupon
 * date rolls forward onto a Monday maturity. Like QuantLib's Schedule, we then drop the
 * collapsed date next to the issue date or maturity, merging the stub into its neighbour.
 * A collapse anywhere else means the calendar is broken and is reported as an error.
 */
function mergeCollapsedEnds(
  unadjusted: LocalDate[],
  adjusted: LocalDate[],
): { unadjusted: LocalDate[]; adjusted: LocalDate[] } {
  const keep = adjusted.map(() => true);
  const n = adjusted.length;
  if (n > 2 && !adjusted[1]!.isAfter(adjusted[0]!)) keep[1] = false;
  if (n > 2 && keep[n - 2] && !adjusted[n - 1]!.isAfter(adjusted[n - 2]!)) keep[n - 2] = false;
  return {
    unadjusted: unadjusted.filter((_, i) => keep[i]),
    adjusted: adjusted.filter((_, i) => keep[i]),
  };
}

function assertStrictlyIncreasing(dates: readonly LocalDate[], what: string, bondId: string): void {
  for (let i = 1; i < dates.length; i++) {
    if (!dates[i]!.isAfter(dates[i - 1]!)) {
      throw new EngineError(
        'SCHEDULE_GENERATION_FAILED',
        `${what} for ${bondId} are not strictly increasing at ${dates[i - 1]} → ${dates[i]} (check the holiday calendar)`,
      );
    }
  }
}

export function generateSchedule(bond: Bond, calendar: HolidayCalendar): Schedule {
  assertValidBond(bond);
  if (calendar.id !== bond.calendarId) {
    throw new EngineError(
      'UNKNOWN_CALENDAR',
      `Bond ${bond.id} requires calendar '${bond.calendarId}' but '${calendar.id}' was supplied`,
    );
  }
  const dayCounter = getDayCounter(bond.dayCount);
  const stepMonths = 12 / bond.frequency;
  const backward = bond.kind === 'ZERO_COUPON' || bond.stub === 'SHORT_FRONT' || bond.stub === 'LONG_FRONT';

  const unadjustedGrid = backward ? backwardGrid(bond, stepMonths) : forwardGrid(bond, stepMonths);
  const unadjustedBoundaries = accrualBoundaries(bond, unadjustedGrid, backward);

  const adjustPayment = (date: LocalDate) =>
    adjustDate(
      date,
      date.equals(bond.maturityDate) ? bond.maturityBusinessDayConvention : bond.businessDayConvention,
      calendar,
    );
  const adjustsAccrual = bond.kind === 'FIXED_RATE' && bond.accrualAdjustment === 'ADJUSTED';
  const toAccrualDate = (date: LocalDate) =>
    adjustsAccrual && !date.equals(bond.issueDate) ? adjustPayment(date) : date;

  const grid = unadjustedGrid.map(toAccrualDate);
  const { unadjusted: scheduledEnds, adjusted: boundaries } = mergeCollapsedEnds(
    unadjustedBoundaries,
    unadjustedBoundaries.map(toAccrualDate),
  );
  assertStrictlyIncreasing(grid, 'Notional coupon dates', bond.id);
  assertStrictlyIncreasing(boundaries, 'Accrual dates', bond.id);

  const redemption = bond.faceValue.times(bond.redemptionPercent).div(HUNDRED);
  const cashFlows: CashFlow[] = [];
  let gridIndex = 0;
  for (let i = 0; i + 1 < boundaries.length; i++) {
    const start = boundaries[i]!;
    const end = boundaries[i + 1]!;

    // Notional periods [grid[j], grid[j+1]] that overlap (start, end). Both lists ascend,
    // so a single forward-moving pointer finds them in linear time overall.
    while (gridIndex + 1 < grid.length && !grid[gridIndex + 1]!.isAfter(start)) gridIndex++;
    const notionalPeriods: Period[] = [];
    for (let j = gridIndex; j + 1 < grid.length && grid[j]!.isBefore(end); j++) {
      notionalPeriods.push({ start: grid[j]!, end: grid[j + 1]! });
    }
    const reference: AccrualReference = { frequency: bond.frequency, notionalPeriods };
    const isStub =
      notionalPeriods.length !== 1 || !notionalPeriods[0]!.start.equals(start) || !notionalPeriods[0]!.end.equals(end);

    const yearFraction = dayCounter.yearFraction(start, end, reference);
    const coupon = bond.kind === 'FIXED_RATE' ? bond.faceValue.times(bond.couponRate).times(yearFraction) : ZERO;
    const isLast = i + 2 === boundaries.length;
    const principal = isLast ? redemption : ZERO;

    cashFlows.push(
      Object.freeze({
        index: i,
        accrualStart: start,
        accrualEnd: end,
        paymentDate: adjustPayment(scheduledEnds[i + 1]!),
        yearFraction,
        coupon,
        principal,
        total: coupon.plus(principal),
        isStub: bond.kind === 'FIXED_RATE' && isStub,
        reference,
      }),
    );
  }

  return Object.freeze({
    bondId: bond.id,
    frequency: bond.frequency,
    grid: Object.freeze(grid),
    cashFlows: Object.freeze(cashFlows),
  });
}
