/**
 * Discount factors for a yield compounded f times a year.
 *
 *   v  = 1 / (1 + y/f)           discount factor for one coupon period
 *   DF = v^t                     t = number of coupon periods (can be fractional)
 *
 * Performance: a fractional power in arbitrary-precision decimal is expensive (it runs
 * through exp and ln). Consecutive cash flows are usually exactly one period apart, so
 * DF_i = DF_{i-1} × v^(t_i − t_{i−1}) needs a fractional power only for the first flow
 * and for irregular stubs; every other step is a single multiplication by v.
 */
import { Decimal, ONE } from '../core/decimal.js';
import { EngineError } from '../core/errors.js';
import type { CouponFrequency } from '../core/types.js';

/** v = 1/(1 + y/f). The yield must satisfy 1 + y/f > 0, i.e. y > −f. */
export function periodicDiscountBase(annualYield: Decimal, frequency: CouponFrequency): Decimal {
  if (!annualYield.isFinite()) {
    throw new EngineError('INVALID_YIELD', 'Yield must be a finite number');
  }
  const growth = ONE.plus(annualYield.div(frequency));
  if (growth.lessThanOrEqualTo(0)) {
    throw new EngineError('INVALID_YIELD', `Yield ${annualYield} must be greater than −${frequency} (1 + y/f must be positive)`, {
      yield: annualYield.toString(),
      frequency,
    });
  }
  return ONE.div(growth);
}

/**
 * DF_i = DF_{i−1} · v^(steps_i), with steps_0 measured from settlement.
 *
 * Steps are passed in directly rather than derived as periods_i − periods_{i−1}: the
 * periods are rounded to 34 digits, so their differences come out as 1 ± 1e-33 and the
 * cheap "step is exactly one period" path would never be taken (see AI_AUDIT_LOG.md).
 */
export function discountFactors(v: Decimal, steps: readonly Decimal[]): Decimal[] {
  const factors: Decimal[] = new Array(steps.length);
  let previousFactor = ONE;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    let factor: Decimal;
    if (step.equals(ONE)) factor = previousFactor.times(v);
    else if (step.isZero()) factor = previousFactor;
    else factor = previousFactor.times(v.pow(step));
    factors[i] = factor;
    previousFactor = factor;
  }
  return factors;
}
