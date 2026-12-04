/**
 * Price elasticity of demand for a bond issue.
 *
 * Elasticity ε = (% change in quantity demanded) / (% change in price). If a 1% higher
 * price cuts demand by 3%, ε = −3. This is a market-demand model that sits NEXT TO the
 * discounted-cash-flow engine, not inside it: DCF says what a bond is worth given a
 * yield; the demand model says how much investors would buy at a given price.
 *
 * Model: constant elasticity, Q(P) = A · P^ε.
 *   ln Q = ln A + ε · ln P, so ε is estimated by ordinary least squares on logs, and the
 *   fitted ε comes with a standard error, a 95% confidence interval and R².
 *
 * Links to the pricing engine:
 *   - Clearing price for an issue size S:  P* = (S / A)^(1/ε). The yield solver then
 *     turns P* into the yield at which the issue is exactly fully subscribed.
 *   - Chain rule: (dQ/Q)/dy = ε · (dP/P)/dy = −ε · ModifiedDuration. Demand's sensitivity
 *     to yield is the demand elasticity times the bond's price sensitivity.
 *
 * Inputs in this project are SIMULATED (see data/sample); the estimator itself is general.
 */
import { Decimal, toDecimal, ZERO, type DecimalInput } from '../core/decimal.js';
import { EngineError } from '../core/errors.js';

export interface DemandObservation {
  /** Clean price per 100 of face. */
  readonly price: Decimal;
  /** Quantity demanded at that price (e.g. face amount bid). */
  readonly quantity: Decimal;
}

export interface ConstantElasticityDemand {
  /** A in Q = A · P^ε. */
  readonly scale: Decimal;
  /** ε, negative for normal downward-sloping demand. */
  readonly elasticity: Decimal;
}

export interface ElasticityEstimate {
  readonly model: ConstantElasticityDemand;
  readonly standardError: Decimal;
  readonly confidence95: readonly [Decimal, Decimal];
  readonly rSquared: Decimal;
  readonly observations: number;
  /** False when the fitted ε >= 0, i.e. the data do not show normal demand. */
  readonly downwardSloping: boolean;
}

export const MAX_OBSERVATIONS = 5000;

function invalid(message: string): EngineError {
  return new EngineError('INVALID_DEMAND_DATA', message);
}

export function parseObservations(raw: readonly { price: DecimalInput; quantity: DecimalInput }[]): DemandObservation[] {
  if (!Array.isArray(raw)) throw invalid('observations must be an array');
  if (raw.length < 3) throw invalid('at least 3 observations are needed to estimate elasticity with a standard error');
  if (raw.length > MAX_OBSERVATIONS) throw invalid(`at most ${MAX_OBSERVATIONS} observations are supported`);
  return raw.map((o, i) => {
    const price = toDecimal(o?.price, `observations[${i}].price`);
    const quantity = toDecimal(o?.quantity, `observations[${i}].quantity`);
    if (price.lessThanOrEqualTo(0) || quantity.lessThanOrEqualTo(0)) {
      throw invalid(`observations[${i}]: price and quantity must be positive (logs are taken)`);
    }
    return { price, quantity };
  });
}

export function createDemandModel(scale: DecimalInput, elasticity: DecimalInput): ConstantElasticityDemand {
  const a = toDecimal(scale, 'scale');
  const e = toDecimal(elasticity, 'elasticity');
  if (a.lessThanOrEqualTo(0)) throw invalid('scale must be positive');
  return { scale: a, elasticity: e };
}

/** Q(P) = A · P^ε. */
export function demandAt(model: ConstantElasticityDemand, price: Decimal): Decimal {
  if (price.lessThanOrEqualTo(0)) throw invalid('price must be positive');
  return model.scale.times(price.pow(model.elasticity));
}

/**
 * Arc (midpoint) elasticity between two observed points. Uses averages as the base, so
 * the answer is the same whichever point is called "before".
 */
export function arcElasticity(p1: Decimal, q1: Decimal, p2: Decimal, q2: Decimal): Decimal {
  if (p1.equals(p2)) throw invalid('arc elasticity needs two different prices');
  const dq = q2.minus(q1).div(q1.plus(q2).div(2));
  const dp = p2.minus(p1).div(p1.plus(p2).div(2));
  return dq.div(dp);
}

/** Two-sided 95% Student-t critical values; df > 30 interpolated linearly in 1/df. */
const T_975 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11,
  2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042,
];
const T_975_TAIL: readonly [number, number][] = [
  [30, 2.042],
  [40, 2.021],
  [60, 2.0],
  [120, 1.98],
  [Infinity, 1.96],
];

export function tCritical975(degreesOfFreedom: number): number {
  if (degreesOfFreedom < 1) throw invalid('degrees of freedom must be at least 1');
  if (degreesOfFreedom <= 30) return T_975[degreesOfFreedom - 1]!;
  for (let i = 1; i < T_975_TAIL.length; i++) {
    const [df1, t1] = T_975_TAIL[i - 1]!;
    const [df2, t2] = T_975_TAIL[i]!;
    if (degreesOfFreedom <= df2) {
      const x = 1 / degreesOfFreedom;
      const x1 = 1 / df1;
      const x2 = df2 === Infinity ? 0 : 1 / df2;
      return t1 + ((t2 - t1) * (x - x1)) / (x2 - x1);
    }
  }
  return 1.96;
}

/** OLS of ln Q on ln P. */
export function estimateConstantElasticity(observations: readonly DemandObservation[]): ElasticityEstimate {
  const n = observations.length;
  if (n < 3) throw invalid('at least 3 observations are needed');
  // Check the raw prices, not the computed variance: ln(P) averaged over identical prices
  // rounds at the 34th digit, so Sxx comes out ~1e-66 instead of exactly zero.
  if (observations.every((o) => o.price.equals(observations[0]!.price))) {
    throw invalid('all observed prices are identical, so elasticity cannot be estimated');
  }
  const xs = observations.map((o) => o.price.ln());
  const ys = observations.map((o) => o.quantity.ln());
  const meanX = xs.reduce((a, b) => a.plus(b), ZERO).div(n);
  const meanY = ys.reduce((a, b) => a.plus(b), ZERO).div(n);

  let sxx = ZERO;
  let sxy = ZERO;
  let syy = ZERO;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]!.minus(meanX);
    const dy = ys[i]!.minus(meanY);
    sxx = sxx.plus(dx.times(dx));
    sxy = sxy.plus(dx.times(dy));
    syy = syy.plus(dy.times(dy));
  }
  if (sxx.isZero()) throw invalid('all observed prices are identical, so elasticity cannot be estimated');

  const slope = sxy.div(sxx);
  const intercept = meanY.minus(slope.times(meanX));
  const sse = Decimal.max(ZERO, syy.minus(slope.times(sxy)));
  const standardError = sse.div(n - 2).div(sxx).sqrt();
  const margin = standardError.times(tCritical975(n - 2));
  const rSquared = syy.isZero() ? new Decimal(1) : new Decimal(1).minus(sse.div(syy));

  return {
    model: { scale: intercept.exp(), elasticity: slope },
    standardError,
    confidence95: [slope.minus(margin), slope.plus(margin)],
    rSquared,
    observations: n,
    downwardSloping: slope.isNegative(),
  };
}

/** Price at which demand equals the issue size: P* = (S/A)^(1/ε). Requires ε < 0. */
export function clearingPrice(model: ConstantElasticityDemand, issueSize: Decimal): Decimal {
  if (!model.elasticity.isNegative()) {
    throw invalid('a clearing price needs downward-sloping demand (elasticity < 0)');
  }
  if (issueSize.lessThanOrEqualTo(0)) throw invalid('issue size must be positive');
  return issueSize.div(model.scale).pow(new Decimal(1).div(model.elasticity));
}

/**
 * Semi-elasticity of demand with respect to yield: % change in quantity per unit change
 * in yield = −ε × modified duration. Multiply by 0.0001 for "per basis point".
 */
export function demandYieldSensitivity(elasticity: Decimal, modifiedDuration: Decimal): Decimal {
  return elasticity.times(modifiedDuration).neg();
}
