/**
 * Executes resolved price requests. This is the ONLY code path that prices: the API's
 * single-price endpoint, the inline batch path and every worker thread all call
 * executePriceItem(), so a batch item is guaranteed to equal the same request priced alone.
 *
 * Inputs are plain JSON; dependencies (calendars, parsed snapshots, schedule cache) are
 * passed in, so the same function runs on the main thread and inside workers.
 */
import {
  bondToJSON,
  createBond,
  Decimal,
  DEFAULT_ROUNDING,
  formatValuation,
  generateSchedule,
  LocalDate,
  priceFromCurve,
  priceFromYield,
  type MarketSnapshot,
  type RoundingPolicy,
} from '../engine/index.js';
import { hashOf } from './canonical.js';
import type { CalendarRegistry } from './calendar-registry.js';
import { ServiceError, toErrorBody } from './errors.js';
import type { ScheduleCache } from './schedule-cache.js';
import type { BatchItemResult, PriceOutput, PriceTiming, ResolvedPriceItem } from './types.js';

export interface CoreDependencies {
  readonly calendars: CalendarRegistry;
  readonly scheduleCache: ScheduleCache;
  /** Parsed snapshot by content hash. */
  readonly snapshotByHash: (hash: string) => MarketSnapshot;
}

const ROUNDING_KEYS = Object.keys(DEFAULT_ROUNDING) as (keyof RoundingPolicy)[];

export function resolveRounding(overrides: Partial<RoundingPolicy> | undefined): RoundingPolicy {
  const policy = { ...DEFAULT_ROUNDING, ...overrides };
  for (const key of ROUNDING_KEYS) {
    const value = policy[key];
    if (!Number.isInteger(value) || value < 0 || value > 30) {
      throw new ServiceError('VALIDATION_ERROR', 400, `rounding.${key} must be an integer between 0 and 30`);
    }
  }
  return policy;
}

export function executePriceItem(item: ResolvedPriceItem, deps: CoreDependencies): { result: PriceOutput; timing: PriceTiming } {
  const started = process.hrtime.bigint();
  const bond = createBond(item.bond);
  const calendar = deps.calendars.get(bond.calendarId);
  const cacheKey = hashOf(bondToJSON(bond));
  const { schedule, hit } = deps.scheduleCache.getOrCreate(cacheKey, () => generateSchedule(bond, calendar));
  const settlement = LocalDate.parse(item.settlementDate);
  const context = { calendar, schedule };

  const full = item.detail === 'FULL';
  let output: PriceOutput;
  if (item.pricing.method === 'YIELD') {
    const valuation = priceFromYield(bond, settlement, item.pricing.yield, context);
    output = { valuation: formatValuation(valuation, bond, item.rounding, { cashFlows: full }), curve: null };
  } else {
    const snapshot = deps.snapshotByHash(item.pricing.snapshotHash);
    const spreadBps = new Decimal(item.pricing.spreadBps);
    const result = priceFromCurve(bond, settlement, snapshot, item.pricing.curveId, spreadBps.div(10_000), context);
    const f = item.rounding.factorDecimals;
    output = {
      valuation: formatValuation(result.valuation, bond, item.rounding, { cashFlows: full }),
      curve: {
        snapshotId: result.snapshotId,
        curveId: result.curveId,
        curveDate: result.curveDate.toString(),
        spreadBps: spreadBps.toString(),
        cashFlows: !full ? undefined : result.curveCashFlows.map((cf) => ({
          paymentDate: cf.paymentDate.toString(),
          yearsFromCurveDate: cf.yearsFromCurveDate.toFixed(f),
          zeroRate: cf.zeroRate.toFixed(f),
          discountFactor: cf.discountFactor.toFixed(f),
          presentValue: cf.presentValue.toFixed(item.rounding.priceDecimals),
        })),
      },
    };
  }
  return {
    result: output,
    timing: { scheduleCache: hit ? 'HIT' : 'MISS', computeMicros: Number((process.hrtime.bigint() - started) / 1000n) },
  };
}

/** Prices many items, isolating failures: one bad item never affects the others. */
export function executeBatchItems(items: readonly ResolvedPriceItem[], deps: CoreDependencies): BatchItemResult[] {
  return items.map((item): BatchItemResult => {
    const base = item.requestId === undefined ? { index: item.index } : { index: item.index, requestId: item.requestId };
    try {
      return { ...base, status: 'OK', ...executePriceItem(item, deps) };
    } catch (error) {
      return { ...base, status: 'ERROR', error: toErrorBody(error) };
    }
  });
}
