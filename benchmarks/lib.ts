/**
 * Shared benchmark utilities: environment capture, percentile statistics, a seeded bond
 * generator (out-of-sample term sheets across every convention), and result files.
 * Benchmarks never use the sample bonds' hand-picked parameters, so they cannot be "tuned".
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import type { BondInput } from '../src/engine/index.js';

export const SETTLEMENT = '2026-12-07';
export const RESULTS_DIR = new URL('./results/', import.meta.url);

export function environment() {
  const cpus = os.cpus();
  return {
    node: process.version,
    platform: `${os.type()} ${os.release()} (${os.arch()})`,
    cpu: cpus[0]?.model.trim() ?? 'unknown',
    logicalCpus: cpus.length,
    totalMemoryGb: +(os.totalmem() / 1024 ** 3).toFixed(1),
    containerized: process.env.BENCH_IN_DOCKER === 'true',
    recordedAt: new Date().toISOString(),
  };
}

export interface Distribution {
  n: number;
  meanMicros: number;
  p50Micros: number;
  p95Micros: number;
  p99Micros: number;
  maxMicros: number;
}

export function distribution(samplesMicros: number[]): Distribution {
  const sorted = [...samplesMicros].sort((a, b) => a - b);
  const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))] ?? 0;
  const mean = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
  return { n: sorted.length, meanMicros: round(mean), p50Micros: round(pct(50)), p95Micros: round(pct(95)), p99Micros: round(pct(99)), maxMicros: round(sorted.at(-1) ?? 0) };
}

export const round = (x: number, digits = 1) => Math.round(x * 10 ** digits) / 10 ** digits;

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** mulberry32: small seeded PRNG, so every run benchmarks the same out-of-sample bonds. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY_COUNTS = ['ACT_365_FIXED', 'ACT_360', 'THIRTY_360_BOND_BASIS', 'THIRTY_E_360', 'ACT_ACT_ICMA'];
const BDCS = ['UNADJUSTED', 'FOLLOWING', 'MODIFIED_FOLLOWING', 'PRECEDING'];
const STUBS = ['SHORT_FRONT', 'LONG_FRONT', 'SHORT_BACK', 'LONG_BACK'];
const FREQUENCIES = [1, 2, 4, 12];

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Random but valid term sheets alive on SETTLEMENT: issued 2012-2026, maturing 2027-2056,
 * every day count, frequency, stub type and business-day rule, 10% zero-coupon.
 */
export function randomBonds(count: number, seed = 1): BondInput[] {
  const rand = seededRandom(seed);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
  return Array.from({ length: count }, (_, i) => {
    const issueYear = 2012 + Math.floor(rand() * 14);
    const maturityYear = 2027 + Math.floor(rand() * 30);
    const issueDate = `${issueYear}-${pad(1 + Math.floor(rand() * 12))}-${pad(1 + Math.floor(rand() * 28))}`;
    const maturityDate = `${maturityYear}-${pad(1 + Math.floor(rand() * 12))}-${pad(1 + Math.floor(rand() * 28))}`;
    const zero = rand() < 0.1;
    const frequency = pick(FREQUENCIES);
    // Keep monthly bonds to <= 15 years so the mix resembles real issuance.
    const maturity = frequency === 12 ? `${Math.min(maturityYear, issueYear + 15, 2041)}${maturityDate.slice(4)}` : maturityDate;
    return {
      kind: zero ? 'ZERO_COUPON' : 'FIXED_RATE',
      id: `BENCH-${seed}-${i}`,
      currency: 'INR',
      faceValue: '100',
      ...(zero ? {} : { couponRate: (0.02 + rand() * 0.1).toFixed(4), stub: pick(STUBS) }),
      issueDate,
      maturityDate: maturity < '2027-01-01' ? '2027-06-15' : maturity,
      frequency,
      dayCount: pick(DAY_COUNTS),
      businessDayConvention: pick(BDCS),
      calendarId: rand() < 0.5 ? 'IN-SAMPLE' : 'WEEKENDS_ONLY',
    } as BondInput;
  });
}

export function randomYields(count: number, seed = 2): string[] {
  const rand = seededRandom(seed);
  return Array.from({ length: count }, () => (0.01 + rand() * 0.14).toFixed(6));
}

export function writeResult(name: string, data: unknown): void {
  mkdirSync(RESULTS_DIR, { recursive: true });
  writeFileSync(new URL(`${name}.json`, RESULTS_DIR), JSON.stringify(data, null, 2) + '\n');
  console.log(`\nresults → benchmarks/results/${name}.json`);
}

export const sizesFromArgs = (defaults: number[]) => {
  const full = process.argv.includes('--full');
  return full ? [...defaults, 100_000] : defaults;
};
