/**
 * Rounding policy, applied ONLY at the output boundary. Every intermediate value keeps
 * the full 34-digit precision.
 *
 * Reconciliation rule: clean price and accrued interest are rounded independently, and the
 * displayed dirty price is DEFINED as their sum. Rounding all three independently could
 * show e.g. 100.000001 + 1.000001 = 101.000003 vs a rounded dirty of 101.000002. With this
 * rule the identity  dirty = clean + accrued  holds exactly on screen too. The cost: the
 * displayed dirty price may differ from round(true dirty) by one unit in the last place.
 *
 * Mode: ROUND_HALF_EVEN (banker's rounding) is unbiased over many roundings.
 */
import { Decimal as DecimalLib } from 'decimal.js';
import type { Decimal } from '../core/decimal.js';
import { bondToJSON, type Bond } from '../instruments/bond.js';
import type { BondValuation } from './bond-pricer.js';

export interface RoundingPolicy {
  /** Decimal places for prices per 100 of face. */
  readonly priceDecimals: number;
  /** Decimal places for currency amounts (the currency's minor unit, 2 for INR). */
  readonly amountDecimals: number;
  /** Decimal places for yields expressed as decimals (0.0725). */
  readonly yieldDecimals: number;
  readonly riskDecimals: number;
  readonly factorDecimals: number;
}

export const DEFAULT_ROUNDING: RoundingPolicy = Object.freeze({
  priceDecimals: 6,
  amountDecimals: 2,
  yieldDecimals: 10,
  riskDecimals: 6,
  factorDecimals: 12,
});

const HALF_EVEN = DecimalLib.ROUND_HALF_EVEN;
const fixed = (value: Decimal, places: number) => value.toDecimalPlaces(places, HALF_EVEN);
const str = (value: Decimal, places: number) => fixed(value, places).toFixed(places);

export interface FormattedCashFlow {
  index: number;
  accrualStart: string;
  accrualEnd: string;
  paymentDate: string;
  yearFraction: string;
  coupon: string;
  principal: string;
  total: string;
  isStub: boolean;
  periodsFromSettlement: string;
  discountFactor: string;
  presentValue: string;
}

export interface FormattedValuation {
  bondId: string;
  currency: string;
  settlementDate: string;
  yield: string;
  compoundingFrequency: number;
  faceValue: string;
  cleanPrice: string;
  accruedInterest: string;
  dirtyPrice: string;
  cleanAmount: string;
  accruedAmount: string;
  dirtyAmount: string;
  accrual: { accrualStart: string; accrualEnd: string; daysAccrued: number; yearFraction: string };
  risk: { macaulayDuration: string; modifiedDuration: string; convexity: string; dv01: string };
  /** Omitted when formatted with { cashFlows: false } (batch SUMMARY detail). */
  cashFlows?: FormattedCashFlow[];
  bond: Record<string, unknown>;
  rounding: RoundingPolicy & { mode: 'HALF_EVEN'; reconciliation: 'dirty = clean + accrued (after rounding)' };
}

export function formatValuation(
  valuation: BondValuation,
  bond: Bond,
  policy: RoundingPolicy = DEFAULT_ROUNDING,
  options: { cashFlows: boolean } = { cashFlows: true },
): FormattedValuation {
  const { priceDecimals: p, amountDecimals: a, yieldDecimals: y, riskDecimals: r, factorDecimals: f } = policy;

  const cleanPrice = fixed(valuation.cleanPrice, p);
  const accruedInterest = fixed(valuation.accruedInterest, p);
  const cleanAmount = fixed(valuation.cleanAmount, a);
  const accruedAmount = fixed(valuation.accruedAmount, a);

  return {
    bondId: valuation.bondId,
    currency: valuation.currency,
    settlementDate: valuation.settlementDate.toString(),
    yield: str(valuation.yield, y),
    compoundingFrequency: valuation.compoundingFrequency,
    faceValue: valuation.faceValue.toString(),
    cleanPrice: cleanPrice.toFixed(p),
    accruedInterest: accruedInterest.toFixed(p),
    dirtyPrice: cleanPrice.plus(accruedInterest).toFixed(p),
    cleanAmount: cleanAmount.toFixed(a),
    accruedAmount: accruedAmount.toFixed(a),
    dirtyAmount: cleanAmount.plus(accruedAmount).toFixed(a),
    accrual: {
      accrualStart: valuation.accrual.accrualStart.toString(),
      accrualEnd: valuation.accrual.accrualEnd.toString(),
      daysAccrued: valuation.accrual.daysAccrued,
      yearFraction: str(valuation.accrual.yearFraction, f),
    },
    risk: {
      macaulayDuration: str(valuation.risk.macaulayDuration, r),
      modifiedDuration: str(valuation.risk.modifiedDuration, r),
      convexity: str(valuation.risk.convexity, r),
      dv01: str(valuation.risk.dv01, r),
    },
    cashFlows: !options.cashFlows ? undefined : valuation.cashFlows.map((cf) => {
      const coupon = fixed(cf.coupon, a);
      const principal = fixed(cf.principal, a);
      return {
        index: cf.index,
        accrualStart: cf.accrualStart.toString(),
        accrualEnd: cf.accrualEnd.toString(),
        paymentDate: cf.paymentDate.toString(),
        yearFraction: str(cf.yearFraction, f),
        coupon: coupon.toFixed(a),
        principal: principal.toFixed(a),
        total: coupon.plus(principal).toFixed(a),
        isStub: cf.isStub,
        periodsFromSettlement: str(cf.periodsFromSettlement, f),
        discountFactor: str(cf.discountFactor, f),
        presentValue: str(cf.presentValue, p),
      };
    }),
    bond: bondToJSON(bond),
    rounding: { ...policy, mode: 'HALF_EVEN', reconciliation: 'dirty = clean + accrued (after rounding)' },
  };
}
