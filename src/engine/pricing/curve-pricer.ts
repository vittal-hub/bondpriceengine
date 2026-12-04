/**
 * Pricing off a zero curve plus a spread, and solving for the Z-spread.
 *
 * Each cash flow is discounted at the curve's zero rate for its own maturity, shifted by
 * a constant spread s. Time runs from the curve date (snapshot asOf) using ACT/365F, the
 * usual convention for curve time, and the result is valued at settlement:
 *
 *   dirty(s) = Σ CFᵢ · DF(tᵢ, s) / DF(t_settle, s),   DF(t, s) = exp(−(z(t) + s)·t)
 *
 * Unlike street-convention yields, curve pricing discounts to the actual payment date,
 * because that is when the money arrives. (A flow paid before settlement, possible only
 * with PRECEDING adjustment, is treated as paid at settlement.)
 *
 * Z-spread: the s that makes dirty(s) equal a market price. dirty(s) is strictly
 * decreasing and convex in s, so the same safeguarded Newton solver applies, with
 *   d dirty / ds = −Σ (tᵢ − t_settle) · PVᵢ.
 *
 * Risk measures come from the equivalent street yield: the yield that reproduces the
 * curve price, so curve and yield results are reported on the same footing.
 */
import { Decimal, ZERO } from '../core/decimal.js';
import { EngineError } from '../core/errors.js';
import { maxDate, type LocalDate } from '../core/local-date.js';
import { actual365Fixed } from '../conventions/daycount/actual-fixed.js';
import type { Bond } from '../instruments/bond.js';
import { getCurve, type MarketSnapshot } from '../market/snapshot.js';
import { curveDiscountFactor, zeroRateAt, type ZeroCurve } from '../market/zero-curve.js';
import { prepareBond, solvePreparedYield, type BondValuation, type PreparedBond, type PricingContext } from './bond-pricer.js';
import { solveDecreasing, type SolverOptions } from './yield-solver.js';

export interface CurveCashFlow {
  readonly paymentDate: LocalDate;
  readonly yearsFromCurveDate: Decimal;
  readonly zeroRate: Decimal;
  /** Discount factor from the payment date back to settlement, including the spread. */
  readonly discountFactor: Decimal;
  readonly presentValue: Decimal;
}

export interface CurveValuation {
  readonly snapshotId: string;
  readonly curveId: string;
  readonly curveDate: LocalDate;
  /** Spread over the curve as a decimal (0.0145 = 145 bp). */
  readonly spread: Decimal;
  readonly curveCashFlows: readonly CurveCashFlow[];
  /** Full valuation at the equivalent street yield (same dirty price as the curve). */
  readonly valuation: BondValuation;
  readonly equivalentYieldIterations: number;
}

export interface ZSpreadSolution {
  readonly spread: Decimal;
  readonly iterations: number;
  readonly curveValuation: CurveValuation;
}

/** The spread-independent part of curve discounting, computed once per bond. */
interface CurveSetup {
  readonly prepared: PreparedBond;
  readonly curve: ZeroCurve;
  readonly snapshot: MarketSnapshot;
  readonly times: readonly Decimal[];
  /** tᵢ − t_settle: the sensitivity of each flow to the spread. */
  readonly taus: readonly Decimal[];
  readonly zeroRates: readonly Decimal[];
  readonly tSettle: Decimal;
  readonly zeroRateSettle: Decimal;
  /** DF(tᵢ, 0) / DF(t_settle, 0), computed lazily: only the Z-spread solver needs it. */
  readonly baseFactors: () => readonly Decimal[];
}

function setup(bond: Bond, settlement: LocalDate, snapshot: MarketSnapshot, curveId: string, context: PricingContext): CurveSetup {
  const curve = getCurve(snapshot, curveId);
  if (curve.currency !== bond.currency) {
    throw new EngineError('MARKET_DATA_MISSING', `Curve '${curveId}' is in ${curve.currency}, bond ${bond.id} is in ${bond.currency}`);
  }
  if (settlement.isBefore(snapshot.asOf)) {
    throw new EngineError('INVALID_SETTLEMENT', `Settlement ${settlement} precedes market data date ${snapshot.asOf}`);
  }
  const prepared = prepareBond(bond, settlement, context);
  const yearsFrom = (date: LocalDate) => actual365Fixed.yearFraction(snapshot.asOf, date);
  const tSettle = yearsFrom(settlement);
  const times = prepared.futureFlows.map((cf) => yearsFrom(maxDate(cf.paymentDate, settlement)));
  let base: Decimal[] | null = null;
  return {
    prepared,
    curve,
    snapshot,
    times,
    taus: times.map((t) => t.minus(tSettle)),
    zeroRates: times.map((t) => zeroRateAt(curve, t)),
    tSettle,
    zeroRateSettle: zeroRateAt(curve, tSettle),
    baseFactors: () => {
      if (!base) {
        const settleFactor = curveDiscountFactor(curve, tSettle);
        base = times.map((t) => curveDiscountFactor(curve, t).div(settleFactor));
      }
      return base;
    },
  };
}

/**
 * Dirty value at a spread. `direct` (one known spread): each factor is a single
 * exp(−(zᵢ+s)·tᵢ + (z_s+s)·t_settle), i.e. one exp per flow. Otherwise (inside the Z-spread
 * solver, where the spread changes every iteration) the spread-free factor is reused and
 * only exp(−s·τᵢ) is recomputed.
 */
function dirtyAtSpread(
  s: CurveSetup,
  spread: Decimal,
  direct = false,
): { value: Decimal; derivative: Decimal; pvs: Decimal[]; factors: Decimal[] } {
  let value = ZERO;
  let derivative = ZERO;
  const pvs: Decimal[] = [];
  const factors: Decimal[] = [];
  const settleExponent = direct ? s.zeroRateSettle.plus(spread).times(s.tSettle) : ZERO;
  for (let i = 0; i < s.prepared.amounts.length; i++) {
    const factor = direct
      ? s.zeroRates[i]!.plus(spread).times(s.times[i]!).neg().plus(settleExponent).exp()
      : spread.isZero()
        ? s.baseFactors()[i]!
        : s.baseFactors()[i]!.times(spread.times(s.taus[i]!).neg().exp());
    const pv = s.prepared.amounts[i]!.times(factor);
    factors.push(factor);
    pvs.push(pv);
    value = value.plus(pv);
    derivative = derivative.minus(s.taus[i]!.times(pv));
  }
  return { value, derivative, pvs, factors };
}

function finish(s: CurveSetup, spread: Decimal): CurveValuation {
  const { value, pvs, factors } = dirtyAtSpread(s, spread, true);
  const equivalent = solvePreparedYield(s.prepared, value);
  return {
    snapshotId: s.snapshot.id,
    curveId: s.curve.id,
    curveDate: s.snapshot.asOf,
    spread,
    curveCashFlows: s.prepared.futureFlows.map((cf, i) => ({
      paymentDate: cf.paymentDate,
      yearsFromCurveDate: s.times[i]!,
      zeroRate: s.zeroRates[i]!,
      discountFactor: factors[i]!,
      presentValue: pvs[i]!,
    })),
    valuation: equivalent.valuation,
    equivalentYieldIterations: equivalent.iterations,
  };
}

export function priceFromCurve(
  bond: Bond,
  settlement: LocalDate,
  snapshot: MarketSnapshot,
  curveId: string,
  spread: Decimal,
  context: PricingContext,
): CurveValuation {
  if (!spread.isFinite() || spread.abs().greaterThan(1)) {
    throw new EngineError('INVALID_YIELD', `Spread must be a decimal fraction within ±1 (±10,000 bp), got ${spread}`);
  }
  return finish(setup(bond, settlement, snapshot, curveId, context), spread);
}

/** Spread bounds: ±10,000 bp is far outside any real credit spread. */
const SPREAD_BOUNDS = { lower: new Decimal(-1), upper: new Decimal(1) };
const SPREAD_CHECK_TOLERANCE = new Decimal('1e-20');

export function zSpreadFromPrice(
  bond: Bond,
  settlement: LocalDate,
  pricePer100: Decimal,
  priceType: 'CLEAN' | 'DIRTY',
  snapshot: MarketSnapshot,
  curveId: string,
  context: PricingContext,
  options?: SolverOptions,
): ZSpreadSolution {
  if (!pricePer100.isFinite() || pricePer100.lessThanOrEqualTo(0)) {
    throw new EngineError('INVALID_PRICE', `Price must be positive, got ${pricePer100}`);
  }
  const s = setup(bond, settlement, snapshot, curveId, context);
  const quoted = pricePer100.times(bond.faceValue).div(100);
  const target = priceType === 'CLEAN' ? quoted.plus(s.prepared.accrued.amount) : quoted;

  const solution = solveDecreasing((x) => dirtyAtSpread(s, x), target, SPREAD_BOUNDS, ZERO, options);
  const residual = dirtyAtSpread(s, solution.root).value.minus(target).abs();
  if (residual.greaterThan(target.times(SPREAD_CHECK_TOLERANCE))) {
    throw new EngineError('SOLVER_FAILED', `No Z-spread within ±10,000 bp reproduces price ${pricePer100}`);
  }
  return { spread: solution.root, iterations: solution.iterations, curveValuation: finish(s, solution.root) };
}
