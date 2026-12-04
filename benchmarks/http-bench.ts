/**
 * End-to-end HTTP benchmark: single /price requests vs /batch/price, against the compiled
 * server running in its own process (so the load generator does not share its event loop).
 *
 *   npm run build && npm run bench:http
 *
 * Single: N requests (100 / 1,000 / 10,000), 16 concurrent connections, each request a
 *         different out-of-sample bond and yield.
 * Batch:  the same N items sent as batches of up to 1,000, 2 concurrent connections,
 *         once with FULL detail (every cash flow) and once with SUMMARY detail.
 */
import { spawn } from 'node:child_process';
import autocannon from 'autocannon';
import { environment, randomBonds, randomYields, round, SETTLEMENT, sizesFromArgs, writeResult } from './lib.js';

const PORT = Number(process.env.BENCH_PORT ?? 8091);
const BASE = `http://127.0.0.1:${PORT}`;
const THREADS = Number(process.env.BENCH_WORKERS ?? 4);
const BATCH_SIZE = 1_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, ['dist/server.js'], {
  env: { ...process.env, PORT: String(PORT), WORKER_THREADS: String(THREADS), LOG_LEVEL: 'warn', STATIC_DIR: '', MONGODB_URI: '', MAX_BATCH_SIZE: '10000' },
  stdio: ['ignore', 'inherit', 'inherit'],
});
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${BASE}/api/health`)).ok) break;
  } catch {
    /* not up yet */
  }
  if (i > 100) throw new Error('server did not start (did you run `npm run build`?)');
  await sleep(200);
}

const bonds = randomBonds(10_000, 123);
const yields = randomYields(10_000, 321);
const body = (i: number) => JSON.stringify({ bond: bonds[i % bonds.length], settlementDate: SETTLEMENT, pricing: { method: 'YIELD', yield: yields[i % yields.length] } });

/**
 * autocannon only notices it is done on its 1-second ticker, so both its duration and the
 * time its callback fires are rounded up to whole seconds. Wall time is measured from the
 * start to the last response instead.
 */
function run(options: autocannon.Options): Promise<autocannon.Result & { wallSec: number }> {
  const started = performance.now();
  let lastResponse = started;
  return new Promise((resolve, reject) => {
    const instance = autocannon(options, (error, result) =>
      error ? reject(error) : resolve({ ...result, wallSec: (lastResponse - started) / 1000 }),
    );
    instance.on('response', () => {
      lastResponse = performance.now();
    });
  });
}

async function single(total: number) {
  let counter = 0;
  const result = await run({
    url: `${BASE}/api/v1/price`,
    connections: 16,
    amount: total,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    requests: [{ setupRequest: (req) => ({ ...req, body: body(counter++) }) }],
  });
  const seconds = result.wallSec;
  return {
    mode: 'single /price',
    items: total,
    requests: result.requests.total,
    connections: 16,
    non2xx: result.non2xx,
    errors: result.errors,
    durationSec: round(seconds, 2),
    itemsPerSec: Math.round(total / seconds),
    requestLatencyMs: { mean: result.latency.average, p50: result.latency.p50, p90: result.latency.p90, p99: result.latency.p99, max: result.latency.max },
  };
}

async function batched(total: number, detail: 'FULL' | 'SUMMARY') {
  const batches = Math.ceil(total / BATCH_SIZE);
  const payloads = Array.from({ length: batches }, (_, b) => {
    const size = Math.min(BATCH_SIZE, total - b * BATCH_SIZE);
    return JSON.stringify({ detail, items: Array.from({ length: size }, (_, i) => JSON.parse(body(b * BATCH_SIZE + i))) });
  });
  let counter = 0;
  const result = await run({
    url: `${BASE}/api/v1/batch/price`,
    connections: Math.min(2, batches),
    amount: batches,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    timeout: 120,
    requests: [{ setupRequest: (req) => ({ ...req, body: payloads[counter++ % payloads.length] }) }],
  });
  const seconds = result.wallSec;
  return {
    mode: `batch ${detail} (≤${BATCH_SIZE}/request)`,
    items: total,
    requests: result.requests.total,
    connections: Math.min(2, batches),
    non2xx: result.non2xx,
    errors: result.errors,
    durationSec: round(seconds, 2),
    itemsPerSec: Math.round(total / seconds),
    requestLatencyMs: { mean: result.latency.average, p50: result.latency.p50, p90: result.latency.p90, p99: result.latency.p99, max: result.latency.max },
  };
}

const env = environment();
console.log(`HTTP benchmark | server: ${THREADS} worker threads | Node ${env.node} | ${env.cpu}\n`);
await single(200); // warm-up: JIT and worker start
await batched(1_000, 'FULL');

const results = [];
for (const total of sizesFromArgs([100, 1_000, 10_000]).filter((n) => n <= 10_000)) {
  for (const fn of [single, (n: number) => batched(n, 'FULL'), (n: number) => batched(n, 'SUMMARY')]) {
    const r = await fn(total);
    results.push(r);
    console.log(
      `${r.mode.padEnd(30)} items=${String(total).padStart(6)}  ${String(r.itemsPerSec).padStart(6)} items/s  ` +
        `${r.durationSec}s  request p50 ${r.requestLatencyMs.p50}ms p99 ${r.requestLatencyMs.p99}ms  non-2xx ${r.non2xx}`,
    );
  }
}

server.kill('SIGTERM');
writeResult('http', {
  benchmark: 'HTTP: single vs batch',
  environment: env,
  config: { serverWorkerThreads: THREADS, batchSize: BATCH_SIZE, bondGenerator: 'randomBonds(seed=123)', note: 'load generator and server share the same machine' },
  results,
});
process.exit(0);
