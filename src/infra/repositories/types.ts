/**
 * Persistence interfaces. Services depend only on these, so storage is swappable:
 * in-memory (default, tests, benchmarks) or MongoDB (set MONGODB_URI).
 * The pricing engine never touches persistence at all.
 */
import type { BondInput, MarketSnapshotInput } from '../../engine/index.js';

export interface StoredSnapshot {
  id: string;
  contentHash: string;
  asOf: string;
  source: string;
  description: string;
  curveIds: string[];
  createdAt: string;
  payload: MarketSnapshotInput;
}

export interface StoredBond {
  id: string;
  contentHash: string;
  createdAt: string;
  payload: BondInput;
}

export interface PricingRecord {
  requestType: 'PRICE' | 'YIELD' | 'SPREAD' | 'BATCH';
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

/** Insert-only stores: an existing id can be re-submitted with identical content, never changed. */
export type InsertResult<T> = { status: 'CREATED'; record: T } | { status: 'EXISTS'; record: T } | { status: 'CONFLICT'; record: T };

export interface SnapshotRepository {
  insert(snapshot: StoredSnapshot): Promise<InsertResult<StoredSnapshot>>;
  get(id: string): Promise<StoredSnapshot | null>;
  list(limit: number): Promise<StoredSnapshot[]>;
}

export interface BondRepository {
  insert(bond: StoredBond): Promise<InsertResult<StoredBond>>;
  get(id: string): Promise<StoredBond | null>;
  list(limit: number): Promise<StoredBond[]>;
}

export interface HistoryRepository {
  append(record: PricingRecord): Promise<void>;
  list(limit: number): Promise<PricingRecord[]>;
}

export interface Repositories {
  readonly kind: 'memory' | 'mongo';
  readonly snapshots: SnapshotRepository;
  readonly bonds: BondRepository;
  readonly history: HistoryRepository;
  close(): Promise<void>;
}
