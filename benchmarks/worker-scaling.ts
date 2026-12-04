/**
 * Batch throughput vs worker threads (in-process service call, no HTTP).
 *   npm run bench:workers
 * Each configuration: a warm-up batch (starts and JITs the workers), then RUNS timed
 * batches of ITEMS out-of-sample bonds priced by yield. Reports median throughput and
 * speed-up relative to running inline on the main thread.
 */
import os from 'node:os';
import { loadConfig } from '../src/config.js';
import { createContainer } from '../src/container.js';
import { createLogger } from '../src/infra/logger.js';
import type { PriceRequest } from '../src/services/types.js';
import { environment, median, randomBonds, randomYields, round, SETTLEMENT, writeResult } from './lib.js';

const RUNS = 3;
const ITEMS = Number(process.env.BENCH_ITEMS ?? 10_000);
const maxThreads = os.availableParallelism();
const threadCounts = [0, 1, 2, 4, 8, 12].filter((t) => t <= maxThreads);

const bonds = randomBonds(ITEMS, 99);
const yields = randomYields(ITEMS, 5);
const items: PriceRequest[] = bonds.map((bond, i) => ({ bond, settlementDate: SETTLEMENT, pricing: { method: 'YIELD', yield: yields[i]! } }));

const env = environment();
console.log(`Worker scaling | ${ITEMS} items per batch | Node ${env.node} | ${env.cpu} | ${env.logicalCpus} logical CPUs\n`);

const results = [];
let inlineThroughput = 0;
for (const threads of threadCounts) {
  const container = await createContainer(
    loadConfig({ workerThreads: threads, seedSampleData: false, mongoUri: '', logLevel: 'silent', maxBatchSize: 100_000, scheduleCacheSize: 0 }),
    { logger: createLogger('silent') },
  );
  await container.pricing.batch(items.slice(0, 400)); // warm-up
  const runs = [];
  for (let run = 0; run < RUNS; run++) {
    const started = process.hrtime.bigint();
    const outcome = await container.pricing.batch(items);
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    if (outcome.summary.failed > 0) throw new Error(`${outcome.summary.failed} items failed`);
    runs.push({ wallMs: round(ms), throughputPerSec: Math.round(ITEMS / (ms / 1000)) });
  }
  await container.close();
  const throughput = median(runs.map((r) => r.throughputPerSec));
  if (threads === 0) inlineThroughput = throughput;
  const speedup = round(throughput / inlineThroughput, 2);
  results.push({ threads, label: threads === 0 ? 'inline (main thread)' : `${threads} worker thread${threads > 1 ? 's' : ''}`, runs, medianThroughputPerSec: throughput, speedupVsInline: speedup });
  console.log(`${(threads === 0 ? 'inline' : `${threads} threads`).padEnd(11)} ${String(throughput).padStart(7)}/s  speed-up ×${speedup}  (runs ${runs.map((r) => r.throughputPerSec).join(', ')})`);
}

writeResult('worker-scaling', {
  benchmark: 'batch throughput vs worker threads',
  environment: env,
  config: { itemsPerBatch: ITEMS, runs: RUNS, scheduleCache: 'disabled (every bond priced cold)', method: 'YIELD', bondGenerator: 'randomBonds(seed=99)' },
  results,
});
