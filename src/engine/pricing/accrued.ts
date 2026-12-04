/**
 * Accrued interest: the part of the current coupon the seller has earned and the buyer
 * must pay for.
 *
 *   AI = face × couponRate × yearFraction(accrualStart, settlement)
 *
 * It uses the same day-count fraction as the coupon itself, so as settlement approaches
 * the coupon date, AI approaches the coupon amount continuously. On a coupon date, the
 * coupon belongs to the seller and AI restarts at zero.
 * Zero-coupon bonds have no coupon to accrue: their AI is zero by definition.
 */
import { ZERO, type Decimal } from '../core/decimal.js';
import { EngineError } from '../core/errors.js';
import type { LocalDate } from '../core/local-date.js';
import { getDayCounter } from '../conventions/daycount/registry.js';
import type { Bond } from '../instruments/bond.js';
import type { CashFlow, Schedule } from '../schedule/schedule-generator.js';

export interface AccruedInterest {
  /** Accrued amount in currency for the bond's face value. */
  readonly amount: Decimal;
  readonly accrualStart: LocalDate;
  readonly accrualEnd: LocalDate;
  /** Days accrued as counted by the bond's convention (actual or 30/360). */
  readonly daysAccrued: number;
  readonly yearFraction: Decimal;
}

/** The accrual period containing the settlement date: accrualStart <= settlement < accrualEnd. */
export function currentPeriod(schedule: Schedule, settlement: LocalDate): CashFlow {
  const period = schedule.cashFlows.find(
    (cf) => !cf.accrualStart.isAfter(settlement) && cf.accrualEnd.isAfter(settlement),
  );
  if (!period) {
    const first = schedule.cashFlows[0];
    const last = schedule.cashFlows[schedule.cashFlows.length - 1];
    throw new EngineError(
      'INVALID_SETTLEMENT',
      `Settlement ${settlement} must be on or after ${first?.accrualStart} and before ${last?.accrualEnd}`,
    );
  }
  return period;
}

export function accruedInterest(bond: Bond, schedule: Schedule, settlement: LocalDate): AccruedInterest {
  const period = currentPeriod(schedule, settlement);
  const dayCounter = getDayCounter(bond.dayCount);
  const base = {
    accrualStart: period.accrualStart,
    accrualEnd: period.accrualEnd,
    daysAccrued: dayCounter.dayCount(period.accrualStart, settlement),
  };
  if (bond.kind === 'ZERO_COUPON') {
    return { ...base, amount: ZERO, yearFraction: ZERO };
  }
  const yearFraction = dayCounter.yearFraction(period.accrualStart, settlement, period.reference);
  return { ...base, yearFraction, amount: bond.faceValue.times(bond.couponRate).times(yearFraction) };
}
