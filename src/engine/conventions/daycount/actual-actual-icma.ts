/**
 * ACT/ACT ICMA (ICMA Rule 251, ISDA 2006 §4.16(c)).
 *
 * Time is measured in coupon periods: one regular period is exactly 1/f of a year, no
 * matter whether it has 181 or 184 actual days. Within a period, time accrues by actual
 * days over the period's actual length.
 *
 * Irregular (stub) periods are measured against notional regular periods:
 *   yearFraction = Σ over notional periods N_i of  days(accrual ∩ N_i) / (f · days(N_i))
 *
 * Example, f = 2, notional period 1 Jan → 1 Jul (181 days):
 *   1 Jan → 1 Apr (90 days) = 90 / (2 · 181) = 0.248618...
 */
import { Decimal, ZERO } from '../../core/decimal.js';
import { EngineError } from '../../core/errors.js';
import { maxDate, minDate, type LocalDate } from '../../core/local-date.js';
import { assertOrdered, type AccrualReference, type DayCounter } from './types.js';

function actualDays(start: LocalDate, end: LocalDate): number {
  assertOrdered(start, end);
  return start.daysUntil(end);
}

function icmaYearFraction(start: LocalDate, end: LocalDate, reference?: AccrualReference): Decimal {
  assertOrdered(start, end);
  if (start.equals(end)) return ZERO;
  if (!reference || reference.notionalPeriods.length === 0) {
    throw new EngineError(
      'MISSING_REFERENCE_PERIOD',
      'ACT/ACT ICMA needs the notional coupon periods covering the interval; use it through a coupon schedule',
    );
  }

  let fraction = ZERO;
  let coveredDays = 0;
  for (const notional of reference.notionalPeriods) {
    const overlapStart = maxDate(start, notional.start);
    const overlapEnd = minDate(end, notional.end);
    if (!overlapEnd.isAfter(overlapStart)) continue;
    const overlap = overlapStart.daysUntil(overlapEnd);
    const periodDays = notional.start.daysUntil(notional.end);
    fraction = fraction.plus(new Decimal(overlap).div(periodDays * reference.frequency));
    coveredDays += overlap;
  }

  // Catches both gaps and overlaps in the supplied notional periods.
  if (coveredDays !== start.daysUntil(end)) {
    throw new EngineError(
      'MISSING_REFERENCE_PERIOD',
      `Notional periods cover ${coveredDays} of the ${start.daysUntil(end)} days between ${start} and ${end}`,
    );
  }
  return fraction;
}

export const actualActualIcma: DayCounter = Object.freeze({
  id: 'ACT_ACT_ICMA',
  description: 'Actual/Actual ICMA (Rule 251): actual days over f x actual days of the notional coupon period',
  dayCount: actualDays,
  yearFraction: icmaYearFraction,
});
