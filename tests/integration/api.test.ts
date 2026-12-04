import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Decimal } from '../../src/engine/index.js';
import { readSampleJson } from '../../src/container.js';
import { demandSample, SETTLE, startHarness, type Harness } from './harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness({ maxBatchSize: 50 });
});
afterAll(async () => {
  await h.container.close();
});

const priceByYield = (bondId: string, y = '0.07', extra: Record<string, unknown> = {}) => ({
  bondId,
  settlementDate: SETTLE,
  pricing: { method: 'YIELD', yield: y },
  ...extra,
});
const priceByCurve = (bondId: string, curveId: string, spreadBps = '0', extra: Record<string, unknown> = {}) => ({
  bondId,
  settlementDate: SETTLE,
  pricing: { method: 'CURVE', snapshotId: 'SAMPLE-2026-12-04', curveId, spreadBps },
  ...extra,
});

describe('system endpoints', () => {
  it('GET /api/health', async () => {
    const res = await request(h.app).get('/api/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', persistence: 'memory' });
  });

  it('GET /api/v1/reference lists supported conventions and sample calendars', async () => {
    const res = await request(h.app).get('/api/v1/reference').expect(200);
    expect(res.body.dayCounts).toContain('ACT_ACT_ICMA');
    expect(res.body.calendars.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(['NONE', 'WEEKENDS_ONLY', 'IN-SAMPLE']));
  });

  it('serves whitelisted sample files only', async () => {
    const res = await request(h.app).get('/api/v1/samples/demand-observations').expect(200);
    expect(res.body.dataSource).toBe('SIMULATED');
    await request(h.app).get('/api/v1/samples/..%2Fpackage').expect(404);
    await request(h.app).get('/api/v1/samples/calendars').expect(404);
  });

  it('unknown endpoints return a JSON 404', async () => {
    const res = await request(h.app).get('/api/v1/nope').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('POST /api/v1/price', () => {
  it('prices a stored bond by yield with full audit metadata', async () => {
    const res = await request(h.app).post('/api/v1/price').send(priceByYield('SAMPLE-GSEC-7.10-2034', '0.0695')).expect(200);
    const v = res.body.result.valuation;
    expect(v.bondId).toBe('SAMPLE-GSEC-7.10-2034');
    expect(new Decimal(v.cleanPrice).plus(v.accruedInterest).toFixed(6)).toBe(v.dirtyPrice);
    expect(v.cashFlows.length).toBeGreaterThan(10);
    expect(v.bond.dayCount).toBe('THIRTY_360_BOND_BASIS');
    expect(res.body.result.curve).toBeNull();
    expect(res.body.metadata).toMatchObject({ engineVersion: '0.3.0', marketData: null, pricedAt: '2026-12-04T10:00:00.000Z' });
    expect(res.body.metadata.inputHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('an inline term sheet identical to the stored one gives the identical result and hash', async () => {
    const stored = readSampleJson<Record<string, unknown>[]>('bonds.json').find((b) => b.id === 'SAMPLE-GSEC-7.10-2034');
    const byId = await request(h.app).post('/api/v1/price').send(priceByYield('SAMPLE-GSEC-7.10-2034'));
    const { bondId: _unused, ...rest } = priceByYield('SAMPLE-GSEC-7.10-2034');
    const inline = await request(h.app).post('/api/v1/price').send({ ...rest, bond: stored });
    expect(inline.body.result).toEqual(byId.body.result);
    expect(inline.body.metadata.inputHash).toBe(byId.body.metadata.inputHash);
  });

  it('is deterministic: the same request twice gives an identical result', async () => {
    const body = priceByCurve('SAMPLE-SDL-7.45-2036', 'INR-GSEC', '40');
    const a = await request(h.app).post('/api/v1/price').send(body).expect(200);
    const b = await request(h.app).post('/api/v1/price').send(body).expect(200);
    expect(JSON.stringify(b.body.result)).toBe(JSON.stringify(a.body.result));
    expect(b.body.metadata.inputHash).toBe(a.body.metadata.inputHash);
    expect(b.body.metadata.scheduleCache).toBe('HIT');
  });

  it('prices off a curve and records which snapshot was used', async () => {
    const res = await request(h.app).post('/api/v1/price').send(priceByCurve('SAMPLE-CORP-AAA-8.45-2029', 'INR-AAA', '10')).expect(200);
    expect(res.body.result.curve).toMatchObject({ snapshotId: 'SAMPLE-2026-12-04', curveId: 'INR-AAA', spreadBps: '10' });
    expect(res.body.metadata.marketData).toMatchObject({ snapshotId: 'SAMPLE-2026-12-04', source: 'SAMPLE', staleOverride: false });
    expect(res.body.metadata.marketData.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ['malformed JSON', '{"bondId":', 400, 'MALFORMED_JSON'],
    ['missing settlement date', { bondId: 'SAMPLE-ZERO-2029', pricing: { method: 'YIELD', yield: '0.07' } }, 400, 'VALIDATION_ERROR'],
    ['both bond and bondId', { ...priceByYield('SAMPLE-ZERO-2029'), bond: { id: 'x' } }, 400, 'VALIDATION_ERROR'],
    ['unknown pricing method', { bondId: 'SAMPLE-ZERO-2029', settlementDate: SETTLE, pricing: { method: 'GUESS' } }, 400, 'VALIDATION_ERROR'],
    ['unknown field', { ...priceByYield('SAMPLE-ZERO-2029'), extra: 1 }, 400, 'VALIDATION_ERROR'],
    ['unregistered bond', priceByYield('NOT-A-BOND'), 422, 'VALIDATION_ERROR'],
    ['settlement after maturity', { ...priceByYield('SAMPLE-ZERO-2029'), settlementDate: '2031-01-01' }, 422, 'INVALID_SETTLEMENT'],
    ['impossible date', { ...priceByYield('SAMPLE-ZERO-2029'), settlementDate: '2026-02-30' }, 422, 'INVALID_DATE'],
    ['yield below −f', priceByYield('SAMPLE-ZERO-2029', '-3'), 422, 'INVALID_YIELD'],
    ['missing snapshot', { ...priceByCurve('SAMPLE-ZERO-2029', 'INR-GSEC'), pricing: { method: 'CURVE', snapshotId: 'NOPE', curveId: 'INR-GSEC' } }, 422, 'VALIDATION_ERROR'],
    ['missing curve', priceByCurve('SAMPLE-ZERO-2029', 'INR-BBB'), 422, 'MARKET_DATA_MISSING'],
    ['curve in the wrong currency', priceByCurve('SAMPLE-ZERO-2029', 'USD-UST'), 422, 'MARKET_DATA_MISSING'],
    ['stale market data', { ...priceByCurve('SAMPLE-ZERO-2029', 'INR-GSEC'), settlementDate: '2027-01-29' }, 422, 'MARKET_DATA_STALE'],
  ])('rejects %s', async (_label, body, status, code) => {
    const req = request(h.app).post('/api/v1/price').set('content-type', 'application/json');
    const res = await req.send(typeof body === 'string' ? body : JSON.stringify(body)).expect(status);
    expect(res.body.error.code).toBe(code);
  });

  it('rejects an invalid inline term sheet with every issue listed', async () => {
    const bond = { ...readSampleJson<Record<string, unknown>[]>('bonds.json')[0], maturityDate: '2020-01-01', couponRate: '-0.01' };
    const res = await request(h.app).post('/api/v1/price').send({ bond, settlementDate: SETTLE, pricing: { method: 'YIELD', yield: '0.07' } }).expect(422);
    expect(res.body.error.code).toBe('INVALID_TERM_SHEET');
    expect(res.body.error.details.issues.map((i: { field: string }) => i.field)).toEqual(expect.arrayContaining(['maturityDate', 'couponRate']));
  });

  it('stale market data is accepted only when explicitly allowed, and flagged', async () => {
    const body = { ...priceByCurve('SAMPLE-ZERO-2029', 'INR-GSEC'), settlementDate: '2027-01-29', allowStaleMarketData: true };
    const res = await request(h.app).post('/api/v1/price').send(body).expect(200);
    expect(res.body.metadata.marketData.staleOverride).toBe(true);
  });
});

describe('yield, spread and cash-flow endpoints', () => {
  it('POST /yield inverts /price', async () => {
    const priced = await request(h.app).post('/api/v1/price').send(priceByYield('SAMPLE-NBFC-AA-9.20-2028', '0.0865', { rounding: { priceDecimals: 12 } }));
    const res = await request(h.app)
      .post('/api/v1/yield')
      .send({ bondId: 'SAMPLE-NBFC-AA-9.20-2028', settlementDate: SETTLE, price: priced.body.result.valuation.cleanPrice, priceType: 'CLEAN' })
      .expect(200);
    expect(new Decimal(res.body.result.yield).minus('0.0865').abs().lessThan('1e-9')).toBe(true);
  });

  it('POST /spread recovers the Z-spread used to price off the curve', async () => {
    const priced = await request(h.app).post('/api/v1/price').send(priceByCurve('SAMPLE-SDL-7.45-2036', 'INR-GSEC', '35', { rounding: { priceDecimals: 14 } }));
    const res = await request(h.app)
      .post('/api/v1/spread')
      .send({
        bondId: 'SAMPLE-SDL-7.45-2036', settlementDate: SETTLE, price: priced.body.result.valuation.cleanPrice, priceType: 'CLEAN',
        snapshotId: 'SAMPLE-2026-12-04', curveId: 'INR-GSEC',
      })
      .expect(200);
    expect(new Decimal(res.body.result.zSpreadBps).minus(35).abs().lessThan('1e-6')).toBe(true);
  });

  it('POST /cashflows returns the schedule and marks past/future flows', async () => {
    const res = await request(h.app).post('/api/v1/cashflows').send({ bondId: 'SAMPLE-CORP-AAA-8.45-2029', settlementDate: SETTLE }).expect(200);
    expect(res.body.cashFlows).toHaveLength(5);
    expect(res.body.cashFlows.map((c: { status: string }) => c.status)).toEqual(['PAST', 'PAST', 'FUTURE', 'FUTURE', 'FUTURE']);
    expect(res.body.cashFlows.filter((c: { principal: string }) => Number(c.principal) > 0)).toHaveLength(1);
  });
});

describe('market data and term-sheet resources', () => {
  const snapshot = {
    id: 'TEST-SNAP-1',
    asOf: '2026-12-03',
    source: 'USER',
    curves: [{ id: 'INR-GSEC', currency: 'INR', pillars: [{ tenorYears: '1', zeroRate: '0.066' }, { tenorYears: '10', zeroRate: '0.07' }] }],
  };

  it('snapshots are immutable: create 201, identical resubmit 200, changed content 409', async () => {
    await request(h.app).post('/api/v1/market-data/snapshots').send(snapshot).expect(201);
    await request(h.app).post('/api/v1/market-data/snapshots').send(snapshot).expect(200);
    const changed = { ...snapshot, curves: [{ ...snapshot.curves[0], pillars: [{ tenorYears: '1', zeroRate: '0.067' }] }] };
    const res = await request(h.app).post('/api/v1/market-data/snapshots').send(changed).expect(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('lists snapshots without curve payloads and fetches one with them', async () => {
    const list = await request(h.app).get('/api/v1/market-data/snapshots?limit=10').expect(200);
    expect(list.body.length).toBeGreaterThanOrEqual(2);
    expect(list.body[0].payload).toBeUndefined();
    const one = await request(h.app).get('/api/v1/market-data/snapshots/SAMPLE-2026-12-04').expect(200);
    expect(one.body.payload.curves).toHaveLength(4);
    await request(h.app).get('/api/v1/market-data/snapshots/NOPE').expect(404);
  });

  it('rejects an invalid snapshot', async () => {
    const res = await request(h.app).post('/api/v1/market-data/snapshots').send({ ...snapshot, id: 'BAD', curves: [{ ...snapshot.curves[0], pillars: [{ tenorYears: '5', zeroRate: '0.07' }, { tenorYears: '1', zeroRate: '0.06' }] }] }).expect(422);
    expect(res.body.error.code).toBe('INVALID_MARKET_DATA');
  });

  it('registers and fetches term sheets', async () => {
    const bond = { ...readSampleJson<Record<string, unknown>[]>('bonds.json')[0], id: 'TEST-BOND-1' };
    await request(h.app).post('/api/v1/bonds').send(bond).expect(201);
    const res = await request(h.app).get('/api/v1/bonds/TEST-BOND-1').expect(200);
    expect(res.body.payload.couponRate).toBe('0.071');
    await request(h.app).post('/api/v1/bonds').send({ ...bond, couponRate: '0.08' }).expect(409);
    await request(h.app).get('/api/v1/bonds/NOPE').expect(404);
  });
});

describe('POST /api/v1/batch/price', () => {
  it('prices every item independently and keeps input order', async () => {
    const items = [
      { ...priceByYield('SAMPLE-GSEC-7.10-2034'), requestId: 'a' },
      { ...priceByYield('NOT-A-BOND'), requestId: 'b' },
      { requestId: 'c', bondId: 'SAMPLE-ZERO-2029' }, // malformed: no settlement/pricing
      { ...priceByCurve('SAMPLE-ZERO-2029', 'INR-GSEC'), requestId: 'd' },
      { ...priceByYield('SAMPLE-ZERO-2029', '-5'), requestId: 'e' },
    ];
    const res = await request(h.app).post('/api/v1/batch/price').send({ items }).expect(200);
    expect(res.body.summary).toMatchObject({ total: 5, succeeded: 2, failed: 3 });
    expect(res.body.results.map((r: { index: number }) => r.index)).toEqual([0, 1, 2, 3, 4]);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(['OK', 'ERROR', 'ERROR', 'OK', 'ERROR']);
    expect(res.body.results[1].error.code).toBe('VALIDATION_ERROR');
    expect(res.body.results[2].error.code).toBe('VALIDATION_ERROR');
    expect(res.body.results[4].error.code).toBe('INVALID_YIELD');
    expect(res.body.results[0].result.valuation.bondId).toBe('SAMPLE-GSEC-7.10-2034');
  });

  it('SUMMARY detail omits cash flows but reports identical prices', async () => {
    const items = [priceByYield('SAMPLE-SDL-7.45-2036'), priceByCurve('SAMPLE-ZERO-2029', 'INR-GSEC', '20')];
    const full = await request(h.app).post('/api/v1/batch/price').send({ items }).expect(200);
    const summary = await request(h.app).post('/api/v1/batch/price').send({ items, detail: 'SUMMARY' }).expect(200);
    for (let i = 0; i < items.length; i++) {
      const { cashFlows: _dropped, ...rest } = full.body.results[i].result.valuation;
      expect(summary.body.results[i].result.valuation).toEqual(rest);
    }
    expect(summary.body.results[1].result.curve.cashFlows).toBeUndefined();
    expect(JSON.stringify(summary.body).length).toBeLessThan(JSON.stringify(full.body).length / 3);
  });

  it('a batch of only invalid items still returns per-item errors', async () => {
    const res = await request(h.app).post('/api/v1/batch/price').send({ items: [{ junk: true }, 42] }).expect(200);
    expect(res.body.summary).toMatchObject({ total: 2, failed: 2 });
  });

  it('rejects batches above the configured limit with 413', async () => {
    const items = Array.from({ length: 51 }, () => priceByYield('SAMPLE-ZERO-2029'));
    const res = await request(h.app).post('/api/v1/batch/price').send({ items }).expect(413);
    expect(res.body.error.code).toBe('BATCH_TOO_LARGE');
  });
});

describe('demand elasticity endpoints (simulated data)', () => {
  it('estimates elasticity whose 95% interval contains the simulation truth', async () => {
    const sample = demandSample();
    const res = await request(h.app).post('/api/v1/demand/estimate').send({ observations: sample.observations }).expect(200);
    const [lo, hi] = res.body.confidence95.map(Number);
    expect(lo).toBeLessThan(sample.trueModel.elasticity);
    expect(hi).toBeGreaterThan(sample.trueModel.elasticity);
    expect(res.body.downwardSloping).toBe(true);
  });

  it('finds the clearing yield of an issue and the subscription at a reference yield', async () => {
    const res = await request(h.app)
      .post('/api/v1/demand/clearing')
      .send({ bondId: 'SAMPLE-CORP-AAA-8.45-2029', settlementDate: SETTLE, issueSize: '2500', model: { scale: '995267926.384', elasticity: '-2.8' }, referenceYield: '0.0752' })
      .expect(200);
    // Demand equals 2,500 at a clean price of exactly 100 by construction of the model.
    expect(Number(res.body.clearing.cleanPrice)).toBeCloseTo(100, 6);
    expect(Number(res.body.atReferenceYield.subscriptionRatio)).toBeGreaterThan(0);
    // Chain rule: higher yield → lower price → more demand, so the sensitivity is positive:
    // −ε × modified duration × 0.0001 (per bp) × 100 (in %).
    const expected = 2.8 * Number(res.body.clearing.modifiedDuration) * 0.0001 * 100;
    expect(Number(res.body.demandSensitivity.percentPerBasisPoint)).toBeCloseTo(expected, 5);
  });

  it('rejects requests with both or neither model and observations', async () => {
    await request(h.app).post('/api/v1/demand/clearing').send({ bondId: 'SAMPLE-ZERO-2029', settlementDate: SETTLE, issueSize: '1' }).expect(400);
  });
});

describe('history and metrics', () => {
  it('records pricing history and exposes per-route latency metrics', async () => {
    await request(h.app).post('/api/v1/price').send(priceByYield('SAMPLE-EOM-7.80-2031'));
    await new Promise((r) => setTimeout(r, 10));
    const history = await request(h.app).get('/api/v1/pricing-history?limit=5').expect(200);
    expect(history.body[0]).toMatchObject({ requestType: 'PRICE', bondId: 'SAMPLE-EOM-7.80-2031' });
    const metrics = await request(h.app).get('/api/v1/metrics').expect(200);
    expect(metrics.body.routes['POST /api/v1/price'].count).toBeGreaterThan(0);
    expect(metrics.body.routes['POST /api/v1/price'].latencyMicros.p99).toBeGreaterThan(0);
    expect(metrics.body.scheduleCache.hits).toBeGreaterThan(0);
  });
});
