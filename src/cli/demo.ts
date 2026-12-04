/**
 * End-to-end demo on the sample evaluation data (used by the one-command Docker run).
 *
 * 1. Prices the sample portfolio (every bond, by yield and off the curves) on the worker pool.
 * 2. Solves a yield to maturity and a Z-spread from market prices.
 * 3. Estimates demand elasticity from simulated bids and finds an issue's clearing yield.
 * 4. Re-checks core invariants on the live results (reconciliation, determinism).
 * Exit code is non-zero if anything fails, so CI and Docker surface problems.
 */
import { loadConfig } from '../config.js';
import { createContainer, readSampleJson } from '../container.js';
import { Decimal } from '../engine/index.js';
import { createLogger } from '../infra/logger.js';
import { hashOf } from '../services/canonical.js';
import type { PriceRequest } from '../services/types.js';
import { table } from './args.js';

const SETTLE = '2026-12-07';

async function main(): Promise<number> {
  const config = loadConfig({ mongoUri: '', seedSampleData: true, logLevel: 'warn' });
  const container = await createContainer(config, { logger: createLogger('warn') });
  let failures = 0;
  const check = (ok: boolean, label: string) => {
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`);
    if (!ok) failures++;
  };

  try {
    console.log('=== Yubi Bond Pricing Engine: sample evaluation run ===');
    console.log('All data is SAMPLE/SIMULATED (see data/sample/README.md).\n');

    // 1. Portfolio
    const portfolio = readSampleJson<{ items: PriceRequest[] }>('portfolio.json');
    const run = await container.pricing.batch(portfolio.items);
    console.log(`1. Sample portfolio (${run.summary.total} pricings, settlement ${SETTLE})\n`);
    console.log(
      table(
        ['request', 'bond', 'ccy', 'clean', 'accrued', 'dirty', 'yield %', 'mod dur', 'DV01'],
        run.results.map((r) =>
          r.status === 'OK'
            ? [r.requestId ?? '', r.result.valuation.bondId, r.result.valuation.currency, r.result.valuation.cleanPrice, r.result.valuation.accruedInterest, r.result.valuation.dirtyPrice, new Decimal(r.result.valuation.yield).times(100).toFixed(4), r.result.valuation.risk.modifiedDuration, r.result.valuation.risk.dv01]
            : [r.requestId ?? '', 'ERROR', '', r.error.code, '', '', '', '', ''],
        ),
      ),
    );
    console.log(`\n   ${run.summary.succeeded}/${run.summary.total} priced in ${(run.summary.durationMicros / 1000).toFixed(1)} ms on ${run.summary.workerThreads} worker threads\n`);

    // 2. Inverse problems
    console.log('2. Inverse problems');
    const ytm = await container.pricing.yield({ bondId: 'SAMPLE-GSEC-7.10-2034', settlementDate: SETTLE, price: '101.25', priceType: 'CLEAN' });
    console.log(`   SAMPLE-GSEC-7.10-2034 at clean 101.25 → YTM ${new Decimal(ytm.result.yield).times(100).toFixed(6)}% (${ytm.result.iterations} solver evaluations)`);
    const z = await container.pricing.spread({ bondId: 'SAMPLE-CORP-AAA-8.45-2029', settlementDate: SETTLE, price: '102.10', priceType: 'CLEAN', snapshotId: 'SAMPLE-2026-12-04', curveId: 'INR-GSEC' });
    console.log(`   SAMPLE-CORP-AAA-8.45-2029 at clean 102.10 → Z-spread ${z.result.zSpreadBps} bp over INR-GSEC\n`);

    // 3. Demand elasticity (simulated data)
    console.log('3. Price elasticity of demand (SIMULATED bids)');
    const demand = readSampleJson<{ observations: { price: string; quantity: string }[]; trueModel: { elasticity: number } }>('demand-observations.json');
    const est = container.elasticity.estimate({ observations: demand.observations });
    console.log(`   Estimated elasticity ${est.elasticity} (95% CI ${est.confidence95[0]} to ${est.confidence95[1]}, R² ${est.rSquared}, n=${est.observations}); simulation truth ${demand.trueModel.elasticity}`);
    const clearing = await container.elasticity.clearing({ bondId: 'SAMPLE-CORP-AAA-8.45-2029', settlementDate: SETTLE, issueSize: '2600', observations: demand.observations, referenceYield: '0.0752' });
    console.log(`   Issue of 2,600 clears at clean ${clearing.clearing.cleanPrice} → yield ${new Decimal(clearing.clearing.yield).times(100).toFixed(4)}%`);
    console.log(`   At 7.52%: fair clean ${clearing.atReferenceYield!.cleanPrice}, demand ${clearing.atReferenceYield!.demand}, subscription ${clearing.atReferenceYield!.subscriptionRatio}x`);
    console.log(`   Demand sensitivity: ${clearing.demandSensitivity.percentPerBasisPoint}% per +1 bp of yield\n`);

    // 4. Invariant spot checks on live results
    console.log('4. Invariant checks on this run');
    const ok = run.results.filter((r) => r.status === 'OK');
    check(ok.length === run.results.length, 'every sample pricing succeeded');
    check(
      ok.every((r) => new Decimal(r.result.valuation.cleanPrice).plus(r.result.valuation.accruedInterest).toFixed(6) === r.result.valuation.dirtyPrice),
      'dirty = clean + accrued for every result',
    );
    check(
      ok.every((r) => (r.result.valuation.cashFlows ?? []).filter((cf) => Number(cf.principal) > 0).length === 1),
      'principal repaid exactly once in every schedule',
    );
    const rerun = await container.pricing.batch([...portfolio.items].reverse());
    const byId = (rs: typeof run.results) => hashOf(Object.fromEntries(rs.map((r) => [r.requestId, r.status === 'OK' ? r.result : r.error])));
    check(byId(rerun.results) === byId(run.results), 'reversed re-run gives bit-identical results (determinism, order independence)');
    check(est.downwardSloping && Number(est.confidence95[0]) < demand.trueModel.elasticity && Number(est.confidence95[1]) > demand.trueModel.elasticity, 'elasticity 95% CI contains the simulation truth');

    console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
    return failures === 0 ? 0 : 1;
  } finally {
    await container.close();
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
