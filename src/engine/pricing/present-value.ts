/**
 * Present value of future cash flows at a periodic yield, together with the first and
 * second derivatives with respect to the yield (needed by the yield solver and for
 * duration and convexity). All three come from one pass over the cash flows.
 *
 *   P      = Σ CF_i · v^(t_i)
 *   dP/dy  = −1/(f·(1+y/f)) · Σ t_i · PV_i
 *   d²P/dy² = 1/(f²·(1+y/f)²) · Σ t_i · (t_i + 1) · PV_i
 *
 * where t_i is measured in coupon periods and PV_i = CF_i · v^(t_i).
 */
import { Decimal, ONE, ZERO } from '../core/decimal.js';
import type { CouponFrequency } from '../core/types.js';
import { discountFactors, periodicDiscountBase } from './discount.js';

export interface PresentValueResult {
  readonly presentValue: Decimal;
  readonly firstDerivative: Decimal;
  readonly secondDerivative: Decimal;
  /** Σ t_i · PV_i (in periods), the numerator of Macaulay duration. */
  readonly periodWeightedPv: Decimal;
  readonly discountFactors: readonly Decimal[];
  readonly presentValues: readonly Decimal[];
}

/** Cash flows positioned in time: amounts, periods from settlement, and the step between flows. */
export interface TimedCashFlows {
  readonly amounts: readonly Decimal[];
  /** Coupon periods from settlement to each flow. */
  readonly periods: readonly Decimal[];
  /** periods[0], then the exact period distance between consecutive flows. */
  readonly steps: readonly Decimal[];
}

export function presentValueAtYield(
  flows: TimedCashFlows,
  annualYield: Decimal,
  frequency: CouponFrequency,
): PresentValueResult {
  const { amounts, periods } = flows;
  const v = periodicDiscountBase(annualYield, frequency);
  const factors = discountFactors(v, flows.steps);
  const presentValues: Decimal[] = new Array(amounts.length);

  let total = ZERO;
  let weighted = ZERO;
  let convexityWeighted = ZERO;
  for (let i = 0; i < amounts.length; i++) {
    const pv = amounts[i]!.times(factors[i]!);
    const t = periods[i]!;
    presentValues[i] = pv;
    total = total.plus(pv);
    weighted = weighted.plus(t.times(pv));
    convexityWeighted = convexityWeighted.plus(t.times(t.plus(ONE)).times(pv));
  }

  const growth = ONE.plus(annualYield.div(frequency)); // = 1 / v
  return {
    presentValue: total,
    firstDerivative: weighted.neg().div(growth.times(frequency)),
    secondDerivative: convexityWeighted.div(growth.times(growth).times(frequency * frequency)),
    periodWeightedPv: weighted,
    discountFactors: factors,
    presentValues,
  };
}
