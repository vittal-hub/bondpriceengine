import type { Decimal } from '../../core/decimal.js';
import { EngineError } from '../../core/errors.js';
import type { LocalDate } from '../../core/local-date.js';
import type { CouponFrequency, Period } from '../../core/types.js';

export type DayCountId =
  | 'ACT_365_FIXED'
  | 'ACT_360'
  | 'THIRTY_360_BOND_BASIS'
  | 'THIRTY_E_360'
  | 'ACT_ACT_ICMA';

/**
 * Coupon-schedule context that some conventions need. ACT/ACT ICMA measures time in
 * "notional" (regular) coupon periods, so it must know which regular periods cover the
 * interval being measured. Conventions that only look at the two dates ignore it.
 */
export interface AccrualReference {
  readonly frequency: CouponFrequency;
  /** Consecutive regular periods, ascending, that together cover the accrual interval. */
  readonly notionalPeriods: readonly Period[];
}

export interface DayCounter {
  readonly id: DayCountId;
  readonly description: string;
  /** The day count numerator this convention uses: actual days, or 30/360-adjusted days. */
  dayCount(start: LocalDate, end: LocalDate): number;
  /** Fraction of a year between two dates. Requires start <= end. */
  yearFraction(start: LocalDate, end: LocalDate, reference?: AccrualReference): Decimal;
}

export function assertOrdered(start: LocalDate, end: LocalDate): void {
  if (start.isAfter(end)) {
    throw new EngineError('INVALID_INTERVAL', `Interval start ${start} is after end ${end}`, {
      start: start.toString(),
      end: end.toString(),
    });
  }
}
