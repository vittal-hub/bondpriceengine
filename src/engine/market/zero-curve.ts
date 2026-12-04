/**
 * Zero-coupon yield curve: the interest rate for each maturity.
 *
 * Pillars are (tenor in years, continuously-compounded zero rate). Between pillars the
 * zero rate is interpolated linearly; outside them it is held flat. Linear-on-zero is
 * the simplest scheme to explain and audit; its known weakness is kinked forward rates
 * at the pillars (monotone-convex interpolation is the usual upgrade).
 *
 *   DF(t) = exp(−(z(t) + s) · t)      s = spread over the curve (e.g. a credit spread)
 */
import { Decimal, toDecimal, ZERO, type DecimalInput } from '../core/decimal.js';
import { EngineError } from '../core/errors.js';

export interface CurvePillar {
  readonly tenorYears: Decimal;
  /** Continuously-compounded annual zero rate, as a decimal (0.0685 = 6.85%). */
  readonly zeroRate: Decimal;
}

export interface ZeroCurve {
  readonly id: string;
  readonly currency: string;
  readonly compounding: 'CONTINUOUS';
  readonly interpolation: 'LINEAR_ZERO';
  readonly pillars: readonly CurvePillar[];
}

export interface ZeroCurveInput {
  id: string;
  currency: string;
  compounding?: 'CONTINUOUS';
  interpolation?: 'LINEAR_ZERO';
  pillars: { tenorYears: DecimalInput; zeroRate: DecimalInput }[];
}

const MAX_PILLARS = 200;
const MAX_TENOR = new Decimal(100);

function invalid(curveId: string, message: string): EngineError {
  return new EngineError('INVALID_MARKET_DATA', `Curve '${curveId}': ${message}`, { curveId });
}

export function createZeroCurve(input: ZeroCurveInput): ZeroCurve {
  const id = typeof input?.id === 'string' ? input.id : '';
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(id)) throw invalid(id || '<unknown>', 'id must be 1-64 characters of letters, digits, . _ : -');
  if (typeof input.currency !== 'string' || !/^[A-Z]{3}$/.test(input.currency)) throw invalid(id, 'currency must be an ISO 4217 code');
  if ((input.compounding ?? 'CONTINUOUS') !== 'CONTINUOUS') throw invalid(id, 'only CONTINUOUS compounding is supported');
  if ((input.interpolation ?? 'LINEAR_ZERO') !== 'LINEAR_ZERO') throw invalid(id, 'only LINEAR_ZERO interpolation is supported');
  if (!Array.isArray(input.pillars) || input.pillars.length === 0 || input.pillars.length > MAX_PILLARS) {
    throw invalid(id, `must have between 1 and ${MAX_PILLARS} pillars`);
  }

  const pillars = input.pillars.map((p, i): CurvePillar => {
    const tenorYears = toDecimal(p?.tenorYears, `pillars[${i}].tenorYears`);
    const zeroRate = toDecimal(p?.zeroRate, `pillars[${i}].zeroRate`);
    if (tenorYears.lessThanOrEqualTo(0) || tenorYears.greaterThan(MAX_TENOR)) {
      throw invalid(id, `pillars[${i}].tenorYears must be in (0, ${MAX_TENOR}]`);
    }
    if (zeroRate.abs().greaterThan(1)) throw invalid(id, `pillars[${i}].zeroRate must be a decimal fraction within ±1`);
    return Object.freeze({ tenorYears, zeroRate });
  });
  for (let i = 1; i < pillars.length; i++) {
    if (!pillars[i]!.tenorYears.greaterThan(pillars[i - 1]!.tenorYears)) {
      throw invalid(id, 'pillar tenors must be strictly increasing');
    }
  }
  return Object.freeze({
    id,
    currency: input.currency,
    compounding: 'CONTINUOUS',
    interpolation: 'LINEAR_ZERO',
    pillars: Object.freeze(pillars),
  });
}

/** Zero rate at time t (years): linear between pillars, flat beyond them. */
export function zeroRateAt(curve: ZeroCurve, t: Decimal): Decimal {
  const pillars = curve.pillars;
  const first = pillars[0]!;
  const last = pillars[pillars.length - 1]!;
  if (t.lessThanOrEqualTo(first.tenorYears)) return first.zeroRate;
  if (t.greaterThanOrEqualTo(last.tenorYears)) return last.zeroRate;

  let lo = 0;
  let hi = pillars.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (pillars[mid]!.tenorYears.greaterThan(t)) hi = mid;
    else lo = mid;
  }
  const a = pillars[lo]!;
  const b = pillars[hi]!;
  const weight = t.minus(a.tenorYears).div(b.tenorYears.minus(a.tenorYears));
  return a.zeroRate.plus(b.zeroRate.minus(a.zeroRate).times(weight));
}

/** exp(−(z(t) + spread) · t). */
export function curveDiscountFactor(curve: ZeroCurve, t: Decimal, spread: Decimal = ZERO): Decimal {
  if (t.isNegative()) throw new EngineError('INVALID_MARKET_DATA', `Discount time must not be negative, got ${t}`);
  return zeroRateAt(curve, t).plus(spread).times(t).neg().exp();
}

export function zeroCurveToJSON(curve: ZeroCurve): ZeroCurveInput {
  return {
    id: curve.id,
    currency: curve.currency,
    compounding: curve.compounding,
    interpolation: curve.interpolation,
    pillars: curve.pillars.map((p) => ({ tenorYears: p.tenorYears.toString(), zeroRate: p.zeroRate.toString() })),
  };
}
