/**
 * Request and result shapes shared by the API, CLI, services and worker threads.
 * Everything here is plain JSON (strings for numbers and dates) so it can cross a
 * worker-thread or HTTP boundary unchanged.
 */
import type { BondInput, FormattedValuation, RoundingPolicy } from '../engine/index.js';
import type { ErrorBody } from './errors.js';

export type NumericInput = string | number;

/** Either an inline term sheet or the id of a stored one. */
export interface BondReference {
  bond?: BondInput;
  bondId?: string;
}

export type PricingMethod =
  | { method: 'YIELD'; yield: NumericInput }
  | { method: 'CURVE'; snapshotId: string; curveId: string; spreadBps?: NumericInput };

export interface PriceRequest extends BondReference {
  /** Client correlation id, echoed back (useful in batches). */
  requestId?: string;
  settlementDate: string;
  pricing: PricingMethod;
  rounding?: Partial<RoundingPolicy>;
  /** Explicitly accept market data older than the configured maximum age. */
  allowStaleMarketData?: boolean;
}

export interface YieldRequest extends BondReference {
  settlementDate: string;
  price: NumericInput;
  priceType: 'CLEAN' | 'DIRTY';
  rounding?: Partial<RoundingPolicy>;
}

export interface SpreadRequest extends YieldRequest {
  snapshotId: string;
  curveId: string;
  allowStaleMarketData?: boolean;
}

export interface CashFlowRequest extends BondReference {
  settlementDate?: string;
}

/** A price request with every reference resolved: what the pricing core actually executes. */
export interface ResolvedPriceItem {
  index: number;
  requestId?: string;
  bond: BondInput;
  settlementDate: string;
  pricing: { method: 'YIELD'; yield: NumericInput } | { method: 'CURVE'; snapshotHash: string; curveId: string; spreadBps: NumericInput };
  rounding: RoundingPolicy;
  /** FULL includes every cash flow; SUMMARY returns prices, yield and risk only. */
  detail: ResultDetail;
}

export type ResultDetail = 'FULL' | 'SUMMARY';

export interface CurveDetails {
  snapshotId: string;
  curveId: string;
  curveDate: string;
  spreadBps: string;
  cashFlows?: { paymentDate: string; yearsFromCurveDate: string; zeroRate: string; discountFactor: string; presentValue: string }[];
}

/** Deterministic: identical inputs always give an identical PriceOutput. */
export interface PriceOutput {
  valuation: FormattedValuation;
  curve: CurveDetails | null;
}

/** Varies between identical calls, so kept apart from the deterministic result. */
export interface PriceTiming {
  scheduleCache: 'HIT' | 'MISS';
  computeMicros: number;
}

export type BatchItemResult =
  | { index: number; requestId?: string; status: 'OK'; result: PriceOutput; timing: PriceTiming }
  | { index: number; requestId?: string; status: 'ERROR'; error: ErrorBody };
