/**
 * Time measured in coupon periods along the notional grid.
 *
 * gridPosition(date) = i + days(grid[i], date) / days(grid[i], grid[i+1])
 * where grid[i] <= date <= grid[i+1].
 *
 * The number of periods between settlement and a cash flow is the difference of two
 * positions. For a regular bond this gives w, w+1, w+2, ... where w is the fraction of
 * the current period still to run: the exponent in the textbook bond price formula.
 * Time always uses actual days (ICMA convention). The bond's day-count convention
 * governs coupon and accrued-interest amounts, not discounting time.
 */
import { Decimal } from '../core/decimal.js';
import { EngineError } from '../core/errors.js';
import type { LocalDate } from '../core/local-date.js';

export function gridPosition(grid: readonly LocalDate[], date: LocalDate): Decimal {
  const first = grid[0];
  const last = grid[grid.length - 1];
  if (!first || !last || date.isBefore(first) || date.isAfter(last)) {
    throw new EngineError('INVALID_SETTLEMENT', `Date ${date} lies outside the coupon schedule`);
  }

  // Binary search keeping grid[lo] <= date <= grid[hi].
  let lo = 0;
  let hi = grid.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (grid[mid]!.isAfter(date)) hi = mid;
    else lo = mid;
  }
  const lower = grid[lo]!;
  const upper = grid[hi]!;
  if (date.equals(lower)) return new Decimal(lo);
  if (date.equals(upper)) return new Decimal(hi);
  return new Decimal(lower.daysUntil(date)).div(lower.daysUntil(upper)).plus(lo);
}
