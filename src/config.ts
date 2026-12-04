/**
 * Runtime configuration from environment variables, validated once at startup.
 * A bad value stops the process instead of silently running with a surprising setting.
 */
import os from 'node:os';

export interface AppConfig {
  readonly port: number;
  readonly host: string;
  /** MongoDB connection string. Empty ⇒ in-memory repositories (data lost on restart). */
  readonly mongoUri: string;
  /** Worker threads for batch pricing; 0 runs batches on the main thread. */
  readonly workerThreads: number;
  readonly maxBatchSize: number;
  /** Market data older than this (relative to settlement) is rejected unless explicitly allowed. */
  readonly marketDataMaxAgeDays: number;
  readonly scheduleCacheSize: number;
  readonly seedSampleData: boolean;
  readonly logLevel: string;
  readonly staticDir: string;
}

function integer(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Environment variable ${name} must be an integer in [${min}, ${max}], got '${raw}'`);
  }
  return value;
}

function boolean(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  if (raw !== 'true' && raw !== 'false') throw new Error(`Environment variable ${name} must be 'true' or 'false'`);
  return raw === 'true';
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: integer('PORT', 8080, 1, 65535),
    host: process.env.HOST ?? '0.0.0.0',
    mongoUri: process.env.MONGODB_URI ?? '',
    workerThreads: integer('WORKER_THREADS', Math.max(1, Math.min(8, os.availableParallelism() - 1)), 0, 64),
    maxBatchSize: integer('MAX_BATCH_SIZE', 10_000, 1, 100_000),
    marketDataMaxAgeDays: integer('MARKET_DATA_MAX_AGE_DAYS', 7, 0, 3650),
    scheduleCacheSize: integer('SCHEDULE_CACHE_SIZE', 10_000, 0, 1_000_000),
    seedSampleData: boolean('SEED_SAMPLE_DATA', true),
    logLevel: process.env.LOG_LEVEL ?? 'info',
    // The built dashboard; served automatically when the folder exists (set STATIC_DIR='' to disable).
    staticDir: process.env.STATIC_DIR ?? 'web/dist',
    ...overrides,
  };
}
