/**
 * One contract, every storage backend: in-memory always; MongoDB too when MONGODB_URI is set
 * (e.g. MONGODB_URI=mongodb://localhost:27017 npm test). Each run uses a fresh database.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createMemoryRepositories } from '../../src/infra/repositories/memory.js';
import { createMongoRepositories } from '../../src/infra/repositories/mongo.js';
import type { PricingRecord, Repositories, StoredSnapshot } from '../../src/infra/repositories/types.js';

const mongoUri = process.env.MONGODB_URI;
const backends: [string, () => Promise<Repositories>][] = [['memory', async () => createMemoryRepositories(3)]];
if (mongoUri) {
  const url = new URL(mongoUri);
  url.pathname = `/bond_engine_test_${Date.now()}`;
  backends.push(['mongo', () => createMongoRepositories(url.toString())]);
}

const snapshot = (id: string, contentHash: string, createdAt: string): StoredSnapshot => ({
  id,
  contentHash,
  asOf: '2026-12-04',
  source: 'SAMPLE',
  description: '',
  curveIds: ['INR-GSEC'],
  createdAt,
  payload: { id, asOf: '2026-12-04', source: 'SAMPLE', curves: [] },
});
const record = (n: number): PricingRecord => ({
  requestType: 'PRICE', bondId: `B${n}`, method: 'YIELD', settlementDate: '2026-12-07', cleanPrice: '100', dirtyPrice: '101',
  yield: '0.07', snapshotId: null, itemCount: 1, failedCount: 0, inputHash: String(n), computeMicros: n, pricedAt: `2026-12-04T10:00:0${n}.000Z`,
});

describe.each(backends)('%s repositories', (_name, create) => {
  let repos: Repositories;
  afterAll(async () => repos?.close());

  it('connects', async () => {
    repos = await create();
    expect(['memory', 'mongo']).toContain(repos.kind);
  });

  it('insert-only: CREATED, then EXISTS for identical content, CONFLICT for different content', async () => {
    expect((await repos.snapshots.insert(snapshot('S1', 'h1', '2026-12-04T10:00:00Z'))).status).toBe('CREATED');
    expect((await repos.snapshots.insert(snapshot('S1', 'h1', '2026-12-04T11:00:00Z'))).status).toBe('EXISTS');
    const conflict = await repos.snapshots.insert(snapshot('S1', 'h2', '2026-12-04T12:00:00Z'));
    expect(conflict.status).toBe('CONFLICT');
    expect(conflict.record.contentHash).toBe('h1'); // the original is never overwritten
  });

  it('get returns the stored record or null', async () => {
    expect((await repos.snapshots.get('S1'))?.contentHash).toBe('h1');
    expect(await repos.snapshots.get('missing')).toBeNull();
  });

  it('lists newest first with a limit', async () => {
    await repos.snapshots.insert(snapshot('S2', 'h3', '2026-12-05T10:00:00Z'));
    const list = await repos.snapshots.list(1);
    expect(list.map((s) => s.id)).toEqual(['S2']);
  });

  it('history returns the most recent records first', async () => {
    for (let n = 1; n <= 4; n++) await repos.history.append(record(n));
    const latest = await repos.history.list(2);
    expect(latest.map((r) => r.bondId)).toEqual(['B4', 'B3']);
  });
});
