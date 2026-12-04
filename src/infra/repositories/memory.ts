import type {
  BondRepository,
  HistoryRepository,
  InsertResult,
  PricingRecord,
  Repositories,
  SnapshotRepository,
  StoredBond,
  StoredSnapshot,
} from './types.js';

class InsertOnlyStore<T extends { id: string; contentHash: string; createdAt: string }> {
  private readonly items = new Map<string, T>();

  async insert(item: T): Promise<InsertResult<T>> {
    const existing = this.items.get(item.id);
    if (existing) return { status: existing.contentHash === item.contentHash ? 'EXISTS' : 'CONFLICT', record: existing };
    this.items.set(item.id, item);
    return { status: 'CREATED', record: item };
  }

  async get(id: string): Promise<T | null> {
    return this.items.get(id) ?? null;
  }

  async list(limit: number): Promise<T[]> {
    return [...this.items.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)).slice(0, limit);
  }
}

/** Ring buffer: keeps the most recent records only, so memory stays bounded. */
class MemoryHistory implements HistoryRepository {
  private readonly records: PricingRecord[] = [];

  constructor(private readonly capacity: number) {}

  async append(record: PricingRecord): Promise<void> {
    this.records.push(record);
    if (this.records.length > this.capacity) this.records.shift();
  }

  async list(limit: number): Promise<PricingRecord[]> {
    return this.records.slice(-limit).reverse();
  }
}

export function createMemoryRepositories(historyCapacity = 10_000): Repositories {
  return {
    kind: 'memory',
    snapshots: new InsertOnlyStore<StoredSnapshot>() satisfies SnapshotRepository,
    bonds: new InsertOnlyStore<StoredBond>() satisfies BondRepository,
    history: new MemoryHistory(historyCapacity),
    close: async () => {},
  };
}
