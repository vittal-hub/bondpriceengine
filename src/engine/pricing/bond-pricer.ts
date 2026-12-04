/**
 * Bond valuation. This module only orchestrates; each calculation lives in its own module:
 *
 *   schedule-generator → accrued → period-time → discount/present-value → risk
 *
 * Dirty price = PV of all cash flows whose accrual period ends after settlement.
 * Clean price = dirty price − accrued interest.
 * Prices are quoted per 100 of face; amounts are for the bond's face value.
 *
 * prepareBond() does all the yield-independent work once (schedule, future flows,
 * period offsets, accrued interest), so the yield solver only re-runs the discounting.
 */
import { Decimal, HUNDRED, type DecimalInput, toDecimal } from '../core/decimal.js';
import { EngineError } from '../core/errors.js';
import type { LocalDate } from '../core/local-date.js';
import type { CouponFrequency } from '../core/types.js';
import type { HolidayCalendar } from '../conventions/calendar.js';
import type { Bond } from '../instruments/bond.js';
import { generateSchedule, type CashFlow, type Schedule } from '../schedule/schedule-generator.js';
import { accruedInterest, type AccruedInterest } from './accrued.js';
import { gridPosition } from './period-time.js';
import { presentValueAtYield, priceAndSlopeAtYield, timedCashFlows, type TimedCashFlows } from './present-value.js';
import { riskMeasures, type RiskMeasures } from './risk.js';
import { solveDecreasing, yieldBounds, type SolverOptions } from './yield-solver.js';

export interface PricingContext {
  readonly calendar: HolidayCalendar;
  /** A previously generated schedule for this bond (e.g. from a cache). */
  readonly schedule?: Schedule;
}

export interface PreparedBond extends TimedCashFlows {
  readonly bond: Bond;
  readonly settlementDate: LocalDate;
  readonly schedule: Schedule;
  /** Cash flows whose accrual period ends after settlement. */
  readonly futureFlows: readonly CashFlow[];
  /** Years from settlement to each flow (periods / frequency), precomputed. */
  readonly years: readonly Decimal[];
  readonly accrued: AccruedInterest;
}

export interface DiscountedCashFlow extends CashFlow {
  readonly periodsFromSettlement: Decimal;
  readonly yearsFromSettlement: Decimal;
  readonly discountFactor: Decimal;
  readonly presentValue: Decimal;
}

export interface BondValuation {
  readonly bondId: string;
  readonly currency: string;
  readonly settlementDate: LocalDate;
  /** Annual yield, compounded `compoundingFrequency` times a year. */
  readonly yield: Decimal;
  readonly compoundingFrequency: CouponFrequency;
  readonly faceValue: Decimal;
  /** Per 100 of face. */
  readonly dirtyPrice: Decimal;
  readonly cleanPrice: Decimal;
  readonly accruedInterest: Decimal;
  /** For the bond's face value, in currency. */
  readonly dirtyAmount: Decimal;
  readonly cleanAmount: Decimal;
  readonly accruedAmount: Decimal;
  readonly risk: RiskMeasures;
  readonly accrual: AccruedInterest;
  readonly cashFlows: readonly DiscountedCashFlow[];
}

export type PriceType = 'CLEAN' | 'DIRTY';

export interface YieldSolution {
  readonly yield: Decimal;
  readonly iterations: number;
  readonly valuation: BondValuation;
}

export function prepareBond(bond: Bond, settlementDate: LocalDate, context: PricingContext): PreparedBond {
  if (context.schedule && context.schedule.bondId !== bond.id) {
    throw new EngineError('INVALID_SETTLEMENT', `Supplied schedule is for ${context.schedule.bondId}, not ${bond.id}`);
  }
  const schedule = context.schedule ?? generateSchedule(bond, context.calendar);
  if (settlementDate.isBefore(bond.issueDate)) {
    throw new EngineError('INVALID_SETTLEMENT', `Settlement ${settlementDate} is before issue date ${bond.issueDate}`);
  }
  const accrued = accruedInterest(bond, schedule, settlementDate); // also rejects settlement >= maturity

  const futureFlows = schedule.cashFlows.filter((cf) => cf.accrualEnd.isAfter(settlementDate));
  // Absolute positions on the grid are exact integers at coupon dates, so the steps
  // between consecutive flows are exact too (1 for every regular period).
  const start = gridPosition(schedule.grid, settlementDate);
  const positions = futureFlows.map((cf) => gridPosition(schedule.grid, cf.accrualEnd));
  const periods = positions.map((position) => position.minus(start));
  const steps = positions.map((position, i) => position.minus(i === 0 ? start : positions[i - 1]!));
  return {
    bond,
    settlementDate,
    schedule,
    futureFlows,
    ...timedCashFlows(futureFlows.map((cf) => cf.total), periods, steps),
    years: periods.map((t) => t.div(bond.frequency)),
    accrued,
  };
}

/** Values a prepared bond at an annual yield compounded at the bond's frequency. */
export function valueAtYield(prepared: PreparedBond, annualYieldInput: DecimalInput): BondValuation {
  const { bond } = prepared;
  const annualYield = toDecimal(annualYieldInput, 'yield');
  const pv = presentValueAtYield(prepared, annualYield, bond.frequency);

  const toPer100 = (amount: Decimal) => amount.div(bond.faceValue).times(HUNDRED);
  const dirtyAmount = pv.presentValue;
  const accruedAmount = prepared.accrued.amount;
  const cleanAmount = dirtyAmount.minus(accruedAmount);
  const dirtyPrice = toPer100(dirtyAmount);

  const cashFlows = prepared.futureFlows.map(
    (cf, i): DiscountedCashFlow => ({
      ...cf,
      periodsFromSettlement: prepared.periods[i]!,
      yearsFromSettlement: prepared.years[i]!,
      discountFactor: pv.discountFactors[i]!,
      presentValue: pv.presentValues[i]!,
    }),
  );

  return {
    bondId: bond.id,
    currency: bond.currency,
    settlementDate: prepared.settlementDate,
    yield: annualYield,
    compoundingFrequency: bond.frequency,
    faceValue: bond.faceValue,
    dirtyPrice,
    cleanPrice: toPer100(cleanAmount),
    accruedInterest: toPer100(accruedAmount),
    dirtyAmount,
    cleanAmount,
    accruedAmount,
    risk: riskMeasures(pv, bond.frequency, dirtyPrice),
    accrual: prepared.accrued,
    cashFlows,
  };
}

export function priceFromYield(
  bond: Bond,
  settlementDate: LocalDate,
  annualYield: DecimalInput,
  context: PricingContext,
): BondValuation {
  return valueAtYield(prepareBond(bond, settlementDate, context), annualYield);
}

/** A solved yield must reprice the target to within this relative error. */
const YIELD_CHECK_TOLERANCE = new Decimal('1e-20');

/**
 * Classic approximate-YTM formula, used only as the solver's starting point:
 *   y0 = (annual coupon + (redemption − price) / years) / ((redemption + price) / 2)
 * Needs no powers, and is usually within a few tens of basis points of the true yield,
 * which lets Newton converge in ~4 evaluations.
 */
function approximateYield(prepared: PreparedBond, targetDirty: Decimal): Decimal {
  const { bond } = prepared;
  const lastFlow = prepared.futureFlows[prepared.futureFlows.length - 1]!;
  const years = prepared.periods[prepared.periods.length - 1]!.div(bond.frequency);
  const annualCoupon = bond.kind === 'FIXED_RATE' ? bond.faceValue.times(bond.couponRate) : new Decimal(0);
  const guess = annualCoupon
    .plus(lastFlow.principal.minus(targetDirty).div(years))
    .div(lastFlow.principal.plus(targetDirty).div(2));
  // Keep the guess inside the domain (−f, ∞) with a margin; the solver copes with the rest.
  return Decimal.max(guess, new Decimal(-0.9 * bond.frequency));
}

/** Yield to maturity implied by a clean or dirty price quoted per 100 of face. */
export function yieldFromPrice(
  bond: Bond,
  settlementDate: LocalDate,
  pricePer100Input: DecimalInput,
  priceType: PriceType,
  context: PricingContext,
  solverOptions?: SolverOptions,
): YieldSolution {
  const pricePer100 = toDecimal(pricePer100Input, 'price');
  if (pricePer100.lessThanOrEqualTo(0)) {
    throw new EngineError('INVALID_PRICE', `Price must be positive, got ${pricePer100}`);
  }
  const prepared = prepareBond(bond, settlementDate, context);
  const quoted = pricePer100.times(bond.faceValue).div(HUNDRED);
  const targetDirty = priceType === 'CLEAN' ? quoted.plus(prepared.accrued.amount) : quoted;
  return solvePreparedYield(prepared, targetDirty, solverOptions);
}

/** Yield that reproduces a target dirty amount (in currency, for the bond's face value). */
export function solvePreparedYield(
  prepared: PreparedBond,
  targetDirty: Decimal,
  solverOptions?: SolverOptions,
): YieldSolution {
  const { bond } = prepared;
  const priceAt = (y: Decimal) => priceAndSlopeAtYield(prepared, y, bond.frequency);
  const solution = solveDecreasing(
    priceAt,
    targetDirty,
    yieldBounds(bond.frequency),
    approximateYield(prepared, targetDirty),
    solverOptions,
  );

  // Independent check of the solver's answer, using the valuation we return anyway.
  const valuation = valueAtYield(prepared, solution.root);
  const residual = valuation.dirtyAmount.minus(targetDirty).abs();
  if (residual.greaterThan(targetDirty.times(YIELD_CHECK_TOLERANCE))) {
    throw new EngineError('SOLVER_FAILED', `Solved yield reprices with residual ${residual.toExponential(3)}`);
  }
  return { yield: solution.root, iterations: solution.iterations, valuation };
}
