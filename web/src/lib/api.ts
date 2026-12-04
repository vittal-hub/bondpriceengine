/**
 * Typed client for the engine API. The dashboard never computes prices itself: every
 * number on screen comes from the engine, so what you see is exactly what the API returns.
 */
import type {
  BatchResponse,
  BondInput,
  ClearingResponse,
  ElasticityEstimate,
  HistoryRecord,
  MetricsResponse,
  PriceRequest,
  PriceResponse,
  Reference,
  SnapshotDetail,
  SnapshotSummary,
  StoredBond,
  Valuation,
  Metadata,
  ErrorBody,
} from './types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: ErrorBody,
  ) {
    super(body.message);
  }
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiError(response.status, { code: 'BAD_RESPONSE', message: `Server returned non-JSON (${response.status})` });
  }
  if (!response.ok) {
    const error = (json as { error?: ErrorBody })?.error ?? { code: 'HTTP_ERROR', message: `HTTP ${response.status}` };
    throw new ApiError(response.status, error);
  }
  return json as T;
}

export const api = {
  health: () => call<{ status: string; engineVersion: string; persistence: string; workerThreads: number }>('GET', '/health'),
  reference: () => call<Reference>('GET', '/v1/reference'),
  metrics: () => call<MetricsResponse>('GET', '/v1/metrics'),
  bonds: () => call<StoredBond[]>('GET', '/v1/bonds?limit=200'),
  snapshots: () => call<SnapshotSummary[]>('GET', '/v1/market-data/snapshots?limit=100'),
  snapshot: (id: string) => call<SnapshotDetail>('GET', `/v1/market-data/snapshots/${encodeURIComponent(id)}`),
  createSnapshot: (body: unknown) => call<SnapshotSummary>('POST', '/v1/market-data/snapshots', body),
  price: (body: PriceRequest) => call<PriceResponse>('POST', '/v1/price', body),
  yield: (body: { bond: BondInput; settlementDate: string; price: string; priceType: 'CLEAN' | 'DIRTY' }) =>
    call<{ result: { yield: string; iterations: number; valuation: Valuation }; metadata: Metadata }>('POST', '/v1/yield', body),
  spread: (body: { bond: BondInput; settlementDate: string; price: string; priceType: 'CLEAN' | 'DIRTY'; snapshotId: string; curveId: string; allowStaleMarketData?: boolean }) =>
    call<{ result: { zSpreadBps: string; iterations: number; valuation: Valuation }; metadata: Metadata }>('POST', '/v1/spread', body),
  batch: (items: unknown[], detail: 'FULL' | 'SUMMARY' = 'FULL') => call<BatchResponse>('POST', '/v1/batch/price', { items, detail }),
  history: (limit = 100) => call<HistoryRecord[]>('GET', `/v1/pricing-history?limit=${limit}`),
  estimate: (observations: { price: string; quantity: string }[]) => call<ElasticityEstimate>('POST', '/v1/demand/estimate', { observations }),
  clearing: (body: unknown) => call<ClearingResponse>('POST', '/v1/demand/clearing', body),
  sample: <T>(name: 'portfolio' | 'bonds' | 'demand-observations') => call<T>('GET', `/v1/samples/${name}`),
};
