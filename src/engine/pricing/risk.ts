/**
 * Price sensitivity measures (all based on the dirty price P).
 *
 *   Macaulay duration  D   = Σ (t_i/f) · PV_i / P          PV-weighted average time, in years
 *   Modified duration  MD  = −(dP/dy) / P = D / (1 + y/f)   % price change per unit yield change
 *   Convexity          C   = (d²P/dy²) / P                   curvature correction
 *   DV01                   = MD × P × 0.0001                 price change for a 1 bp yield move
 *
 * Elasticity link: with x = 1 + y/f, the elasticity of price with respect to x is
 *   (dP/dx)·(x/P) = −Σ t_i·PV_i / P = −(Macaulay duration measured in periods) = −D·f.
 * For annual compounding (f = 1) duration is exactly minus the price elasticity w.r.t. (1 + y).
 */
import { Decimal } from '../core/decimal.js';
import type { CouponFrequency } from '../core/types.js';
import type { PresentValueResult } from './present-value.js';

export interface RiskMeasures {
  readonly macaulayDuration: Decimal;
  readonly modifiedDuration: Decimal;
  readonly convexity: Decimal;
  /** Price change per 1 bp, per 100 of face. */
  readonly dv01: Decimal;
}

const ONE_BASIS_POINT = new Decimal('0.0001');

export function riskMeasures(pv: PresentValueResult, frequency: CouponFrequency, dirtyPricePer100: Decimal): RiskMeasures {
  const price = pv.presentValue;
  const modifiedDuration = pv.firstDerivative.neg().div(price);
  return {
    macaulayDuration: pv.periodWeightedPv.div(price).div(frequency),
    modifiedDuration,
    convexity: pv.secondDerivative.div(price),
    dv01: modifiedDuration.times(dirtyPricePer100).times(ONE_BASIS_POINT),
  };
}
