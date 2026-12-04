/** Response shapes of the engine API (see docs/API.md). Numbers arrive as strings. */

export interface BondInput {
  kind: 'FIXED_RATE' | 'ZERO_COUPON';
  id: string;
  currency: string;
  faceValue: string;
  couponRate?: string;
  issueDate: string;
  maturityDate: string;
  frequency: number;
  dayCount: string;
  businessDayConvention: string;
  maturityBusinessDayConvention?: string;
  calendarId: string;
  endOfMonth?: boolean;
  stub?: string;
  firstCouponDate?: string | null;
  accrualAdjustment?: string;
  redemptionPercent?: string;
}

export interface CashFlow {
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

export interface Valuation {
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
  cashFlows: CashFlow[];
  bond: BondInput;
}

export interface CurveDetails {
  snapshotId: string;
  curveId: string;
  curveDate: string;
  spreadBps: string;
  cashFlows: { paymentDate: string; yearsFromCurveDate: string; zeroRate: string; discountFactor: string; presentValue: string }[];
}

export interface Metadata {
  engineVersion: string;
  inputHash: string;
  marketData: { snapshotId: string; contentHash: string; asOf: string; source: string; staleOverride: boolean } | null;
  pricedAt: string;
  computeMicros: number;
  scheduleCache?: 'HIT' | 'MISS';
}

export interface PriceResponse {
  result: { valuation: Valuation; curve: CurveDetails | null };
  metadata: Metadata;
}

export type PricingMethod =
  | { method: 'YIELD'; yield: string }
  | { method: 'CURVE'; snapshotId: string; curveId: string; spreadBps: string };

export interface PriceRequest {
  requestId?: string;
  bond?: BondInput;
  bondId?: string;
  settlementDate: string;
  pricing: PricingMethod;
  allowStaleMarketData?: boolean;
}

export interface ErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export type BatchResult =
  | { index: number; requestId?: string; status: 'OK'; result: { valuation: Valuation; curve: CurveDetails | null }; timing: { computeMicros: number } }
  | { index: number; requestId?: string; status: 'ERROR'; error: ErrorBody };

export interface BatchResponse {
  summary: { total: number; succeeded: number; failed: number; durationMicros: number; workerThreads: number };
  results: BatchResult[];
}

export interface StoredBond {
  id: string;
  payload: BondInput;
}

export interface SnapshotSummary {
  id: string;
  contentHash: string;
  asOf: string;
  source: string;
  description: string;
  curveIds: string[];
  createdAt: string;
}

export interface SnapshotDetail extends SnapshotSummary {
  payload: { curves: { id: string; currency: string; pillars: { tenorYears: string; zeroRate: string }[] }[] };
}

export interface Reference {
  engineVersion: string;
  dayCounts: string[];
  businessDayConventions: string[];
  frequencies: number[];
  stubTypes: string[];
  accrualAdjustments: string[];
  calendars: { id: string; description: string; source: string }[];
  limits: { maxBatchSize: number; marketDataMaxAgeDays: number };
}

export interface LatencySummary {
  count: number;
  statuses: Record<string, number>;
  latencyMicros: { samples: number; mean: number; p50: number; p95: number; p99: number; max: number };
}

export interface MetricsResponse {
  uptimeSeconds: number;
  routes: Record<string, LatencySummary>;
  eventLoopDelayMs: { p50: number; p99: number; max: number };
  process: { rssMb: number; heapUsedMb: number; cpuUserMs: number; cpuSystemMs: number; node: string };
  scheduleCache: { size: number; hits: number; misses: number; hitRate: number };
  workerPool: { threads: number; completed?: number; queueSize?: number; utilization?: number };
}

export interface HistoryRecord {
  requestType: string;
  bondId: string | null;
  method: string;
  settlementDate: string | null;
  cleanPrice: string | null;
  dirtyPrice: string | null;
  yield: string | null;
  snapshotId: string | null;
  itemCount: number;
  failedCount: number;
  inputHash: string;
  computeMicros: number;
  pricedAt: string;
}

export interface ElasticityEstimate {
  elasticity: string;
  scale: string;
  standardError: string;
  confidence95: [string, string];
  rSquared: string;
  observations: number;
  downwardSloping: boolean;
}

export interface ClearingResponse {
  bondId: string;
  model: { scale: string; elasticity: string };
  estimate: ElasticityEstimate | null;
  issueSize: string;
  clearing: { cleanPrice: string; dirtyPrice: string; yield: string; modifiedDuration: string };
  atReferenceYield: { yield: string; cleanPrice: string; demand: string; subscriptionRatio: string } | null;
  demandSensitivity: { percentPerBasisPoint: string; explanation: string };
}
