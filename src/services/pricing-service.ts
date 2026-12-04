/**
 * Application service for pricing requests: resolves references (stored bonds, market
 * snapshots), runs the pricing core, and wraps results with audit metadata.
 *
 * Response = { result, metadata }. `result` is fully deterministic: the same inputs and
 * snapshot always give a byte-identical result and the same `metadata.inputHash`.
 * Only `metadata.pricedAt` and timing fields vary between calls.
 */
import {
  bondToJSON,
  createBond,
  Decimal,
  formatValuation,
  generateSchedule,
  LocalDate,
  yieldFromPrice,
  zSpreadFromPrice,
  type BondInput,
  type FormattedValuation,
  type MarketSnapshotInput,
} from '../engine/index.js';
import type { Repositories, StoredBond, PricingRecord } from '../infra/repositories/types.js';
import { ENGINE_VERSION } from '../version.js';
import type { BatchService } from './batch-service.js';
import type { CalendarRegistry } from './calendar-registry.js';
import { hashOf } from './canonical.js';
import { PricingItemError, ServiceError, toErrorBody } from './errors.js';
import type { MarketDataMetadata, MarketDataService } from './market-data-service.js';
import { resolveRounding } from './pricing-core.js';
import type { ScheduleCache } from './schedule-cache.js';
import type {
  BatchItemResult,
  BondReference,
  CashFlowRequest,
  PriceOutput,
  PriceRequest,
  ResolvedPriceItem,
  ResultDetail,
  SpreadRequest,
  YieldRequest,
} from './types.js';

export interface Metadata {
  engineVersion: string;
  inputHash: string;
  marketData: MarketDataMetadata | null;
  pricedAt: string;
  computeMicros: number;
  scheduleCache?: 'HIT' | 'MISS';
}

export interface Envelope<T> {
  result: T;
  metadata: Metadata;
}

export interface PricingServiceDeps {
  readonly repos: Repositories;
  readonly marketData: MarketDataService;
  readonly calendars: CalendarRegistry;
  readonly scheduleCache: ScheduleCache;
  readonly batch: BatchService;
  readonly maxBatchSize: number;
  readonly clock?: () => Date;
  readonly onBackgroundError?: (error: unknown) => void;
}

export class PricingService {
  private readonly clock: () => Date;

  constructor(private readonly deps: PricingServiceDeps) {
    this.clock = deps.clock ?? (() => new Date());
  }

  // ---- term sheets -------------------------------------------------------------------

  async registerBond(input: BondInput): Promise<{ created: boolean; bond: StoredBond }> {
    const payload = normalise(input);
    const stored: StoredBond = { id: payload.id, contentHash: hashOf(payload), createdAt: this.clock().toISOString(), payload };
    const result = await this.deps.repos.bonds.insert(stored);
    if (result.status === 'CONFLICT') {
      throw new ServiceError('CONFLICT', 409, `Bond '${payload.id}' already exists with a different term sheet`, { bondId: payload.id });
    }
    return { created: result.status === 'CREATED', bond: result.record };
  }

  async getBond(id: string): Promise<StoredBond> {
    const bond = await this.deps.repos.bonds.get(id);
    if (!bond) throw new ServiceError('NOT_FOUND', 404, `Bond '${id}' not found`, { bondId: id });
    return bond;
  }

  listBonds(limit: number): Promise<StoredBond[]> {
    return this.deps.repos.bonds.list(limit);
  }

  history(limit: number): Promise<PricingRecord[]> {
    return this.deps.repos.history.list(limit);
  }

  // ---- pricing -----------------------------------------------------------------------

  async price(request: PriceRequest): Promise<Envelope<PriceOutput>> {
    const { item, marketData, snapshotPayload } = await this.resolve(request, 0);
    const priced = await this.deps.batch.runOne(
      item,
      marketData && snapshotPayload ? { hash: marketData.contentHash, payload: snapshotPayload } : null,
    );
    if (priced.status === 'ERROR') throw new PricingItemError(priced.error);
    const { result: output, timing } = priced;
    const metadata = {
      ...this.metadata(hashOf({ type: 'PRICE', ...hashableItem(item), snapshotId: marketData?.snapshotId ?? null }), marketData, timing.computeMicros),
      scheduleCache: timing.scheduleCache,
    };
    this.record({
      requestType: 'PRICE',
      bondId: item.bond.id,
      method: item.pricing.method,
      settlementDate: item.settlementDate,
      cleanPrice: output.valuation.cleanPrice,
      dirtyPrice: output.valuation.dirtyPrice,
      yield: output.valuation.yield,
      snapshotId: marketData?.snapshotId ?? null,
      itemCount: 1,
      failedCount: 0,
      inputHash: metadata.inputHash,
      computeMicros: timing.computeMicros,
      pricedAt: metadata.pricedAt,
    });
    return { result: output, metadata };
  }

  async yield(request: YieldRequest): Promise<Envelope<{ yield: string; iterations: number; valuation: FormattedValuation }>> {
    const started = process.hrtime.bigint();
    const bond = createBond(await this.resolveBond(request));
    const rounding = resolveRounding(request.rounding);
    const calendar = this.deps.calendars.get(bond.calendarId);
    const solution = yieldFromPrice(bond, LocalDate.parse(request.settlementDate), request.price, request.priceType, { calendar });
    const valuation = formatValuation(solution.valuation, bond, rounding);
    const micros = elapsedMicros(started);
    const metadata = this.metadata(
      hashOf({ type: 'YIELD', engineVersion: ENGINE_VERSION, bond: bondToJSON(bond), settlementDate: request.settlementDate, price: String(request.price), priceType: request.priceType, rounding }),
      null,
      micros,
    );
    this.record(historyFor('YIELD', bond.id, 'PRICE_TO_YIELD', request.settlementDate, valuation, null, metadata));
    return { result: { yield: valuation.yield, iterations: solution.iterations, valuation }, metadata };
  }

  async spread(request: SpreadRequest): Promise<Envelope<{ zSpreadBps: string; iterations: number; valuation: FormattedValuation }>> {
    const started = process.hrtime.bigint();
    const bond = createBond(await this.resolveBond(request));
    const rounding = resolveRounding(request.rounding);
    const calendar = this.deps.calendars.get(bond.calendarId);
    const resolved = await this.deps.marketData.resolveForPricing(request.snapshotId, request.settlementDate, request.allowStaleMarketData);
    const price = new Decimal(String(request.price));
    const solution = zSpreadFromPrice(bond, LocalDate.parse(request.settlementDate), price, request.priceType, resolved.snapshot, request.curveId, { calendar });
    const valuation = formatValuation(solution.curveValuation.valuation, bond, rounding);
    const micros = elapsedMicros(started);
    const metadata = this.metadata(
      hashOf({ type: 'SPREAD', engineVersion: ENGINE_VERSION, bond: bondToJSON(bond), settlementDate: request.settlementDate, price: price.toString(), priceType: request.priceType, curveId: request.curveId, snapshotHash: resolved.metadata.contentHash, rounding }),
      resolved.metadata,
      micros,
    );
    this.record(historyFor('SPREAD', bond.id, 'PRICE_TO_ZSPREAD', request.settlementDate, valuation, resolved.metadata.snapshotId, metadata));
    // A yield shown to n decimals (as a fraction) is shown to n − 4 decimals in basis points.
    const zSpreadBps = solution.spread.times(10_000).toFixed(Math.max(0, rounding.yieldDecimals - 4));
    return { result: { zSpreadBps, iterations: solution.iterations, valuation }, metadata };
  }

  async cashflows(request: CashFlowRequest) {
    const bond = createBond(await this.resolveBond(request));
    const schedule = generateSchedule(bond, this.deps.calendars.get(bond.calendarId));
    const settlement = request.settlementDate ? LocalDate.parse(request.settlementDate) : null;
    return {
      bond: bondToJSON(bond),
      cashFlows: schedule.cashFlows.map((cf) => ({
        index: cf.index,
        accrualStart: cf.accrualStart.toString(),
        accrualEnd: cf.accrualEnd.toString(),
        paymentDate: cf.paymentDate.toString(),
        yearFraction: cf.yearFraction.toFixed(12),
        coupon: cf.coupon.toFixed(6),
        principal: cf.principal.toFixed(6),
        total: cf.total.toFixed(6),
        isStub: cf.isStub,
        status: settlement ? (cf.accrualEnd.isAfter(settlement) ? 'FUTURE' : 'PAST') : null,
      })),
    };
  }

  // ---- batch -------------------------------------------------------------------------

  async batch(items: readonly PriceRequest[], detail: ResultDetail = 'FULL') {
    if (items.length === 0) throw new ServiceError('VALIDATION_ERROR', 400, 'A batch needs at least one item');
    if (items.length > this.deps.maxBatchSize) {
      throw new ServiceError('BATCH_TOO_LARGE', 413, `Batch of ${items.length} exceeds the limit of ${this.deps.maxBatchSize}`, {
        maxBatchSize: this.deps.maxBatchSize,
      });
    }
    const started = process.hrtime.bigint();

    // Resolve every item independently; a resolution failure fails only that item.
    const resolved: ResolvedPriceItem[] = [];
    const failures: BatchItemResult[] = [];
    const snapshots = new Map<string, MarketSnapshotInput>();
    await Promise.all(
      items.map(async (request, index) => {
        try {
          const { item, snapshotPayload, marketData } = await this.resolve(request, index, detail);
          if (snapshotPayload && marketData) snapshots.set(marketData.contentHash, snapshotPayload);
          resolved.push(item);
        } catch (error) {
          failures.push({ index, ...(request?.requestId === undefined ? {} : { requestId: request.requestId }), status: 'ERROR', error: toErrorBody(error) });
        }
      }),
    );
    resolved.sort((a, b) => a.index - b.index);

    const priced = await this.deps.batch.run(resolved, snapshots);
    const results: BatchItemResult[] = new Array(items.length);
    for (const r of [...priced, ...failures]) results[r.index] = r;

    const failed = results.filter((r) => r.status === 'ERROR').length;
    const durationMicros = elapsedMicros(started);
    const metadata = this.metadata(hashOf({ type: 'BATCH', items: resolved.map(hashableItem), failedIndexes: failures.map((f) => f.index) }), null, durationMicros);
    this.record({
      requestType: 'BATCH', bondId: null, method: 'MIXED', settlementDate: null, cleanPrice: null, dirtyPrice: null, yield: null,
      snapshotId: null, itemCount: items.length, failedCount: failed, inputHash: metadata.inputHash, computeMicros: durationMicros, pricedAt: metadata.pricedAt,
    });
    return {
      summary: { total: items.length, succeeded: items.length - failed, failed, durationMicros, workerThreads: this.deps.batch.threads },
      results,
      metadata,
    };
  }

  // ---- helpers -----------------------------------------------------------------------

  /** Resolves an inline term sheet or a stored bond id to a normalised term sheet. */
  async resolveBond(ref: BondReference): Promise<BondInput> {
    const hasInline = ref.bond !== undefined;
    const hasId = ref.bondId !== undefined;
    if (hasInline === hasId) {
      throw new ServiceError('VALIDATION_ERROR', 400, 'Provide exactly one of "bond" (inline term sheet) or "bondId" (stored term sheet)');
    }
    if (hasInline) return normalise(ref.bond!);
    const stored = await this.deps.repos.bonds.get(ref.bondId!);
    if (!stored) throw new ServiceError('VALIDATION_ERROR', 422, `Bond '${ref.bondId}' is not registered`, { bondId: ref.bondId });
    return stored.payload;
  }

  private async resolve(request: PriceRequest, index: number, detail: ResultDetail = 'FULL') {
    if (typeof request !== 'object' || request === null) throw new ServiceError('VALIDATION_ERROR', 400, 'Each item must be an object');
    const bond = await this.resolveBond(request);
    const rounding = resolveRounding(request.rounding);
    const base = { index, ...(request.requestId === undefined ? {} : { requestId: request.requestId }), bond, settlementDate: request.settlementDate, rounding, detail };
    const pricing = request.pricing;
    if (pricing?.method === 'YIELD') {
      return { item: { ...base, pricing: { method: 'YIELD' as const, yield: pricing.yield } }, marketData: null, snapshotPayload: null };
    }
    if (pricing?.method === 'CURVE') {
      const resolved = await this.deps.marketData.resolveForPricing(pricing.snapshotId, request.settlementDate, request.allowStaleMarketData);
      const item: ResolvedPriceItem = {
        ...base,
        pricing: { method: 'CURVE', snapshotHash: resolved.metadata.contentHash, curveId: pricing.curveId, spreadBps: pricing.spreadBps ?? 0 },
      };
      return { item, marketData: resolved.metadata, snapshotPayload: resolved.stored.payload };
    }
    throw new ServiceError('VALIDATION_ERROR', 400, 'pricing.method must be YIELD or CURVE');
  }

  private metadata(inputHash: string, marketData: MarketDataMetadata | null, computeMicros: number): Metadata {
    return { engineVersion: ENGINE_VERSION, inputHash, marketData, pricedAt: this.clock().toISOString(), computeMicros };
  }

  /** History is best-effort: a storage failure must never fail or delay a pricing response. */
  private record(record: PricingRecord): void {
    this.deps.repos.history.append(record).catch((error) => this.deps.onBackgroundError?.(error));
  }
}

function normalise(input: BondInput): BondInput {
  return bondToJSON(createBond(input)) as unknown as BondInput;
}

function hashableItem(item: ResolvedPriceItem) {
  const pricing =
    item.pricing.method === 'YIELD'
      ? { method: 'YIELD', yield: new Decimal(String(item.pricing.yield)).toString() }
      : { ...item.pricing, spreadBps: new Decimal(String(item.pricing.spreadBps)).toString() };
  return { engineVersion: ENGINE_VERSION, bond: item.bond, settlementDate: item.settlementDate, pricing, rounding: item.rounding, detail: item.detail };
}

function historyFor(
  requestType: PricingRecord['requestType'],
  bondId: string,
  method: string,
  settlementDate: string,
  v: FormattedValuation,
  snapshotId: string | null,
  metadata: Metadata,
): PricingRecord {
  return {
    requestType, bondId, method, settlementDate, cleanPrice: v.cleanPrice, dirtyPrice: v.dirtyPrice, yield: v.yield, snapshotId,
    itemCount: 1, failedCount: 0, inputHash: metadata.inputHash, computeMicros: metadata.computeMicros, pricedAt: metadata.pricedAt,
  };
}

function elapsedMicros(started: bigint): number {
  return Number((process.hrtime.bigint() - started) / 1000n);
}
