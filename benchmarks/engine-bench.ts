/**
 * Engine benchmark: one thread, in-process, no HTTP. Measures the pure cost of pricing.
 *
 *   npm run bench:engine            sizes 100, 1,000, 10,000
 *   npm run bench:engine -- --full  adds 100,000
 *
 * Scenarios per size, each repeated RUNS times (median reported):
 *   yield-cold    priceFromYield incl. schedule generation (worst case: never-seen bond)
 *   yield-cached  priceFromYield with the schedule already cached (repeat pricing)
 *   ytm           yieldFromPrice (solver), up to 500 bonds
 *   curve         priceFromCurve + equivalent yield, up to 500 bonds
 */
import { CalendarRegistry, type CalendarDefinition } from '../src/services/calendar-registry.js';
import { readSampleJson } from '../src/container.js';
import {
  createBond,
  createMarketSnapshot,
  generateSchedule,
  LocalDate,
  priceFromCurve,
  priceFromYield,
  yieldFromPrice,
  Decimal,
  type Bond,
  type MarketSnapshotInput,
  type Schedule,
} from '../src/engine/index.js';
import { distribution, environment, median, randomBonds, randomYields, round, SETTLEMENT, sizesFromArgs, writeResult } from './lib.js';

const RUNS = 5;
const WARMUP_MS = 1500;
const calendars = new CalendarRegistry(readSampleJson<CalendarDefinition[]>('calendars.json'));
const snapshot = createMarketSnapshot(readSampleJson<MarketSnapshotInput[]>('market-snapshots.json')[0]!);
const settlement = LocalDate.parse(SETTLEMENT);

function measure(label: string, count: number, fn: (i: number) => unknown) {
  // Time-based warm-up: lets the JIT optimise and the CPU leave its idle clock before measuring.
  const warmupEnd = Date.now() + WARMUP_MS;
  for (let i = 0; Date.now() < warmupEnd; i = (i + 1) % count) fn(i);
  const runs = [];
  for (let run = 0; run < RUNS; run++) {
    const samples = new Array<number>(count);
    const cpuStart = process.cpuUsage();
    const heapStart = process.memoryUsage().heapUsed;
    const wallStart = process.hrtime.bigint();
    for (let i = 0; i < count; i++) {
      const t = process.hrtime.bigint();
      fn(i);
      samples[i] = Number(process.hrtime.bigint() - t) / 1000;
    }
    const wallMs = Number(process.hrtime.bigint() - wallStart) / 1e6;
    const cpu = process.cpuUsage(cpuStart);
    runs.push({
      wallMs: round(wallMs),
      throughputPerSec: Math.round(count / (wallMs / 1000)),
      cpuMs: round((cpu.user + cpu.system) / 1000),
      heapDeltaMb: round((process.memoryUsage().heapUsed - heapStart) / 1048576),
      latency: distribution(samples),
    });
  }
  const summary = {
    scenario: label,
    items: count,
    runs,
    median: {
      throughputPerSec: median(runs.map((r) => r.throughputPerSec)),
      p50Micros: median(runs.map((r) => r.latency.p50Micros)),
      p95Micros: median(runs.map((r) => r.latency.p95Micros)),
      p99Micros: median(runs.map((r) => r.latency.p99Micros)),
    },
    spread: {
      throughputMin: Math.min(...runs.map((r) => r.throughputPerSec)),
      throughputMax: Math.max(...runs.map((r) => r.throughputPerSec)),
    },
  };
  console.log(
    `${label.padEnd(14)} n=${String(count).padStart(6)}  ${String(summary.median.throughputPerSec).padStart(6)}/s ` +
      `(runs ${summary.spread.throughputMin}-${summary.spread.throughputMax})  p50 ${summary.median.p50Micros}µs  p95 ${summary.median.p95Micros}µs  p99 ${summary.median.p99Micros}µs`,
  );
  return summary;
}

const env = environment();
console.log(`Engine benchmark | Node ${env.node} | ${env.cpu} | ${env.logicalCpus} logical CPUs | ${env.platform}\n`);

const results = [];
for (const size of sizesFromArgs([100, 1_000, 10_000])) {
  const bonds: Bond[] = randomBonds(size, 42).map(createBond);
  const yields = randomYields(size, 7);
  const schedules: Schedule[] = bonds.map((b) => generateSchedule(b, calendars.get(b.calendarId)));
  const futureFlows = schedules.map((sch) => sch.cashFlows.filter((cf) => cf.accrualEnd.isAfter(settlement)).length);
  console.log(`size ${size}: mean ${round(futureFlows.reduce((a, b) => a + b, 0) / size)} future cash flows per bond (max ${Math.max(...futureFlows)})`);
  const ctx = (i: number) => ({ calendar: calendars.get(bonds[i]!.calendarId) });

  results.push(measure('yield-cold', size, (i) => priceFromYield(bonds[i]!, settlement, yields[i]!, ctx(i))));
  results.push(measure('yield-cached', size, (i) => priceFromYield(bonds[i]!, settlement, yields[i]!, { ...ctx(i), schedule: schedules[i]! })));
  const small = Math.min(size, 500);
  const cleans = bonds.slice(0, small).map((b, i) => priceFromYield(b, settlement, yields[i]!, ctx(i)).cleanPrice.toFixed(6));
  results.push(measure('ytm', small, (i) => yieldFromPrice(bonds[i]!, settlement, cleans[i]!, 'CLEAN', { ...ctx(i), schedule: schedules[i]! })));
  results.push(
    measure('curve', small, (i) => priceFromCurve(bonds[i]!, settlement, snapshot, 'INR-GSEC', new Decimal('0.01'), { ...ctx(i), schedule: schedules[i]! })),
  );
  console.log('');
}

writeResult('engine', {
  benchmark: 'engine (single thread, in-process)',
  environment: env,
  config: { runsPerScenario: RUNS, warmupMs: WARMUP_MS, settlement: SETTLEMENT, bondGenerator: 'benchmarks/lib.ts randomBonds(seed=42)', precision: '34 significant digits' },
  results,
});
