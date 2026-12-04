/**
 * Public API of the pricing engine.
 *
 * The engine is a pure library: no I/O, no clock, no randomness, no global mutable
 * state. Its only runtime dependency is decimal.js. (tests/invariants/architecture.test.ts
 * enforces this.) The API, CLI and benchmarks all consume it through this file.
 */
export { Decimal, toDecimal, type DecimalInput } from './core/decimal.js';
export { EngineError, type EngineErrorCode } from './core/errors.js';
export { LocalDate, isLeapYear, daysInMonth } from './core/local-date.js';
export { COUPON_FREQUENCIES, type CouponFrequency, type Period } from './core/types.js';

export { getDayCounter, isDayCountId, DAY_COUNT_IDS } from './conventions/daycount/registry.js';
export type { DayCountId, DayCounter, AccrualReference } from './conventions/daycount/types.js';
export {
  WeekendHolidayCalendar,
  NULL_CALENDAR,
  WEEKENDS_ONLY_CALENDAR,
  type HolidayCalendar,
} from './conventions/calendar.js';
export {
  adjustDate,
  BUSINESS_DAY_CONVENTIONS,
  isBusinessDayConvention,
  type BusinessDayConvention,
} from './conventions/business-day.js';

export {
  createBond,
  assertValidBond,
  bondIssues,
  bondToJSON,
  STUB_TYPES,
  ACCRUAL_ADJUSTMENTS,
  MAX_TENOR_YEARS,
  type Bond,
  type BondInput,
  type FixedRateBond,
  type ZeroCouponBond,
  type StubType,
  type AccrualAdjustment,
  type TermSheetIssue,
} from './instruments/bond.js';

export { generateSchedule, type CashFlow, type Schedule } from './schedule/schedule-generator.js';

export { accruedInterest, type AccruedInterest } from './pricing/accrued.js';
export { periodicDiscountBase, discountFactors } from './pricing/discount.js';
export { gridPosition } from './pricing/period-time.js';
export {
  presentValueAtYield,
  priceAndSlopeAtYield,
  timedCashFlows,
  type PresentValueResult,
  type TimedCashFlows,
} from './pricing/present-value.js';
export { riskMeasures, type RiskMeasures } from './pricing/risk.js';
export {
  solveDecreasing,
  yieldBounds,
  DEFAULT_SOLVER_OPTIONS,
  type SolverBounds,
  type SolverOptions,
  type SolverResult,
} from './pricing/yield-solver.js';
export {
  prepareBond,
  valueAtYield,
  priceFromYield,
  yieldFromPrice,
  type PricingContext,
  type PreparedBond,
  type BondValuation,
  type DiscountedCashFlow,
  type PriceType,
  type YieldSolution,
} from './pricing/bond-pricer.js';
export {
  formatValuation,
  DEFAULT_ROUNDING,
  type RoundingPolicy,
  type FormattedValuation,
  type FormattedCashFlow,
} from './pricing/rounding.js';

export {
  createZeroCurve,
  zeroRateAt,
  curveDiscountFactor,
  zeroCurveToJSON,
  type ZeroCurve,
  type ZeroCurveInput,
  type CurvePillar,
} from './market/zero-curve.js';
export {
  createMarketSnapshot,
  getCurve,
  marketSnapshotToJSON,
  MARKET_DATA_SOURCES,
  type MarketSnapshot,
  type MarketSnapshotInput,
  type MarketDataSource,
} from './market/snapshot.js';
export {
  priceFromCurve,
  zSpreadFromPrice,
  type CurveValuation,
  type CurveCashFlow,
  type ZSpreadSolution,
} from './pricing/curve-pricer.js';
export { solvePreparedYield } from './pricing/bond-pricer.js';
export {
  arcElasticity,
  clearingPrice,
  createDemandModel,
  demandAt,
  demandYieldSensitivity,
  estimateConstantElasticity,
  parseObservations,
  tCritical975,
  MAX_OBSERVATIONS,
  type ConstantElasticityDemand,
  type DemandObservation,
  type ElasticityEstimate,
} from './elasticity/demand.js';
