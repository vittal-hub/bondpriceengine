/**
 * Concurrency invariants:
 *  - Concurrent requests using different market snapshots never contaminate each other.
 *  - Batch results (worker-thread pool) equal the same requests priced one at a time.
 *  - Output[i] always belongs to input[i], whatever order workers finish in.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSampleJson } from '../../src/container.js';
import { SETTLE, startHarness, type Harness } from './harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness({ workerThreads: 2, maxBatchSize: 5000 });
});
afterAll(async () => {
  await h.container.close();
});

const bondIds = readSampleJson<{ id: string; currency: string }[]>('bonds.json');
const curveFor = (currency: string) => (currency === 'USD' ? 'USD-UST' : 'INR-GSEC');

/** A deterministic mix of yield and curve requests across both snapshots. */
function requestMix(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const bond = bondIds[i % bondIds.length]!;
    const requestId = `r${i}`;
    if (i % 3 === 0) {
      return { requestId, bondId: bond.id, settlementDate: SETTLE, pricing: { method: 'YIELD', yield: (0.05 + (i % 17) / 1000).toFixed(4) } };
    }
    const snapshotId = i % 2 === 0 ? 'SAMPLE-2026-12-04' : 'SAMPLE-2026-11-27';
    return {
      requestId,
      bondId: bond.id,
      settlementDate: SETTLE,
      allowStaleMarketData: true,
      pricing: { method: 'CURVE', snapshotId, curveId: curveFor(bond.currency), spreadBps: String(i % 50) },
    };
  });
}

async function priceSequentially(items: ReturnType<typeof requestMix>) {
  const results = new Map<string, unknown>();
  for (const item of items) {
    const res = await request(h.app).post('/api/v1/price').send(item).expect(200);
    results.set(item.requestId, res.body.result);
  }
  return results;
}

describe('concurrency', () => {
  const items = requestMix(120);
  let sequential: Map<string, unknown>;

  beforeAll(async () => {
    sequential = await priceSequentially(items);
  });

  it('120 simultaneous single requests over two snapshots each match their sequential result', async () => {
    const responses = await Promise.all(items.map((item) => request(h.app).post('/api/v1/price').send(item)));
    responses.forEach((res, i) => {
      expect(res.status).toBe(200);
      expect(res.body.result).toEqual(sequential.get(items[i]!.requestId));
    });
  });

  it('a worker-pool batch matches single pricing item by item, in input order', async () => {
    const res = await request(h.app).post('/api/v1/batch/price').send({ items }).expect(200);
    expect(res.body.summary).toMatchObject({ total: items.length, failed: 0, workerThreads: 2 });
    res.body.results.forEach((r: { index: number; requestId: string; result: unknown }, i: number) => {
      expect(r.index).toBe(i);
      expect(r.requestId).toBe(items[i]!.requestId);
      expect(r.result).toEqual(sequential.get(r.requestId));
    });
    expect((h.container.batch.stats() as { completed: number }).completed).toBeGreaterThan(0); // workers really ran
  });

  it('shuffling a batch changes only the order, never the per-item results', async () => {
    const shuffled = [...items].reverse().filter((_, i) => i % 2 === 0).concat([...items].filter((_, i) => i % 2 === 1));
    const res = await request(h.app).post('/api/v1/batch/price').send({ items: shuffled }).expect(200);
    res.body.results.forEach((r: { requestId: string; result: unknown }, i: number) => {
      expect(r.requestId).toBe(shuffled[i]!.requestId);
      expect(r.result).toEqual(sequential.get(r.requestId));
    });
  });

  it('three batches in flight at once do not interfere', async () => {
    const batches = [items.slice(0, 60), items.slice(30, 90), items.slice(60)];
    const responses = await Promise.all(batches.map((b) => request(h.app).post('/api/v1/batch/price').send({ items: b })));
    responses.forEach((res, bi) => {
      expect(res.status).toBe(200);
      res.body.results.forEach((r: { requestId: string; result: unknown }, i: number) => {
        expect(r.requestId).toBe(batches[bi]![i]!.requestId);
        expect(r.result).toEqual(sequential.get(r.requestId));
      });
    });
  });

  it('the server keeps answering health checks while a large batch runs on workers', async () => {
    const big = requestMix(1500);
    const batchPromise = request(h.app).post('/api/v1/batch/price').send({ items: big });
    const started = Date.now();
    const health = await request(h.app).get('/api/health').expect(200);
    const healthMs = Date.now() - started;
    const batchRes = await batchPromise;
    expect(health.body.status).toBe('ok');
    expect(batchRes.body.summary.failed).toBe(0);
    // Not a strict latency SLA (CI machines vary), just evidence the event loop is not blocked.
    expect(healthMs).toBeLessThan(batchRes.body.summary.durationMicros / 1000);
  });
});
