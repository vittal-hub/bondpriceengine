/**
 * Prices a JSON file of requests: the entry point for out-of-sample evaluation data.
 *
 *   npx tsx src/cli/price-file.ts --input requests.json [--bonds bonds.json]
 *       [--snapshots snapshots.json] [--out results.json] [--threads 4] [--no-sample]
 *
 * --input      {"items": [PriceRequest, ...]} or a bare array (same shape as the batch API)
 * --bonds      term sheets to register, so requests can use "bondId"
 * --snapshots  market-data snapshots (array or single object) for CURVE pricing
 * --no-sample  do not preload the sample bonds/snapshots
 * --summary    omit per-item cash flows from the output (much smaller for large files)
 * Exit code: 0 if every item priced, 2 if any item failed, 1 on a fatal error.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { loadConfig } from '../config.js';
import { createContainer } from '../container.js';
import type { BondInput, MarketSnapshotInput } from '../engine/index.js';
import { createLogger } from '../infra/logger.js';
import type { PriceRequest } from '../services/types.js';
import { parseArgs, table } from './args.js';

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [value as T]);

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const input = args.get('input');
  if (typeof input !== 'string') {
    console.error('Usage: price-file --input requests.json [--bonds f] [--snapshots f] [--out f] [--threads n] [--no-sample]');
    return 1;
  }
  const threads = args.has('threads') ? Number(args.get('threads')) : undefined;
  const config = loadConfig({
    mongoUri: '',
    seedSampleData: !args.has('no-sample'),
    logLevel: 'warn',
    ...(threads !== undefined ? { workerThreads: threads } : {}),
  });
  const container = await createContainer(config, { logger: createLogger('warn') });
  try {
    const bonds = args.get('bonds');
    if (typeof bonds === 'string') for (const bond of asArray<BondInput>(readJson(bonds))) await container.pricing.registerBond(bond);
    const snapshots = args.get('snapshots');
    if (typeof snapshots === 'string') {
      for (const snapshot of asArray<MarketSnapshotInput>(readJson(snapshots))) await container.marketData.create(snapshot);
    }

    const raw = readJson(input) as { items?: unknown } | unknown[];
    const items = (Array.isArray(raw) ? raw : raw.items) as PriceRequest[];
    if (!Array.isArray(items)) throw new Error('Input must be an array of price requests or {"items": [...]}');

    const outcome = await container.pricing.batch(items, args.has('summary') ? 'SUMMARY' : 'FULL');
    const rows = outcome.results.map((r) =>
      r.status === 'OK'
        ? [r.index, r.requestId ?? '', r.result.valuation.bondId, r.result.curve ? 'CURVE' : 'YIELD', r.result.valuation.cleanPrice, r.result.valuation.accruedInterest, r.result.valuation.dirtyPrice, r.result.valuation.yield, r.result.valuation.risk.modifiedDuration]
        : [r.index, r.requestId ?? '', '', 'ERROR', r.error.code, '', '', r.error.message.slice(0, 60), ''],
    );
    console.log(table(['#', 'requestId', 'bond', 'method', 'clean', 'accrued', 'dirty', 'yield', 'modDur'], rows));
    const s = outcome.summary;
    console.log(`\n${s.succeeded}/${s.total} priced, ${s.failed} failed, ${(s.durationMicros / 1000).toFixed(1)} ms, ${s.workerThreads} worker threads`);

    const out = args.get('out');
    if (typeof out === 'string') {
      writeFileSync(out, JSON.stringify(outcome, null, 2));
      console.log(`results written to ${out}`);
    }
    return s.failed > 0 ? 2 : 0;
  } finally {
    await container.close();
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
