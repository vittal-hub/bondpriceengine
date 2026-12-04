/**
 * Market-data snapshots: validated, content-hashed, immutable.
 *
 * Selection rule: pricing names a snapshot id explicitly. The service never picks "the
 * latest" implicitly, never edits a snapshot (a change means a new id), and rejects data
 * older than MARKET_DATA_MAX_AGE_DAYS relative to settlement unless the caller opts in
 * with allowStaleMarketData, which is then echoed in the response metadata.
 */
import {
  createMarketSnapshot,
  LocalDate,
  marketSnapshotToJSON,
  type MarketSnapshot,
  type MarketSnapshotInput,
} from '../engine/index.js';
import type { Repositories, StoredSnapshot } from '../infra/repositories/types.js';
import { hashOf } from './canonical.js';
import { ServiceError } from './errors.js';

export interface ResolvedSnapshot {
  readonly stored: StoredSnapshot;
  readonly snapshot: MarketSnapshot;
}

export interface MarketDataMetadata {
  snapshotId: string;
  contentHash: string;
  asOf: string;
  source: string;
  staleOverride: boolean;
}

export class MarketDataService {
  /** Parsed snapshots by content hash; content-addressed, so entries never go stale. */
  private readonly parsed = new Map<string, MarketSnapshot>();

  constructor(
    private readonly repos: Repositories,
    private readonly maxAgeDays: number,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async create(input: MarketSnapshotInput): Promise<{ created: boolean; stored: StoredSnapshot }> {
    const snapshot = createMarketSnapshot(input); // full validation by the engine
    const payload = marketSnapshotToJSON(snapshot); // normalised form
    const stored: StoredSnapshot = {
      id: snapshot.id,
      contentHash: hashOf(payload),
      asOf: snapshot.asOf.toString(),
      source: snapshot.source,
      description: snapshot.description,
      curveIds: [...snapshot.curves.keys()],
      createdAt: this.clock().toISOString(),
      payload,
    };
    const result = await this.repos.snapshots.insert(stored);
    if (result.status === 'CONFLICT') {
      throw new ServiceError('CONFLICT', 409, `Snapshot '${snapshot.id}' already exists with different content; snapshots are immutable, use a new id`, {
        snapshotId: snapshot.id,
        existingHash: result.record.contentHash,
      });
    }
    this.parsed.set(result.record.contentHash, snapshot);
    return { created: result.status === 'CREATED', stored: result.record };
  }

  async get(id: string): Promise<StoredSnapshot> {
    const stored = await this.repos.snapshots.get(id);
    if (!stored) throw new ServiceError('NOT_FOUND', 404, `Market data snapshot '${id}' not found`, { snapshotId: id });
    return stored;
  }

  list(limit: number): Promise<StoredSnapshot[]> {
    return this.repos.snapshots.list(limit);
  }

  /** For pricing: a missing snapshot is a problem with the request (422), not a missing URL (404). */
  async resolveForPricing(id: string, settlementDate: string, allowStale = false): Promise<ResolvedSnapshot & { metadata: MarketDataMetadata }> {
    const stored = await this.repos.snapshots.get(id);
    if (!stored) {
      throw new ServiceError('VALIDATION_ERROR', 422, `Market data snapshot '${id}' does not exist; missing market data is never substituted`, {
        snapshotId: id,
      });
    }
    const snapshot = this.parse(stored);
    const ageDays = snapshot.asOf.daysUntil(LocalDate.parse(settlementDate));
    const stale = ageDays > this.maxAgeDays;
    if (stale && !allowStale) {
      throw new ServiceError(
        'MARKET_DATA_STALE',
        422,
        `Snapshot '${id}' (as of ${stored.asOf}) is ${ageDays} days older than settlement ${settlementDate}; the limit is ${this.maxAgeDays} days. Set allowStaleMarketData to override.`,
        { snapshotId: id, ageDays, maxAgeDays: this.maxAgeDays },
      );
    }
    return {
      stored,
      snapshot,
      metadata: { snapshotId: stored.id, contentHash: stored.contentHash, asOf: stored.asOf, source: stored.source, staleOverride: stale },
    };
  }

  parse(stored: StoredSnapshot): MarketSnapshot {
    let snapshot = this.parsed.get(stored.contentHash);
    if (!snapshot) {
      snapshot = createMarketSnapshot(stored.payload);
      this.parsed.set(stored.contentHash, snapshot);
    }
    return snapshot;
  }

  byHash(hash: string): MarketSnapshot {
    const snapshot = this.parsed.get(hash);
    if (!snapshot) throw new ServiceError('INTERNAL_ERROR', 500, `Snapshot with hash ${hash} was not resolved before pricing`);
    return snapshot;
  }
}
