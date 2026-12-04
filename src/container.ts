/**
 * Composition root: builds every service once and wires dependencies explicitly.
 * The API server, CLI and tests all start from here, so they run identical code.
 */
import { readFileSync } from 'node:fs';
import type { BondInput, MarketSnapshotInput } from './engine/index.js';
import type { AppConfig } from './config.js';
import { createLogger, type Logger } from './infra/logger.js';
import { Metrics } from './infra/metrics.js';
import { createMemoryRepositories } from './infra/repositories/memory.js';
import { createMongoRepositories } from './infra/repositories/mongo.js';
import type { Repositories } from './infra/repositories/types.js';
import { BatchService } from './services/batch-service.js';
import { CalendarRegistry, type CalendarDefinition } from './services/calendar-registry.js';
import { ElasticityService } from './services/elasticity-service.js';
import { MarketDataService } from './services/market-data-service.js';
import { PricingService } from './services/pricing-service.js';
import { ScheduleCache } from './services/schedule-cache.js';

export const SAMPLE_DATA_DIR = new URL('../data/sample/', import.meta.url);

export function readSampleJson<T>(file: string): T {
  return JSON.parse(readFileSync(new URL(file, SAMPLE_DATA_DIR), 'utf8')) as T;
}

export interface Container {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly repos: Repositories;
  readonly calendars: CalendarRegistry;
  readonly scheduleCache: ScheduleCache;
  readonly marketData: MarketDataService;
  readonly batch: BatchService;
  readonly pricing: PricingService;
  readonly elasticity: ElasticityService;
  close(): Promise<void>;
}

export interface ContainerOptions {
  logger?: Logger;
  clock?: () => Date;
  repos?: Repositories;
}

export async function createContainer(config: AppConfig, options: ContainerOptions = {}): Promise<Container> {
  const logger = options.logger ?? createLogger(config.logLevel);
  const clock = options.clock ?? (() => new Date());
  const repos = options.repos ?? (config.mongoUri ? await createMongoRepositories(config.mongoUri) : createMemoryRepositories());
  const calendars = new CalendarRegistry(readSampleJson<CalendarDefinition[]>('calendars.json'));
  const scheduleCache = new ScheduleCache(config.scheduleCacheSize);
  const marketData = new MarketDataService(repos, config.marketDataMaxAgeDays, clock);
  const batch = new BatchService(
    { threads: config.workerThreads, calendars, scheduleCacheSize: config.scheduleCacheSize },
    { calendars, scheduleCache, snapshotByHash: (hash) => marketData.byHash(hash) },
  );
  const pricing = new PricingService({
    repos,
    marketData,
    calendars,
    scheduleCache,
    batch,
    maxBatchSize: config.maxBatchSize,
    clock,
    onBackgroundError: (error) => logger.warn({ err: error }, 'failed to record pricing history'),
  });
  const elasticity = new ElasticityService(calendars, (ref) => pricing.resolveBond(ref));
  const metrics = new Metrics();

  if (config.seedSampleData) {
    for (const snapshot of readSampleJson<MarketSnapshotInput[]>('market-snapshots.json')) await marketData.create(snapshot);
    for (const bond of readSampleJson<BondInput[]>('bonds.json')) await pricing.registerBond(bond);
  }
  logger.info({ persistence: repos.kind, workerThreads: batch.threads, seeded: config.seedSampleData }, 'container ready');

  return {
    config, logger, metrics, repos, calendars, scheduleCache, marketData, batch, pricing, elasticity,
    async close() {
      metrics.close();
      await batch.close();
      await repos.close();
    },
  };
}
