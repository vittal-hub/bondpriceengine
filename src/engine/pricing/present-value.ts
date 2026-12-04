/**
 * Present value of future cash flows at a periodic yield, together with the first and
 * second derivatives with respect to the yield (needed by the yield solver and for
 * duration and convexity).
 *
 *   P      = Σ CF_i · v^(t_i)
 *   dP/dy  = −1/(f·(1+y/f)) · Σ t_i · PV_i
 *   d²P/dy² = 1/(f²·(1+y/f)²) · Σ t_i · (t_i + 1) · PV_i
 *
 * where t_i is measured in coupon periods and PV_i = CF_i · v^(t_i).
 *
 * Two entry points, because decimal arithmetic makes every operation count:
 *   priceAndSlopeAtYield  what Newton needs (P, dP/dy): ~5 decimal ops per flow
 *   presentValueAtYield   full detail for the final valuation: per-flow DF/PV + convexity
 * Yield-independent weights (t_i·(t_i+1)) are precomputed once in TimedCashFlows.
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
  /** t_i · (t_i + 1), precomputed because it does not depend on the yield. */
  readonly convexityWeights: readonly Decimal[];
}

export function timedCashFlows(amounts: readonly Decimal[], periods: readonly Decimal[], steps: readonly Decimal[]): TimedCashFlows {
  return { amounts, periods, steps, convexityWeights: periods.map((t) => t.times(t.plus(ONE))) };
}

/** P and dP/dy only: the cheap evaluation used inside the yield solver. */
export function priceAndSlopeAtYield(
  flows: TimedCashFlows,
  annualYield: Decimal,
  frequency: CouponFrequency,
): { value: Decimal; derivative: Decimal } {
  const v = periodicDiscountBase(annualYield, frequency);
  let factor = ONE;
  let total = ZERO;
  let weighted = ZERO;
  for (let i = 0; i < flows.amounts.length; i++) {
    const step = flows.steps[i]!;
    factor = step.equals(ONE) ? factor.times(v) : step.isZero() ? factor : factor.times(v.pow(step));
    const pv = flows.amounts[i]!.times(factor);
    total = total.plus(pv);
    weighted = weighted.plus(flows.periods[i]!.times(pv));
  }
  const growth = ONE.plus(annualYield.div(frequency));
  return { value: total, derivative: weighted.neg().div(growth.times(frequency)) };
}

export function presentValueAtYield(
  flows: TimedCashFlows,
  annualYield: Decimal,
  frequency: CouponFrequency,
): PresentValueResult {
  const { amounts, periods, convexityWeights } = flows;
  const v = periodicDiscountBase(annualYield, frequency);
  const factors = discountFactors(v, flows.steps);
  const presentValues: Decimal[] = new Array(amounts.length);

  let total = ZERO;
  let weighted = ZERO;
  let convexityWeighted = ZERO;
  for (let i = 0; i < amounts.length; i++) {
    const pv = amounts[i]!.times(factors[i]!);
    presentValues[i] = pv;
    total = total.plus(pv);
    weighted = weighted.plus(periods[i]!.times(pv));
    convexityWeighted = convexityWeighted.plus(convexityWeights[i]!.times(pv));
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
