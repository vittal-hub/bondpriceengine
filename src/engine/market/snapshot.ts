/**
 * A market-data snapshot: every curve needed for pricing, frozen as of one date.
 *
 * Pricing always names a snapshot explicitly. The engine never picks "the latest" data
 * on its own, and never substitutes a missing curve: same bond + same snapshot ⇒ same price.
 * `source` labels where the data came from; sample data is always marked SAMPLE.
 */
import { EngineError } from '../core/errors.js';
import { LocalDate } from '../core/local-date.js';
import { createZeroCurve, zeroCurveToJSON, type ZeroCurve, type ZeroCurveInput } from './zero-curve.js';

export const MARKET_DATA_SOURCES = ['SAMPLE', 'USER', 'VENDOR'] as const;
export type MarketDataSource = (typeof MARKET_DATA_SOURCES)[number];

export interface MarketSnapshot {
  readonly id: string;
  readonly asOf: LocalDate;
  readonly source: MarketDataSource;
  readonly description: string;
  readonly curves: ReadonlyMap<string, ZeroCurve>;
}

export interface MarketSnapshotInput {
  id: string;
  asOf: string;
  source: string;
  description?: string;
  curves: ZeroCurveInput[];
}

const MAX_CURVES = 50;

export function createMarketSnapshot(input: MarketSnapshotInput): MarketSnapshot {
  const fail = (message: string) =>
    new EngineError('INVALID_MARKET_DATA', `Snapshot '${String(input?.id)}': ${message}`, { snapshotId: input?.id });
  if (typeof input !== 'object' || input === null) throw fail('must be an object');
  if (typeof input.id !== 'string' || !/^[A-Za-z0-9._:-]{1,64}$/.test(input.id)) throw fail('id must be a 1-64 character identifier');
  if (!(MARKET_DATA_SOURCES as readonly string[]).includes(input.source)) {
    throw fail(`source must be one of ${MARKET_DATA_SOURCES.join(', ')}`);
  }
  if (!Array.isArray(input.curves) || input.curves.length === 0 || input.curves.length > MAX_CURVES) {
    throw fail(`must contain between 1 and ${MAX_CURVES} curves`);
  }
  const asOf = LocalDate.parse(String(input.asOf));

  const curves = new Map<string, ZeroCurve>();
  for (const curveInput of input.curves) {
    const curve = createZeroCurve(curveInput);
    if (curves.has(curve.id)) throw fail(`duplicate curve id '${curve.id}'`);
    curves.set(curve.id, curve);
  }
  return Object.freeze({
    id: input.id,
    asOf,
    source: input.source as MarketDataSource,
    description: typeof input.description === 'string' ? input.description.slice(0, 500) : '',
    curves,
  });
}

/** Returns the named curve, or fails. Never falls back to another curve. */
export function getCurve(snapshot: MarketSnapshot, curveId: string): ZeroCurve {
  const curve = snapshot.curves.get(curveId);
  if (!curve) {
    throw new EngineError('MARKET_DATA_MISSING', `Snapshot '${snapshot.id}' has no curve '${curveId}'`, {
      snapshotId: snapshot.id,
      curveId,
      available: [...snapshot.curves.keys()],
    });
  }
  return curve;
}

export function marketSnapshotToJSON(snapshot: MarketSnapshot): MarketSnapshotInput {
  return {
    id: snapshot.id,
    asOf: snapshot.asOf.toString(),
    source: snapshot.source,
    description: snapshot.description,
    curves: [...snapshot.curves.values()].map(zeroCurveToJSON),
  };
}
